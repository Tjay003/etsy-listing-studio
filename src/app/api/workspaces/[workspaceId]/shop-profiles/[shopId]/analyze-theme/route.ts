import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getShopProfile } from "@/services/shop-profile-service";
import {
  buildProviderInvocation,
  defaultExecutor,
  selectProviders,
} from "@/cli/worker";

const MIME_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

function resolveImageExt(file: File): string {
  const fromMime = MIME_EXT[file.type.toLowerCase()];
  if (fromMime) return fromMime;
  const fromName = path.extname(file.name).toLowerCase();
  if ([".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(fromName)) {
    return fromName === ".jpeg" ? ".jpg" : fromName;
  }
  return ".png";
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // try next candidate
    }
  }
  return undefined;
}

function unwrapThemeCandidate(initial: unknown): string | null {
  let value: unknown = initial;
  for (let depth = 0; depth < 4 && value !== undefined; depth++) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      const nested = tryParseJson(trimmed);
      if (nested && typeof nested === "object") {
        value = nested;
        continue;
      }
      return trimmed || null;
    }
    if (!value || typeof value !== "object") break;
    const obj = value as Record<string, unknown>;
    if (obj.is_error === true) {
      throw new Error(`CLI reported an error: ${String(obj.result ?? "unknown")}`);
    }
    if (typeof obj.theme === "string" && obj.theme.trim()) {
      return obj.theme.trim();
    }
    value =
      obj.structured_output ??
      obj.result ??
      obj.response ??
      obj.output ??
      obj.text ??
      obj.content;
  }
  return null;
}

function extractThemeFromCliOutput(stdout: string): string {
  const direct = unwrapThemeCandidate(tryParseJson(stdout));
  if (direct) return direct;

  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    const parsed = tryParseJson(line);
    if (!parsed || typeof parsed !== "object") continue;

    const candidate = unwrapThemeCandidate(parsed);
    if (candidate) return candidate;

    const obj = parsed as Record<string, unknown>;
    if (obj.type === "assistant" && obj.message && typeof obj.message === "object") {
      const content = (obj.message as Record<string, unknown>).content;
      if (Array.isArray(content)) {
        for (let j = content.length - 1; j >= 0; j--) {
          const block = content[j];
          if (block && typeof block === "object") {
            const text = (block as Record<string, unknown>).text;
            if (typeof text === "string") {
              const nested = unwrapThemeCandidate(text);
              if (nested) return nested;
            }
          }
        }
      }
    }
  }

  throw new Error("CLI output did not contain a Scene Design Theme description.");
}

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string; shopId: string } }
) {
  let tempDir: string | null = null;

  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    await getShopProfile(authCtx.client, params.workspaceId, params.shopId);

    const formData = await request.formData();
    const uploadedFiles: File[] = [];
    for (const value of formData.values()) {
      if (value instanceof File && value.size > 0) {
        uploadedFiles.push(value);
      }
    }

    if (uploadedFiles.length === 0 || uploadedFiles.length > 4) {
      return NextResponse.json(
        { error: "Upload between 1 and 4 inspiration image files." },
        { status: 400 }
      );
    }

    tempDir = path.join(process.cwd(), ".scratch", "theme-inspo", crypto.randomUUID());
    await fs.mkdir(tempDir, { recursive: true });

    const imagePaths: string[] = [];
    for (let i = 0; i < uploadedFiles.length; i++) {
      const file = uploadedFiles[i];
      const ext = resolveImageExt(file);
      const filePath = path.join(tempDir, `inspo-${i + 1}${ext}`);
      const buffer = Buffer.from(await file.arrayBuffer());
      await fs.writeFile(filePath, buffer);
      imagePaths.push(filePath);
    }

    const instruction = [
      "You are an Etsy product photography art director.",
      `Inspect the inspiration image(s) at: ${imagePaths.join(", ")}`,
      "Write a concise 2-4 line reusable Scene Design Theme description capturing:",
      "- lighting (direction, warmth, shadows)",
      "- surfaces & textures",
      "- props & styling accents",
      "- color palette, mood, and photography style",
      "CRITICAL: Do NOT mention any specific product nouns (e.g. no mug, jewelry, candle, shirt, bag) so this theme works as a reusable baseline for any product.",
      'Respond with ONLY a strict raw JSON object matching {"theme":"..."} (no markdown fences, no extra commentary).',
    ].join("\n");

    const providers = selectProviders("auto");
    const failures: string[] = [];
    let theme: string | null = null;

    for (const provider of providers) {
      try {
        const { command, args } = buildProviderInvocation(provider, instruction, [tempDir]);
        const res = await defaultExecutor(command, args, {
          cwd: tempDir,
          timeoutMs: 3 * 60_000,
        });
        if (res.code !== 0) {
          throw new Error(
            `${provider} exited with code ${res.code}: ${(res.stderr || res.stdout).slice(0, 300)}`
          );
        }
        theme = extractThemeFromCliOutput(res.stdout);
        break;
      } catch (err) {
        failures.push(`${provider}: ${(err as Error).message}`);
      }
    }

    if (!theme) {
      throw new Error(`All CLI providers failed. ${failures.join(" | ")}`);
    }

    return NextResponse.json({ ok: true, theme });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    const status =
      msg.includes("Authentication") || msg.includes("token")
        ? 401
        : msg.includes("Unauthorized")
        ? 403
        : msg.includes("not found")
        ? 404
        : 500;
    return NextResponse.json({ error: msg }, { status });
  } finally {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
