import {
  AGY_CONFIG_DIR_FLAG,
  AGY_CONFIG_DIR_SUFFIX,
  AGY_LOCKDOWN_FLAGS,
  CLAUDE_LOCKDOWN_FLAGS,
  JOB_INSTRUCTION,
  WORKER_PROTOCOL_VERSION,
  WORKER_VERSION_HEADER,
} from "@/lib/cli-sandbox";

/**
 * Generates a standalone, zero-dependency Node.js (.mjs) worker bridge script
 * that connects a user's local `agy` (Antigravity) or `claude` CLI subscription
 * to their Etsy Listing Studio workspace via scoped `els_wk_...` tokens.
 * Its safety rules come from cli-sandbox.ts, shared with src/cli/worker.ts.
 */
export function buildStandaloneWorkerScript(defaults?: {
  apiUrl?: string;
  workspaceId?: string;
  token?: string;
}): string {
  const defaultApiUrl = JSON.stringify(defaults?.apiUrl?.trim().replace(/\/+$/, "") || "");
  const defaultWorkspaceId = JSON.stringify(defaults?.workspaceId?.trim() || "");
  const defaultToken = JSON.stringify(defaults?.token?.trim() || "");

  return `#!/usr/bin/env node
/**
 * Etsy Listing Studio — Standalone Local CLI Worker Bridge
 * Zero-dependency helper: connects your local Antigravity (agy) or Claude (claude) CLI
 * to your Etsy Listing Studio workspace using a scoped els_wk_... worker token.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_API_URL = ${defaultApiUrl};
const DEFAULT_WORKSPACE_ID = ${defaultWorkspaceId};
const DEFAULT_TOKEN = ${defaultToken};
const WORKER_VERSION = ${JSON.stringify(String(WORKER_PROTOCOL_VERSION))};
const WORKER_VERSION_HEADER = ${JSON.stringify(WORKER_VERSION_HEADER)};
const AGY_LOCKDOWN_FLAGS = ${JSON.stringify(AGY_LOCKDOWN_FLAGS)};
const CLAUDE_LOCKDOWN_FLAGS = ${JSON.stringify(CLAUDE_LOCKDOWN_FLAGS)};
const JOB_INSTRUCTION = ${JSON.stringify(JOB_INSTRUCTION)};

function normalizeApiUrl(value) {
  const trimmed = String(value || "").trim().replace(/\\/+$/, "");
  return trimmed || undefined;
}

function parseArgs(argv) {
  const opts = {
    once: false,
    provider: "auto",
    pollMs: 5000,
    workspaceId: process.env.ELS_WORKSPACE_ID?.trim() || DEFAULT_WORKSPACE_ID || undefined,
    apiUrl: normalizeApiUrl(process.env.ELS_API_URL) || normalizeApiUrl(DEFAULT_API_URL),
    token: process.env.ELS_WORKER_TOKEN?.trim() || DEFAULT_TOKEN || undefined,
  };
  for (const arg of argv) {
    if (arg === "--") continue;
    if (arg === "--once") opts.once = true;
    else if (arg.startsWith("--provider=")) {
      const v = arg.slice("--provider=".length);
      if (v !== "auto" && v !== "agy" && v !== "claude") {
        throw new Error(\`Unknown provider "\${v}". Use auto, agy, or claude.\`);
      }
      opts.provider = v;
    } else if (arg.startsWith("--workspace=")) {
      opts.workspaceId = arg.slice("--workspace=".length).trim() || undefined;
    } else if (arg.startsWith("--poll-ms=")) {
      const n = Number(arg.slice("--poll-ms=".length));
      if (!Number.isFinite(n) || n < 500) throw new Error("--poll-ms must be >= 500.");
      opts.pollMs = n;
    } else if (arg.startsWith("--api-url=")) {
      opts.apiUrl = normalizeApiUrl(arg.slice("--api-url=".length));
    } else if (arg.startsWith("--token=")) {
      opts.token = arg.slice("--token=".length).trim() || undefined;
    } else {
      throw new Error(\`Unknown argument: \${arg}\`);
    }
  }
  return opts;
}

// The model the Operator picked in agy. Jobs run without the Operator's config, so it is passed along.
function operatorAgyModel() {
  try {
    const file = path.join(os.homedir(), ".gemini", "antigravity-cli", "settings.json");
    const model = JSON.parse(fs.readFileSync(file, "utf8")).model;
    return typeof model === "string" && model ? model : undefined;
  } catch {
    return undefined;
  }
}

// agy also gets an empty config folder, so none of the Operator's own MCP servers or hooks start.
// Least privilege: agy gets no shell, no MCP and no files outside the job
// folder; claude may only Read. Anything else is denied and the job fails.
function buildProviderInvocation(provider, instruction, dirs) {
  if (provider === "agy") {
    const model = operatorAgyModel();
    return {
      command: "agy",
      args: [
        "-p",
        instruction,
        "--output-format",
        "stream-json",
        ...AGY_LOCKDOWN_FLAGS,
        "${AGY_CONFIG_DIR_FLAG}" + dirs[0] + "${AGY_CONFIG_DIR_SUFFIX}",
        ...(model ? ["--model", model] : []),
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

function resolveExecutable(command) {
  const dirs = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? [".exe", ".cmd"] : [""];
  for (const ext of exts) {
    for (const dir of dirs) {
      const candidate = path.join(dir, command + ext);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {}
    }
  }
  return null;
}

// Never spawn through a shell: no argument can be re-read as a command.
function buildSpawnPlan(command, args) {
  if (process.platform !== "win32") {
    return { file: command, args, detached: true };
  }
  const resolved = resolveExecutable(command);
  if (!resolved) throw new Error(command + " CLI not found on PATH.");
  if (/\\.(cmd|bat)$/i.test(resolved)) {
    const match = fs.readFileSync(resolved, "utf8").match(/"%~?dp0%?\\\\([^"]+?\\.(exe|cjs|mjs|js))"/i);
    if (!match) throw new Error("Cannot run " + resolved + " without a shell; install the native " + command + " CLI.");
    const entry = path.join(path.dirname(resolved), ...match[1].split("\\\\"));
    if (match[2].toLowerCase() === "exe") return { file: entry, args, detached: false };
    return { file: process.execPath, args: [entry, ...args], detached: false };
  }
  return { file: resolved, args, detached: false };
}

// On timeout, kill the CLI and everything it started.
function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(-pid, "SIGKILL");
    }
  } catch {}
}

function execCommand(command, args, { cwd, timeoutMs, onStdoutLine }) {
  return new Promise((resolve, reject) => {
    let plan;
    try {
      plan = buildSpawnPlan(command, args);
    } catch (err) {
      reject(err);
      return;
    }
    const child = spawn(plan.file, plan.args, {
      cwd,
      shell: false,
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
        let idx = lineBuffer.indexOf("\\n");
        while (idx !== -1) {
          const line = lineBuffer.slice(0, idx).replace(/\\r$/, "");
          lineBuffer = lineBuffer.slice(idx + 1);
          if (line.trim()) {
            try { onStdoutLine(line); } catch {}
          }
          idx = lineBuffer.indexOf("\\n");
        }
      }
    });
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (onStdoutLine && lineBuffer.trim()) {
        try { onStdoutLine(lineBuffer.replace(/\\r$/, "")); } catch {}
      }
      resolve({ stdout, stderr, code });
    });
  });
}

function extractJsonObject(text) {
  const trimmed = String(text || "").trim();
  const candidates = [trimmed];
  const fenced = trimmed.match(/\`\`\`(?:json)?\\s*([\\s\\S]*?)\`\`\`/i);
  if (fenced) candidates.push(fenced[1].trim());
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {}
  }
  return undefined;
}

function unwrapPayload(initialValue, isMatch) {
  let value = initialValue;
  for (let depth = 0; depth < 4 && value && typeof value === "object"; depth++) {
    if (isMatch(value)) return value;
    if (value.is_error === true) {
      throw new Error(\`CLI reported an error: \${String(value.result ?? "unknown")}\`);
    }
    const next =
      value.structured_output ?? value.result ?? value.response ?? value.output ?? value.text ?? value.content;
    if (typeof next === "string") value = extractJsonObject(next);
    else if (next && typeof next === "object") value = next;
    else break;
  }
  return null;
}

function parseCliOutput(stdout, isMatch, label) {
  const direct = unwrapPayload(extractJsonObject(stdout), isMatch);
  if (direct) return direct;

  const lines = String(stdout || "").split(/\\r?\\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    const parsed = extractJsonObject(line);
    if (!parsed || typeof parsed !== "object") continue;

    const matched = unwrapPayload(parsed, isMatch);
    if (matched) return matched;

    if (parsed.type === "assistant" && parsed.message && Array.isArray(parsed.message.content)) {
      for (let j = parsed.message.content.length - 1; j >= 0; j--) {
        const block = parsed.message.content[j];
        if (block && typeof block.text === "string") {
          const nested = unwrapPayload(extractJsonObject(block.text), isMatch);
          if (nested) return nested;
        }
      }
    }
  }
  throw new Error(\`CLI output did not contain a valid \${label} JSON object.\`);
}

function resolveTileToImageId(manifest, tileNumber) {
  if (!manifest || !Array.isArray(manifest.images) || !Number.isFinite(tileNumber)) return null;
  const hit = manifest.images.find(
    (img) => Number(img.position ?? img.tile_number) === Number(tileNumber)
  );
  return hit?.id || hit?.image_id || null;
}

async function runWorker() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.apiUrl || !opts.token || !opts.workspaceId) {
    console.error("Usage: node etsy-worker.mjs --api-url=<URL> --workspace=<ID> --token=<els_wk_...>");
    process.exit(1);
  }

  const providers = opts.provider === "auto" ? ["agy", "claude"] : [opts.provider];

  console.log("");
  console.log("==============================================================");
  console.log("  Etsy Listing Studio — Local CLI Worker Bridge");
  console.log("==============================================================");
  console.log(\`  Website   : \${opts.apiUrl}\`);
  console.log(\`  Workspace : \${opts.workspaceId}\`);
  console.log(\`  Providers : \${providers.join(" -> ")}\`);
  console.log("--------------------------------------------------------------");
  console.log("  Worker connected — waiting for jobs from your workspace...");
  console.log("  (Keep this terminal open while generating listings.)");
  console.log("==============================================================");
  console.log("");

  const apiRequest = async (pathname, init = {}) => {
    const res = await fetch(\`\${opts.apiUrl}\${pathname}\`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: \`Bearer \${opts.token}\`,
        [WORKER_VERSION_HEADER]: WORKER_VERSION,
        ...(init.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 426) {
      console.error(data.error || "This worker is out of date. Download the new etsy-worker.mjs from Settings.");
      process.exit(1);
    }
    if (!res.ok) throw new Error(data.error || \`HTTP \${res.status} \${res.statusText}\`);
    return data;
  };

  for (;;) {
    let claimed;
    try {
      claimed = await apiRequest(\`/api/workspaces/\${opts.workspaceId}/jobs/claim-next\`, {
        method: "POST",
      });
    } catch (err) {
      console.error(\`[poll error] \${err.message}\`);
      if (opts.once) break;
      await new Promise((r) => setTimeout(r, opts.pollMs));
      continue;
    }

    const job = claimed?.job;
    if (!job) {
      if (opts.once) break;
      await new Promise((r) => setTimeout(r, opts.pollMs));
      continue;
    }

    console.log(\`[\${new Date().toLocaleTimeString()}] Claimed job \${job.id} (\${job.kind})\`);
    // Fresh, empty jail folder per job: the CLI's cwd and only --add-dir.
    // Full path: claude does not match Windows short names (TYRONE~1) against its allowed folder.
    const jobDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "els-job-")));
    // agy's empty config sits outside the job folder, so the model cannot read it.
    fs.mkdirSync(jobDir + "${AGY_CONFIG_DIR_SUFFIX}", { mode: 0o700 });

    // Job lease heartbeat: the server reclaims a processing job after 15 min
    // without an update, so post progress every minute while the CLI runs.
    let heartbeatStage = "context";
    let heartbeatPercent = 15;
    let heartbeatMessage = "Local worker is preparing the job.";
    const heartbeat = setInterval(() => {
      apiRequest(\`/api/workspaces/\${opts.workspaceId}/jobs/\${job.id}/progress\`, {
        method: "POST",
        body: JSON.stringify({ stage: heartbeatStage, percent: heartbeatPercent, message: heartbeatMessage }),
      }).catch(() => {});
    }, 60_000);

    try {
      const ctxRes = await apiRequest(\`/api/workspaces/\${opts.workspaceId}/jobs/\${job.id}/context\`, {
        method: "GET",
      });
      const ctx = ctxRes.context;
      if (!ctx?.evidenceSheet?.contactSheetBase64 || !ctx?.serverPrompt) {
        throw new Error("Server job context was incomplete.");
      }

      const sheetPath = path.join(jobDir, "contact-sheet.jpg");
      const promptPath = path.join(jobDir, "prompt.md");
      fs.writeFileSync(sheetPath, Buffer.from(ctx.evidenceSheet.contactSheetBase64, "base64"));
      fs.writeFileSync(promptPath, ctx.serverPrompt, "utf8");

      const manifestImages = ctx.evidenceSheet.manifest?.images || [];
      if (manifestImages.length > 0) {
        const tilesDir = path.join(jobDir, "tiles");
        fs.mkdirSync(tilesDir, { recursive: true });
        let tileCursor = 0;
        const workers = Array.from({ length: Math.min(6, manifestImages.length) }, async () => {
          while (tileCursor < manifestImages.length) {
            const entry = manifestImages[tileCursor++];
            const pos = Number(entry.position ?? entry.tile_number);
            const imgId = entry.id || entry.image_id;
            if (!Number.isFinite(pos) || !imgId) continue;
            try {
              const tileRes = await fetch(
                \`\${opts.apiUrl}/api/workspaces/\${opts.workspaceId}/jobs/\${job.id}/images/\${imgId}\`,
                { method: "GET", headers: { Authorization: \`Bearer \${opts.token}\` } }
              );
              if (tileRes.ok) {
                const ab = await tileRes.arrayBuffer();
                const name = \`tile-\${String(pos).padStart(2, "0")}.jpg\`;
                fs.writeFileSync(path.join(tilesDir, name), Buffer.from(ab));
              }
            } catch {
              // Best-effort full-res tile fetch
            }
          }
        });
        await Promise.all(workers);
      }

      heartbeatStage = "synthesis";
      heartbeatPercent = 50;
      heartbeatMessage = \`Local CLI (\${providers.join(" -> ")}) is processing your listing.\`;
      await apiRequest(\`/api/workspaces/\${opts.workspaceId}/jobs/\${job.id}/progress\`, {
        method: "POST",
        body: JSON.stringify({
          stage: heartbeatStage,
          percent: heartbeatPercent,
          message: heartbeatMessage,
        }),
      });

      // Fixed text only: the untrusted prompt stays in ./prompt.md.
      const instruction = \`\${JOB_INSTRUCTION} \${String(ctx.responseRules || "").replace(/[\\r\\n]+/g, " ")}\`;
      const isScene = job.kind === "scene.prompts";
      const isMatch = isScene
        ? (obj) => typeof obj.flowPrompt === "string" && Array.isArray(obj.prompts)
        : (obj) => Boolean(obj.listing && typeof obj.listing === "object");

      let result = null;
      let usedProvider = null;
      const errors = [];

      for (const provider of providers) {
        try {
          console.log(\`  -> Running \${provider} CLI...\`);
          const inv = buildProviderInvocation(provider, instruction, [jobDir]);
          const res = await execCommand(inv.command, inv.args, {
            cwd: jobDir,
            timeoutMs: 10 * 60_000,
          });
          if (/auto-denied/i.test(res.stderr + "\\n" + res.stdout)) {
            throw new Error(\`\${provider} tried an action that is blocked for safety (shell command, file write or web access), so the job was stopped. The supplier text may contain hidden instructions.\`);
          }
          if (res.code !== 0) {
            throw new Error(\`\${provider} exited with code \${res.code}: \${(res.stderr || res.stdout).slice(0, 300)}\`);
          }
          result = parseCliOutput(res.stdout, isMatch, isScene ? "ScenePromptOutput" : "CopywritingResultDraftV1");
          usedProvider = provider;
          break;
        } catch (err) {
          errors.push(\`\${provider}: \${err.message}\`);
        }
      }

      if (!result) {
        throw new Error(\`All providers failed. \${errors.join(" | ")}\`);
      }

      if (isScene) {
        const manifest = ctx.evidenceSheet.manifest;
        const payload = {
          analysis: result.analysis ?? null,
          flowPrompt: String(result.flowPrompt || ""),
          flowReferenceImageId: resolveTileToImageId(manifest, result.flowTileNumber),
          prompts: (result.prompts || []).map((item) => ({
            ...item,
            referenceImageId: resolveTileToImageId(manifest, item.tileNumber),
          })),
        };
        await apiRequest(\`/api/workspaces/\${opts.workspaceId}/jobs/\${job.id}/complete\`, {
          method: "POST",
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest(\`/api/workspaces/\${opts.workspaceId}/jobs/\${job.id}/complete\`, {
          method: "POST",
          body: JSON.stringify(result),
        });
      }

      console.log(\`[\${new Date().toLocaleTimeString()}] Completed job \${job.id} via \${usedProvider}\`);
    } catch (err) {
      console.error(\`[\${new Date().toLocaleTimeString()}] Failed job \${job.id}: \${err.message}\`);
      await apiRequest(\`/api/workspaces/\${opts.workspaceId}/jobs/\${job.id}/fail\`, {
        method: "POST",
        body: JSON.stringify({ error: String(err.message || err).slice(0, 1000), attempt: job.attempts }),
      }).catch(() => {});
    } finally {
      clearInterval(heartbeat);
      try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch {}
      try { fs.rmSync(jobDir + "${AGY_CONFIG_DIR_SUFFIX}", { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
    }

    if (opts.once) break;
  }
}

runWorker().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
`;
}
