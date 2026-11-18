import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import "dotenv/config";
import {
  claimNextJob,
  completeJob,
  failJob,
  getJobContext,
  getJobById,
  updateJobProgress,
} from "@/services/copywriting-service";
import { prepareEvidenceSheet } from "@/services/evidence-sheet";
import { buildCopywritingPrompt, COPYWRITING_SYSTEM_PROMPT } from "@/lib/copywriting/prompts";
import {
  type CopywritingResultDraftV1,
  validateCopywritingDraft,
} from "@/lib/domain/contracts";
import type { Db } from "@/services/errors";

export type ProviderName = "agy" | "claude";
export type ProviderOption = ProviderName | "auto";

export interface WorkerOptions {
  once: boolean;
  provider: ProviderOption;
  workspaceId?: string;
  pollMs: number;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

export type CommandExecutor = (
  command: string,
  args: string[],
  opts: { cwd: string; timeoutMs: number }
) => Promise<ExecResult>;

export function parseArgs(argv: string[]): WorkerOptions {
  const opts: WorkerOptions = { once: false, provider: "auto", pollMs: 5000 };
  for (const arg of argv) {
    if (arg === "--") continue;
    if (arg === "--once") opts.once = true;
    else if (arg.startsWith("--provider=")) {
      const value = arg.slice("--provider=".length);
      if (value !== "auto" && value !== "agy" && value !== "claude") {
        throw new Error(`Unknown provider "${value}". Use auto, agy or claude.`);
      }
      opts.provider = value;
    } else if (arg.startsWith("--workspace=")) {
      opts.workspaceId = arg.slice("--workspace=".length) || undefined;
    } else if (arg.startsWith("--poll-ms=")) {
      const n = Number(arg.slice("--poll-ms=".length));
      if (!Number.isFinite(n) || n < 100) throw new Error("--poll-ms must be >= 100.");
      opts.pollMs = n;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

/** `auto` tries Antigravity CLI first, then Claude. */
export function selectProviders(option: ProviderOption): ProviderName[] {
  return option === "auto" ? ["agy", "claude"] : [option];
}

export function buildProviderInvocation(
  provider: ProviderName,
  instruction: string,
  dirs: string[]
): { command: string; args: string[] } {
  if (provider === "agy") {
    return {
      command: "agy",
      args: [
        "-p",
        instruction,
        "--output-format",
        "json",
        "--dangerously-skip-permissions",
        ...dirs.flatMap((d) => ["--add-dir", d]),
      ],
    };
  }
  return {
    command: "claude",
    args: [
      "-p",
      instruction,
      "--output-format",
      "json",
      "--allowedTools",
      "Read",
      ...dirs.flatMap((d) => ["--add-dir", d]),
    ],
  };
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const candidates: string[] = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // try next candidate
    }
  }
  return undefined;
}

/**
 * Parses CLI stdout (a JSON envelope such as `{"result": "..."}` or the draft
 * itself, optionally wrapped in prose/fences) into a draft object.
 */
export function parseCliDraft(stdout: string): CopywritingResultDraftV1 {
  let value: unknown = extractJsonObject(stdout);
  for (let depth = 0; depth < 4 && value && typeof value === "object"; depth++) {
    const obj = value as Record<string, unknown>;
    if (obj.listing && typeof obj.listing === "object") {
      return obj as unknown as CopywritingResultDraftV1;
    }
    if (obj.is_error === true) {
      throw new Error(`CLI reported an error: ${String(obj.result ?? "unknown")}`);
    }
    const next =
      obj.structured_output ?? obj.result ?? obj.response ?? obj.output ?? obj.text ?? obj.content;
    if (typeof next === "string") value = extractJsonObject(next);
    else if (next && typeof next === "object") value = next;
    else break;
  }
  throw new Error("CLI output did not contain a CopywritingResultDraftV1 JSON object.");
}

export function blockingMessages(
  draft: CopywritingResultDraftV1,
  bannedLanguage?: string
): string[] {
  const issues = validateCopywritingDraft(draft, { bannedLanguage }).filter(
    (i) => i.severity === "blocking"
  );
  const warnings = Array.isArray(draft.warnings)
    ? draft.warnings.filter((w) => w.severity === "blocking")
    : [];
  return [...issues.map((i) => i.message), ...warnings.map((w) => w.message)];
}

async function runOnce(
  exec: CommandExecutor,
  provider: ProviderName,
  instruction: string,
  cwd: string,
  dirs: string[]
): Promise<CopywritingResultDraftV1> {
  const { command, args } = buildProviderInvocation(provider, instruction, dirs);
  const res = await exec(command, args, { cwd, timeoutMs: 10 * 60_000 });
  if (res.code !== 0) {
    throw new Error(
      `${provider} exited with code ${res.code}: ${(res.stderr || res.stdout).slice(0, 400)}`
    );
  }
  return parseCliDraft(res.stdout);
}

/**
 * Runs the providers in order; the first one that yields a draft without
 * blocking validation errors (after one feedback retry) wins.
 */
export async function generateDraftViaCli(params: {
  exec: CommandExecutor;
  providers: ProviderName[];
  instruction: string;
  retryInstruction: (messages: string[]) => string;
  cwd: string;
  dirs: string[];
  bannedLanguage?: string;
}): Promise<{ draft: CopywritingResultDraftV1; provider: ProviderName }> {
  const failures: string[] = [];
  for (const provider of params.providers) {
    try {
      let draft = await runOnce(params.exec, provider, params.instruction, params.cwd, params.dirs);
      let problems = blockingMessages(draft, params.bannedLanguage);
      if (problems.length > 0) {
        draft = await runOnce(
          params.exec,
          provider,
          params.retryInstruction(problems),
          params.cwd,
          params.dirs
        );
        problems = blockingMessages(draft, params.bannedLanguage);
        if (problems.length > 0) {
          throw new Error(`validation failed after retry: ${problems.join(" ")}`);
        }
      }
      return { draft, provider };
    } catch (err) {
      failures.push(`${provider}: ${(err as Error).message}`);
    }
  }
  throw new Error(`All providers failed. ${failures.join(" | ")}`);
}

export function shellQuote(arg: string): string {
  return `"${arg.replace(/"/g, '\\"')}"`;
}

export const defaultExecutor: CommandExecutor = (command, args, { cwd, timeoutMs }) =>
  new Promise((resolve, reject) => {
    // npm-installed CLIs (claude) are .cmd shims on Windows and need a shell.
    const useShell = process.platform === "win32";
    const child = spawn(command, useShell ? args.map(shellQuote) : args, {
      cwd,
      shell: useShell,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code });
    });
  });

const RESPONSE_RULES =
  "Inspect the contact sheet image with your file-reading tool. Respond with ONLY the strict CopywritingResultDraftV1 JSON object, no prose and no markdown fences.";

export async function processJob(
  db: Db,
  jobId: string,
  options: { providers: ProviderName[]; exec: CommandExecutor; evidenceRoot?: string }
): Promise<{ provider: ProviderName }> {
  const job = await getJobById(db, jobId);
  const root = options.evidenceRoot ?? path.resolve(".scratch", "evidence");
  const dir = path.join(root, jobId);
  fs.mkdirSync(dir, { recursive: true });

  await updateJobProgress(db, jobId, "evidence", 25, "Building 48-image contact sheet.");
  const context = await getJobContext(db, jobId);
  const sheet = await prepareEvidenceSheet({
    db,
    workspaceId: job.workspace_id,
    productId: job.product_id,
    referenceImageId: context.product.reference_image_id,
  });
  const sheetPath = path.join(dir, "contact-sheet.jpg");
  fs.writeFileSync(sheetPath, sheet.contactSheetBuffer);
  fs.writeFileSync(path.join(dir, "contact-sheet.json"), JSON.stringify(sheet.manifest, null, 2));

  const prompt = buildCopywritingPrompt({
    productTitle: context.product.title || "Handmade Artisan Product",
    specs: context.product.specs || {},
    supplierDescription: context.product.description_text,
    shopProfile: context.shopProfile,
    instruction: job.instruction || undefined,
    isTweak: job.kind === "copywriting.tweak",
    parentDraft: context.parentDraft,
    targetFields: job.target_fields || [],
  });
  const promptPath = path.join(dir, "prompt.md");
  fs.writeFileSync(
    promptPath,
    `${COPYWRITING_SYSTEM_PROMPT}\n\n${prompt}\n\nThe contact sheet image is at: ${sheetPath}\n${RESPONSE_RULES}\n`
  );

  await updateJobProgress(db, jobId, "synthesis", 55, "Local CLI is writing the listing.");
  const instruction = `Read ${promptPath} and follow it exactly. View the image ${sheetPath}. ${RESPONSE_RULES}`;
  const { draft, provider } = await generateDraftViaCli({
    exec: options.exec,
    providers: options.providers,
    instruction,
    retryInstruction: (messages) =>
      `${instruction} Your previous answer failed Etsy validation: ${messages.join(" ")} Fix every issue and answer again.`,
    cwd: dir,
    dirs: [dir],
    bannedLanguage: context.shopProfile?.banned_language,
  });

  await updateJobProgress(db, jobId, "validation", 85, `Auditing Etsy rules (${provider}).`);
  await completeJob(db, jobId, draft);
  return { provider };
}

export async function runWorker(
  db: Db,
  opts: WorkerOptions,
  exec: CommandExecutor = defaultExecutor,
  log: (msg: string) => void = (m) => process.stdout.write(`${m}\n`)
): Promise<number> {
  const providers = selectProviders(opts.provider);
  let processed = 0;
  for (;;) {
    const job = await claimNextJob(db, opts.workspaceId);
    if (!job) {
      if (opts.once) return processed;
      await new Promise((r) => setTimeout(r, opts.pollMs));
      continue;
    }
    log(`Claimed job ${job.id}`);
    try {
      const { provider } = await processJob(db, job.id, { providers, exec });
      log(`Completed job ${job.id} via ${provider}`);
    } catch (err) {
      log(`Failed job ${job.id}: ${(err as Error).message}`);
      await failJob(db, job.id, (err as Error).message.slice(0, 1000));
    }
    processed++;
    if (opts.once) return processed;
  }
}

if (process.env.NODE_ENV !== "test" && require.main === module) {
  (async () => {
    const { getCliDb } = await import("./jobs");
    await runWorker(getCliDb(), parseArgs(process.argv.slice(2)));
  })().catch((error) => {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1;
  });
}
