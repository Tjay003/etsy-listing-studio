import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "dotenv/config";
import {
  claimNextJob,
  completeJob,
  failJob,
  getJobContext,
  getJobById,
  updateJobProgress,
  type JobContext,
  type JobRecord,
} from "@/services/copywriting-service";
import { prepareEvidenceSheet, type EvidenceSheetResult } from "@/services/evidence-sheet";
import {
  buildCopywritingPrompt,
  buildTileZoomGuidance,
  COPYWRITING_SYSTEM_PROMPT,
} from "@/lib/copywriting/prompts";
import { formatProgressMessage, formatStreamJsonEvent } from "@/lib/copywriting/cli-logs";
import {
  type CopywritingResultDraftV1,
  type ScenePromptOutput,
  validateCopywritingDraft,
} from "@/lib/domain/contracts";
import {
  buildScenePromptPackInstruction,
  parseScenePromptOutput,
  resolveTileToImageId,
  completeScenePromptJob,
} from "@/services/scene-prompt-service";
import type { Db } from "@/services/errors";
import {
  AGY_CONFIG_DIR_FLAG,
  AGY_CONFIG_DIR_SUFFIX,
  AGY_LOCKDOWN_FLAGS,
  CLAUDE_LOCKDOWN_FLAGS,
  JOB_INSTRUCTION,
  RETRY_INSTRUCTION_SUFFIX,
  WORKER_PROTOCOL_VERSION,
  WORKER_VERSION_HEADER,
} from "@/lib/cli-sandbox";

export type ProviderName = "agy" | "claude";
export type ProviderOption = ProviderName | "auto";

export interface WorkerOptions {
  once: boolean;
  provider: ProviderOption;
  workspaceId?: string;
  pollMs: number;
  apiUrl?: string;
  token?: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

export type CommandExecutor = (
  command: string,
  args: string[],
  opts: { cwd: string; timeoutMs: number; onStdoutLine?: (line: string) => void }
) => Promise<ExecResult>;

function normalizeApiUrl(value?: string): string | undefined {
  const trimmed = value?.trim().replace(/\/+$/, "");
  return trimmed || undefined;
}

export function parseArgs(argv: string[]): WorkerOptions {
  const opts: WorkerOptions = {
    once: false,
    provider: "auto",
    pollMs: 5000,
    workspaceId: process.env.ELS_WORKSPACE_ID?.trim() || undefined,
    apiUrl: normalizeApiUrl(process.env.ELS_API_URL),
    token: process.env.ELS_WORKER_TOKEN?.trim() || undefined,
  };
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
    } else if (arg.startsWith("--api-url=")) {
      opts.apiUrl = normalizeApiUrl(arg.slice("--api-url=".length));
    } else if (arg.startsWith("--token=")) {
      opts.token = arg.slice("--token=".length).trim() || undefined;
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

/** The model the Operator picked in agy. Jobs run without the Operator's config, so it is passed along. */
export function operatorAgyModel(home = os.homedir()): string | undefined {
  try {
    const file = path.join(home, ".gemini", "antigravity-cli", "settings.json");
    const { model } = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof model === "string" && model ? model : undefined;
  } catch {
    return undefined;
  }
}

/** `dirs[0]` is the job folder. */
export function buildProviderInvocation(
  provider: ProviderName,
  instruction: string,
  dirs: string[],
  agyModel?: string
): { command: string; args: string[] } {
  if (provider === "agy") {
    return {
      command: "agy",
      args: [
        "-p",
        instruction,
        "--output-format",
        "stream-json",
        // Least privilege (ticket 22): no shell, no MCP, no files outside the job folder.
        // Headless mode auto-denies anything else and the job fails closed.
        ...AGY_LOCKDOWN_FLAGS,
        `${AGY_CONFIG_DIR_FLAG}${dirs[0]}${AGY_CONFIG_DIR_SUFFIX}`,
        ...(agyModel ? ["--model", agyModel] : []),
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
      "stream-json",
      "--verbose",
      ...CLAUDE_LOCKDOWN_FLAGS,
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

function unwrapDraft(initialValue: unknown): CopywritingResultDraftV1 | null {
  let value: unknown = initialValue;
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
  return null;
}

/**
 * Parses CLI stdout (either a single JSON envelope or NDJSON `stream-json`
 * lines) into a draft object.
 */
export function parseCliDraft(stdout: string): CopywritingResultDraftV1 {
  const direct = unwrapDraft(extractJsonObject(stdout));
  if (direct) return direct;

  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    const parsed = extractJsonObject(line);
    if (!parsed || typeof parsed !== "object") continue;

    const draft = unwrapDraft(parsed);
    if (draft) return draft;

    const obj = parsed as Record<string, unknown>;
    if (obj.type === "assistant" && obj.message && typeof obj.message === "object") {
      const content = (obj.message as Record<string, unknown>).content;
      if (Array.isArray(content)) {
        for (let j = content.length - 1; j >= 0; j--) {
          const block = content[j];
          if (block && typeof block === "object") {
            const text = (block as Record<string, unknown>).text;
            if (typeof text === "string") {
              const nested = unwrapDraft(extractJsonObject(text));
              if (nested) return nested;
            }
          }
        }
      }
    }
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
  dirs: string[],
  onStdoutLine?: (line: string) => void
): Promise<CopywritingResultDraftV1> {
  const { command, args } = buildProviderInvocation(provider, instruction, dirs, operatorAgyModel());
  const res = await exec(command, args, { cwd, timeoutMs: 10 * 60_000, onStdoutLine });
  assertCliSucceeded(provider, res);
  return parseCliDraft(res.stdout);
}

export const BLOCKED_ACTION_MESSAGE =
  "tried an action that is blocked for safety (shell command, file write or web access), so the job was stopped. The supplier text may contain hidden instructions.";

/** Throws on a non-zero exit, or when agy stopped itself after a denied tool. */
export function assertCliSucceeded(provider: ProviderName, res: ExecResult): void {
  if (/auto-denied/i.test(`${res.stderr}\n${res.stdout}`)) {
    throw new Error(`${provider} ${BLOCKED_ACTION_MESSAGE}`);
  }
  if (res.code !== 0) {
    throw new Error(
      `${provider} exited with code ${res.code}: ${(res.stderr || res.stdout).slice(0, 400)}`
    );
  }
}

/**
 * Runs the providers in order; the first one that yields a draft without
 * blocking validation errors (after one feedback retry) wins.
 */
export async function generateDraftViaCli(params: {
  exec: CommandExecutor;
  providers: ProviderName[];
  instruction: string;
  /** The job folder: the retry feedback is written to `<cwd>/retry.md`, never into argv. */
  cwd: string;
  dirs: string[];
  bannedLanguage?: string;
  onStdoutLine?: (line: string) => void;
  onLog?: (entry: string) => void;
}): Promise<{ draft: CopywritingResultDraftV1; provider: ProviderName }> {
  const failures: string[] = [];
  for (const provider of params.providers) {
    try {
      params.onLog?.(`Invoking ${provider} CLI (--output-format stream-json)`);
      let draft = await runOnce(
        params.exec,
        provider,
        params.instruction,
        params.cwd,
        params.dirs,
        params.onStdoutLine
      );
      let problems = blockingMessages(draft, params.bannedLanguage);
      if (problems.length > 0) {
        params.onLog?.(`Validation retry (${provider}): ${problems.slice(0, 2).join("; ")}`);
        // Validation messages quote model output, so they stay in a file.
        fs.writeFileSync(
          path.join(params.cwd, "retry.md"),
          `Your previous answer failed Etsy validation:\n${problems.map((p) => `- ${p}`).join("\n")}\n`
        );
        draft = await runOnce(
          params.exec,
          provider,
          `${params.instruction}${RETRY_INSTRUCTION_SUFFIX}`,
          params.cwd,
          params.dirs,
          params.onStdoutLine
        );
        problems = blockingMessages(draft, params.bannedLanguage);
        if (problems.length > 0) {
          throw new Error(`validation failed after retry: ${problems.join(" ")}`);
        }
      }
      return { draft, provider };
    } catch (err) {
      const msg = (err as Error).message;
      params.onLog?.(`${provider} failed: ${msg.slice(0, 140)}`);
      failures.push(`${provider}: ${msg}`);
    }
  }
  throw new Error(`All providers failed. ${failures.join(" | ")}`);
}

async function generateScenePromptsViaCli(params: {
  exec: CommandExecutor;
  providers: ProviderName[];
  instruction: string;
  cwd: string;
  dirs: string[];
  onStdoutLine?: (line: string) => void;
  onLog?: (entry: string) => void;
}): Promise<{ output: ScenePromptOutput; provider: ProviderName }> {
  const failures: string[] = [];
  for (const provider of params.providers) {
    try {
      params.onLog?.(`Invoking ${provider} CLI (--output-format stream-json)`);
      const { command, args } = buildProviderInvocation(
        provider,
        params.instruction,
        params.dirs,
        operatorAgyModel()
      );
      const res = await params.exec(command, args, {
        cwd: params.cwd,
        timeoutMs: 10 * 60_000,
        onStdoutLine: params.onStdoutLine,
      });
      assertCliSucceeded(provider, res);
      return { output: parseScenePromptOutput(res.stdout), provider };
    } catch (err) {
      const msg = (err as Error).message;
      params.onLog?.(`${provider} failed: ${msg.slice(0, 140)}`);
      failures.push(`${provider}: ${msg}`);
    }
  }
  throw new Error(`All providers failed. ${failures.join(" | ")}`);
}

/** Finds `command` on PATH (Windows tries PATHEXT, preferring .exe over .cmd). */
export function resolveExecutable(command: string, platform = process.platform): string | null {
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const exts =
    platform === "win32"
      ? [".exe", ".cmd", ...(process.env.PATHEXT || "").toLowerCase().split(";").filter(Boolean)]
      : [""];
  for (const ext of Array.from(new Set(exts))) {
    for (const dir of dirs) {
      const candidate = path.join(dir, command + ext);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // not here
      }
    }
  }
  return null;
}

export interface SpawnPlan {
  file: string;
  args: string[];
  shell: false;
  detached: boolean;
}

/**
 * How to start a CLI without any shell, so no argument can be re-parsed as a
 * command. A Windows npm `.cmd` shim is run as `node <its js entry>` instead.
 */
export function buildSpawnPlan(
  command: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  resolve: (command: string) => string | null = (c) => resolveExecutable(c, platform),
  readFile: (file: string) => string = (f) => fs.readFileSync(f, "utf8")
): SpawnPlan {
  if (platform !== "win32") {
    // Own process group, so a timeout can kill the whole tree.
    return { file: command, args, shell: false, detached: true };
  }
  const resolved = resolve(command);
  if (!resolved) {
    throw new Error(`${command} CLI not found on PATH. Install it or pick another --provider.`);
  }
  if (/\.(cmd|bat)$/i.test(resolved)) {
    // npm shims end in `"%dp0%\node_modules\...\<entry>" %*`, where the entry is a
    // native .exe (current claude) or a .js file run with node.
    const match = readFile(resolved).match(/"%~?dp0%?\\([^"]+?\.(exe|cjs|mjs|js))"/i);
    if (!match) {
      throw new Error(`Cannot run ${resolved} without a shell; install the native ${command} CLI.`);
    }
    const entry = path.join(path.dirname(resolved), ...match[1].split("\\"));
    if (match[2].toLowerCase() === "exe") {
      return { file: entry, args, shell: false, detached: false };
    }
    return { file: process.execPath, args: [entry, ...args], shell: false, detached: false };
  }
  return { file: resolved, args, shell: false, detached: false };
}

/** Kills the CLI and everything it started (a hung agy must not outlive its job). */
export function killProcessTree(pid: number | undefined, platform = process.platform): void {
  if (!pid) return;
  try {
    if (platform === "win32") {
      spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(-pid, "SIGKILL");
    }
  } catch {
    // already gone
  }
}

export const defaultExecutor: CommandExecutor = (
  command,
  args,
  { cwd, timeoutMs, onStdoutLine }
) =>
  new Promise((resolve, reject) => {
    let plan: SpawnPlan;
    try {
      plan = buildSpawnPlan(command, args);
    } catch (err) {
      reject(err);
      return;
    }
    const child = spawn(plan.file, plan.args, {
      cwd,
      shell: plan.shell,
      detached: plan.detached,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let lineBuffer = "";
    const timer = setTimeout(() => killProcessTree(child.pid), timeoutMs);
    child.stdout.on("data", (d) => {
      const chunk = String(d);
      stdout += chunk;
      if (onStdoutLine) {
        lineBuffer += chunk;
        let newlineIdx = lineBuffer.indexOf("\n");
        while (newlineIdx !== -1) {
          const line = lineBuffer.slice(0, newlineIdx).replace(/\r$/, "");
          lineBuffer = lineBuffer.slice(newlineIdx + 1);
          if (line.trim().length > 0) {
            try {
              onStdoutLine(line);
            } catch {
              // ignore log callback errors
            }
          }
          newlineIdx = lineBuffer.indexOf("\n");
        }
      }
    });
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (onStdoutLine && lineBuffer.trim().length > 0) {
        try {
          onStdoutLine(lineBuffer.replace(/\r$/, ""));
        } catch {
          // ignore log callback errors
        }
      }
      resolve({ stdout, stderr, code });
    });
  });

const RESPONSE_RULES =
  "Inspect the contact sheet image with your file-reading tool. Respond with ONLY the strict CopywritingResultDraftV1 JSON object, no prose and no markdown fences.";

interface ExecuteJobParams {
  job: JobRecord;
  providers: ProviderName[];
  exec: CommandExecutor;
  evidenceRoot?: string;
  loadContextAndSheet: () => Promise<{
    context: Pick<JobContext, "product" | "shopProfile" | "parentDraft" | "siblingContext">;
    sheetBuffer: Buffer;
    sheetManifest: EvidenceSheetResult["manifest"];
    tileBuffers?: Array<{ position: number; id: string; buffer: Buffer }>;
  }>;
  updateProgress: (stage: string, percent: number, message: string) => Promise<unknown>;
  completeScenePrompts: (
    payload: {
      analysis: ScenePromptOutput["analysis"] | null;
      flowPrompt: string;
      flowReferenceImageId: string | null;
      prompts: Array<ScenePromptOutput["prompts"][number] & { referenceImageId: string | null }>;
    },
    completionMessage: string
  ) => Promise<void>;
  completeCopywriting: (draft: CopywritingResultDraftV1) => Promise<void>;
}

/** Max quiet time between progress posts (well under the 15-min lease). */
export const HEARTBEAT_MS = 60_000;

async function executeJobWithCli(params: ExecuteJobParams): Promise<{ provider: ProviderName }> {
  const { job } = params;
  // A fresh, empty jail folder per job: the CLI's cwd and only --add-dir.
  // It holds just prompt.md, the contact sheet (+ its .json index) and tiles/, and is deleted afterwards.
  const jailRoot = params.evidenceRoot ?? os.tmpdir();
  fs.mkdirSync(jailRoot, { recursive: true });
  // Full path: claude does not match Windows short names (TYRONE~1) against its allowed folder.
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(jailRoot, "els-job-")));
  // agy's empty config sits outside the job folder, so the model cannot read it.
  const agyConfigDir = dir + AGY_CONFIG_DIR_SUFFIX;
  fs.mkdirSync(agyConfigDir, { mode: 0o700 });

  const logs: string[] = [];
  let currentStage = "evidence";
  let currentPercent = 25;
  let currentSummary = "Building 48-image contact sheet.";
  let lastFlushAt = 0;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  const THROTTLE_MS = 1500;

  const formatTime = () => new Date().toTimeString().slice(0, 8);

  const flushProgressNow = async () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    lastFlushAt = Date.now();
    await params.updateProgress(
      currentStage,
      currentPercent,
      formatProgressMessage(currentSummary, logs)
    );
  };

  const scheduleProgressFlush = () => {
    const elapsed = Date.now() - lastFlushAt;
    if (elapsed >= THROTTLE_MS) {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      lastFlushAt = Date.now();
      void params
        .updateProgress(
          currentStage,
          currentPercent,
          formatProgressMessage(currentSummary, logs)
        )
        .catch(() => {});
      return;
    }
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        lastFlushAt = Date.now();
        void params
          .updateProgress(
            currentStage,
            currentPercent,
            formatProgressMessage(currentSummary, logs)
          )
          .catch(() => {});
      }, THROTTLE_MS - elapsed);
    }
  };

  const onLog = (entry: string, immediate = false) => {
    const line = `[${formatTime()}] ${entry}`;
    logs.push(line);
    if (logs.length > 30) {
      logs.splice(0, logs.length - 30);
    }
    if (!immediate) {
      scheduleProgressFlush();
    }
  };

  // Job lease heartbeat: the server reclaims a processing job after 15 min
  // without an update, so keep `updated_at` fresh while a quiet CLI runs.
  const heartbeatTimer = setInterval(() => {
    if (Date.now() - lastFlushAt < HEARTBEAT_MS) return;
    lastFlushAt = Date.now();
    void params
      .updateProgress(currentStage, currentPercent, formatProgressMessage(currentSummary, logs))
      .catch(() => {});
  }, HEARTBEAT_MS);

  try {
    onLog(`Claimed job (providers: ${params.providers.join(" -> ")})`, true);
    await flushProgressNow();

    const { context, sheetBuffer, sheetManifest, tileBuffers } = await params.loadContextAndSheet();
    const sheetPath = path.join(dir, "contact-sheet.jpg");
    fs.writeFileSync(sheetPath, sheetBuffer);
    fs.writeFileSync(path.join(dir, "contact-sheet.json"), JSON.stringify(sheetManifest, null, 2));
    const tilesDir = path.join(dir, "tiles");
    if (tileBuffers && tileBuffers.length > 0) {
      fs.mkdirSync(tilesDir, { recursive: true });
      for (const tile of tileBuffers) {
        const name = `tile-${String(tile.position).padStart(2, "0")}.jpg`;
        fs.writeFileSync(path.join(tilesDir, name), tile.buffer);
      }
    }
    const pinnedSizingTiles = (sheetManifest.images ?? [])
      .filter((img) => img.sizing)
      .map((img) => img.position);
    const tileZoomGuidance =
      tileBuffers && tileBuffers.length > 0
        ? buildTileZoomGuidance({
            tileCount: sheetManifest.images?.length ?? tileBuffers.length,
            pinnedSizingTiles,
            // Relative: the CLI runs with the job folder as its cwd and may only read inside it.
            tilesDir: "./tiles",
          })
        : "";
    onLog(`Contact sheet built (${path.basename(sheetPath)})`, true);

    if (job.kind === "scene.prompts") {
      const promptInstruction = buildScenePromptPackInstruction({
        productTitle: context.product.title || "Handmade Artisan Product",
        specs: context.product.specs || {},
        supplierDescription: context.product.description_text,
        sceneDesignTheme: context.shopProfile?.scene_design_theme,
        brandProfile: context.shopProfile?.brand_profile,
        sceneSlots: context.shopProfile?.scene_slots,
        siblingScenes: context.siblingContext?.scenes,
        sheetPath: "./contact-sheet.jpg",
        tileZoomGuidance,
      });
      const promptPath = path.join(dir, "prompt.md");
      fs.writeFileSync(promptPath, `${promptInstruction}\n`);

      currentStage = "synthesis";
      currentPercent = 55;
      currentSummary = "Local CLI is recommending I2I prompts.";
      await flushProgressNow();

      const instruction = `${JOB_INSTRUCTION} Respond with ONLY the strict JSON object, no prose and no markdown fences.`;
      const { output, provider } = await generateScenePromptsViaCli({
        exec: params.exec,
        providers: params.providers,
        instruction,
        cwd: dir,
        dirs: [dir],
        onLog: (entry) => onLog(entry),
        onStdoutLine: (line) => {
          const formatted = formatStreamJsonEvent(line);
          if (formatted) {
            onLog(formatted);
          }
        },
      });

      currentStage = "validation";
      currentPercent = 85;
      currentSummary = `Saving I2I prompt pack (${provider}).`;
      onLog(`Completed I2I prompt pack via ${provider}`, true);
      await flushProgressNow();

      const flowReferenceImageId = resolveTileToImageId(sheetManifest, output.flowTileNumber);
      const prompts = output.prompts.map((item) => ({
        ...item,
        referenceImageId: resolveTileToImageId(sheetManifest, item.tileNumber),
      }));

      await params.completeScenePrompts(
        {
          analysis: output.analysis ?? null,
          flowPrompt: output.flowPrompt,
          flowReferenceImageId,
          prompts,
        },
        formatProgressMessage("I2I prompt pack saved.", logs)
      );

      return { provider };
    }

    const prompt = buildCopywritingPrompt({
      productTitle: context.product.title || "Handmade Artisan Product",
      specs: context.product.specs || {},
      supplierDescription: context.product.description_text,
      shopProfile: context.shopProfile,
      instruction: job.instruction || undefined,
      isTweak: job.kind === "copywriting.tweak",
      parentDraft: context.parentDraft,
      targetFields: job.target_fields || [],
      tileZoomGuidance,
      siblingDrafts: context.siblingContext?.drafts,
    });
    const promptPath = path.join(dir, "prompt.md");
    fs.writeFileSync(
      promptPath,
      `${COPYWRITING_SYSTEM_PROMPT}\n\n${prompt}\n\nThe contact sheet image is at: ./contact-sheet.jpg\n${RESPONSE_RULES}\n`
    );

    currentStage = "synthesis";
    currentPercent = 55;
    currentSummary = "Local CLI is writing the listing.";
    await flushProgressNow();

    const instruction = `${JOB_INSTRUCTION} ${RESPONSE_RULES}`;
    const { draft, provider } = await generateDraftViaCli({
      exec: params.exec,
      providers: params.providers,
      instruction,
      cwd: dir,
      dirs: [dir],
      bannedLanguage: context.shopProfile?.banned_language,
      onLog: (entry) => onLog(entry),
      onStdoutLine: (line) => {
        const formatted = formatStreamJsonEvent(line);
        if (formatted) {
          onLog(formatted);
        }
      },
    });

    currentStage = "validation";
    currentPercent = 85;
    currentSummary = `Auditing Etsy rules (${provider}).`;
    onLog(`Completed draft via ${provider}`, true);
    await flushProgressNow();

    await params.completeCopywriting(draft);
    return { provider };
  } catch (err) {
    onLog(`Error: ${(err as Error).message.slice(0, 140)}`, true);
    await flushProgressNow().catch(() => {});
    throw err;
  } finally {
    clearInterval(heartbeatTimer);
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(agyConfigDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // best effort; the OS temp cleaner handles leftovers
    }
  }
}

export async function processJob(
  db: Db,
  jobId: string,
  options: { providers: ProviderName[]; exec: CommandExecutor; evidenceRoot?: string }
): Promise<{ provider: ProviderName }> {
  const job = await getJobById(db, jobId);

  return executeJobWithCli({
    job,
    providers: options.providers,
    exec: options.exec,
    evidenceRoot: options.evidenceRoot,
    loadContextAndSheet: async () => {
      const context = await getJobContext(db, jobId);
      const sheet = await prepareEvidenceSheet({
        db,
        workspaceId: job.workspace_id,
        productId: job.product_id,
        referenceImageId: context.product.reference_image_id,
        sizingImageIds: context.product.sizing_image_ids ?? [],
        includeTileBuffers: true,
      });
      return {
        context,
        sheetBuffer: sheet.contactSheetBuffer,
        sheetManifest: sheet.manifest,
        tileBuffers: sheet.tileBuffers,
      };
    },
    updateProgress: (stage, percent, message) =>
      updateJobProgress(db, jobId, stage, percent, message),
    completeScenePrompts: async (payload, completionMessage) => {
      // Same guarded, transactional completion as the HTTP complete route.
      await completeScenePromptJob(db, jobId, payload, completionMessage);
    },
    completeCopywriting: async (draft) => {
      await completeJob(db, jobId, draft);
    },
  });
}

export const MAX_POLL_BACKOFF_MS = 60_000;

/** Wait after the nth poll error in a row: pollMs, doubling, capped at 60 seconds. */
export function pollBackoffMs(pollMs: number, failures: number): number {
  return Math.min(pollMs * 2 ** Math.max(0, failures - 1), MAX_POLL_BACKOFF_MS);
}

/**
 * Claims the next job, surviving network blips. A failed claim is logged and
 * retried with backoff (returns undefined), so one Wi-Fi drop or 5xx no longer
 * ends the worker. Rethrows in --once mode and when the server rejects the
 * token (401/403), since retrying cannot fix those.
 */
async function claimOrBackoff<T>(
  claim: () => Promise<T>,
  opts: Pick<WorkerOptions, "once" | "pollMs">,
  state: { failures: number },
  log: (msg: string) => void
): Promise<T | undefined> {
  try {
    const result = await claim();
    state.failures = 0;
    return result;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (opts.once || status === 401 || status === 403) throw err;
    state.failures++;
    const waitMs = pollBackoffMs(opts.pollMs, state.failures);
    log(`[poll error] ${(err as Error).message}. Retrying in ${Math.ceil(waitMs / 1000)}s.`);
    await new Promise((r) => setTimeout(r, waitMs));
    return undefined;
  }
}

export async function runWorker(
  db: Db,
  opts: WorkerOptions,
  exec: CommandExecutor = defaultExecutor,
  log: (msg: string) => void = (m) => process.stdout.write(`${m}\n`)
): Promise<number> {
  const providers = selectProviders(opts.provider);
  let processed = 0;
  const pollState = { failures: 0 };
  for (;;) {
    const claimed = await claimOrBackoff(() => claimNextJob(db, opts.workspaceId), opts, pollState, log);
    if (claimed === undefined) continue;
    const job = claimed;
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
      try {
        // Fenced to this claim: a re-queued job claimed by another worker is left alone.
        await failJob(db, job.id, (err as Error).message.slice(0, 1000), {
          attempt: job.attempts,
        });
      } catch (failErr) {
        log(`Could not mark job ${job.id} failed: ${(failErr as Error).message}`);
      }
    }
    processed++;
    if (opts.once) return processed;
  }
}

interface HttpJobContextPayload {
  job: JobRecord;
  product: JobContext["product"];
  shopProfile: JobContext["shopProfile"];
  parentDraft?: JobContext["parentDraft"];
  siblingContext?: JobContext["siblingContext"];
  evidenceSheet?: {
    contactSheetBase64: string;
    manifest: EvidenceSheetResult["manifest"];
  };
}

export async function runHttpWorker(
  opts: WorkerOptions,
  exec: CommandExecutor = defaultExecutor,
  log: (msg: string) => void = (m) => process.stdout.write(`${m}\n`),
  fetchImpl: typeof fetch = fetch,
  evidenceRoot?: string
): Promise<number> {
  const apiUrl = normalizeApiUrl(opts.apiUrl);
  const token = opts.token?.trim();
  const workspaceId = opts.workspaceId?.trim();

  if (!apiUrl || !token) {
    throw new Error("Both --api-url and --token are required in HTTP worker mode.");
  }
  if (!workspaceId) {
    throw new Error("--workspace=<id> or ELS_WORKSPACE_ID is required in HTTP worker mode.");
  }

  const apiRequest = async <T>(pathname: string, init?: RequestInit): Promise<T> => {
    const res = await fetchImpl(`${apiUrl}${pathname}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        [WORKER_VERSION_HEADER]: String(WORKER_PROTOCOL_VERSION),
        ...(init?.headers || {}),
      },
    });

    const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
    if (!res.ok) {
      throw Object.assign(new Error(data.error || `HTTP ${res.status} ${res.statusText}`), {
        status: res.status,
      });
    }
    return data;
  };

  const providers = selectProviders(opts.provider);
  let processed = 0;
  const pollState = { failures: 0 };

  for (;;) {
    const claimed = await claimOrBackoff(
      () =>
        apiRequest<{ ok: boolean; job: JobRecord | null }>(
          `/api/workspaces/${workspaceId}/jobs/claim-next`,
          { method: "POST" }
        ),
      opts,
      pollState,
      log
    );
    if (claimed === undefined) continue;

    const job = claimed.job;
    if (!job) {
      if (opts.once) return processed;
      await new Promise((r) => setTimeout(r, opts.pollMs));
      continue;
    }

    log(`Claimed job ${job.id}`);
    try {
      const { provider } = await executeJobWithCli({
        job,
        providers,
        exec,
        evidenceRoot,
        loadContextAndSheet: async () => {
          const ctxRes = await apiRequest<{ ok: boolean; context: HttpJobContextPayload }>(
            `/api/workspaces/${workspaceId}/jobs/${job.id}/context`,
            { method: "GET" }
          );
          const ctx = ctxRes.context;
          if (!ctx?.evidenceSheet?.contactSheetBase64) {
            throw new Error("Job context did not include evidenceSheet.contactSheetBase64");
          }
          const manifestImages = ctx.evidenceSheet.manifest?.images ?? [];
          const tileBuffers: Array<{ position: number; id: string; buffer: Buffer }> = [];
          let tileCursor = 0;
          const tileWorkers = Array.from(
            { length: Math.min(6, manifestImages.length) },
            async () => {
              while (tileCursor < manifestImages.length) {
                const entry = manifestImages[tileCursor++];
                try {
                  const tileRes = await fetchImpl(
                    `${apiUrl}/api/workspaces/${workspaceId}/jobs/${job.id}/images/${entry.id}`,
                    {
                      method: "GET",
                      headers: { Authorization: `Bearer ${token}` },
                    }
                  );
                  if (tileRes.ok) {
                    const ab = await tileRes.arrayBuffer();
                    tileBuffers.push({
                      position: entry.position,
                      id: entry.id,
                      buffer: Buffer.from(ab),
                    });
                  }
                } catch {
                  // Best-effort tile download
                }
              }
            }
          );
          await Promise.all(tileWorkers);

          return {
            context: {
              product: ctx.product,
              shopProfile: ctx.shopProfile,
              parentDraft: ctx.parentDraft,
              siblingContext: ctx.siblingContext,
            },
            sheetBuffer: Buffer.from(ctx.evidenceSheet.contactSheetBase64, "base64"),
            sheetManifest: ctx.evidenceSheet.manifest,
            tileBuffers,
          };
        },
        updateProgress: (stage, percent, message) =>
          apiRequest(`/api/workspaces/${workspaceId}/jobs/${job.id}/progress`, {
            method: "POST",
            body: JSON.stringify({ stage, percent, message }),
          }),
        completeScenePrompts: async (payload) => {
          await apiRequest(`/api/workspaces/${workspaceId}/jobs/${job.id}/complete`, {
            method: "POST",
            body: JSON.stringify(payload),
          });
        },
        completeCopywriting: async (draft) => {
          await apiRequest(`/api/workspaces/${workspaceId}/jobs/${job.id}/complete`, {
            method: "POST",
            body: JSON.stringify(draft),
          });
        },
      });
      log(`Completed job ${job.id} via ${provider}`);
    } catch (err) {
      const msg = (err as Error).message;
      log(`Failed job ${job.id}: ${msg}`);
      await apiRequest(`/api/workspaces/${workspaceId}/jobs/${job.id}/fail`, {
        method: "POST",
        body: JSON.stringify({ error: msg.slice(0, 1000), attempt: job.attempts }),
      }).catch(() => {});
    }

    processed++;
    if (opts.once) return processed;
  }
}

if (process.env.NODE_ENV !== "test" && require.main === module) {
  (async () => {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.apiUrl || opts.token) {
      await runHttpWorker(opts);
      return;
    }
    const { getCliDb } = await import("./jobs");
    await runWorker(getCliDb(), opts);
  })().catch((error) => {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1;
  });
}
