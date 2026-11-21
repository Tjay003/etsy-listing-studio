const PROGRESS_LOG_DELIMITER = "\n---\n";
const DEFAULT_MAX_LOG_LINES = 15;

export interface ParsedProgressMessage {
  summary: string;
  logs: string[];
}

/**
 * Encodes a 1-line human summary and the tail of formatted CLI logs into a
 * single string stored in `jobs.progress_message`.
 */
export function formatProgressMessage(
  summary: string,
  logs: string[],
  maxLines: number = DEFAULT_MAX_LOG_LINES
): string {
  const cleanSummary = summary.trim();
  const tail = logs.filter((l) => l.trim().length > 0).slice(-Math.max(1, maxLines));
  if (tail.length === 0) return cleanSummary;
  return `${cleanSummary}${PROGRESS_LOG_DELIMITER}${tail.join("\n")}`;
}

/**
 * Splits a `jobs.progress_message` value into its 1-line summary and any
 * attached CLI log lines.
 */
export function parseProgressMessage(
  raw: string | null | undefined
): ParsedProgressMessage {
  if (!raw) return { summary: "", logs: [] };
  const idx = raw.indexOf(PROGRESS_LOG_DELIMITER);
  if (idx === -1) {
    return { summary: raw, logs: [] };
  }
  const summary = raw.slice(0, idx);
  const logBlock = raw.slice(idx + PROGRESS_LOG_DELIMITER.length);
  const logs = logBlock
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
  return { summary, logs };
}

function truncate(text: string, maxLen: number): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, Math.max(0, maxLen - 3))}...`;
}

function basename(filePath: string): string {
  const parts = filePath.split(/[/\\]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : filePath;
}

function summarizeToolInput(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const record = input as Record<string, unknown>;
  const pathKeys = ["file_path", "path", "file", "AbsolutePath", "Path", "target"];
  for (const key of pathKeys) {
    const val = record[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return basename(val.trim());
    }
  }
  if (typeof record.command === "string" && record.command.trim().length > 0) {
    return truncate(record.command, 48);
  }
  if (typeof record.pattern === "string" && record.pattern.trim().length > 0) {
    return truncate(record.pattern, 40);
  }
  if (typeof record.query === "string" && record.query.trim().length > 0) {
    return truncate(record.query, 40);
  }
  return "";
}

function formatToolUse(name: string, input: unknown): string {
  const arg = summarizeToolInput(input);
  return arg ? `Tool -> ${name}(${arg})` : `Tool -> ${name}`;
}

/**
 * Parses a single NDJSON line from `agy` / `claude` `--output-format stream-json`
 * and returns a concise, human-readable log entry, or `null` for noisy deltas,
 * base64 payloads, or full prompt dumps.
 */
export function formatStreamJsonEvent(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;

  let event: Record<string, unknown>;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    event = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  const type = typeof event.type === "string" ? event.type : "";

  // Ignore noisy streaming deltas and raw tool results (which may include base64 images or prompt.md text)
  if (
    type === "stream_event" ||
    type === "content_block_delta" ||
    type === "content_block_stop" ||
    type === "message_delta" ||
    type === "message_stop" ||
    type === "user"
  ) {
    return null;
  }

  if (type === "system") {
    if (event.subtype === "init") {
      const model = typeof event.model === "string" ? event.model : "";
      return model ? `Session started (${model})` : "Session started";
    }
    return null;
  }

  if (type === "message_start") {
    return "Assistant started";
  }

  if (type === "content_block_start") {
    const block = event.content_block;
    if (block && typeof block === "object") {
      const b = block as Record<string, unknown>;
      if (b.type === "tool_use" && typeof b.name === "string") {
        return formatToolUse(b.name, b.input);
      }
    }
    return null;
  }

  if (type === "tool_use") {
    const name =
      (typeof event.name === "string" && event.name) ||
      (typeof event.tool_name === "string" && event.tool_name) ||
      (typeof event.tool === "string" && event.tool) ||
      "";
    if (!name) return null;
    return formatToolUse(name, event.input ?? event.args ?? event.arguments);
  }

  if (type === "tool_result") {
    if (event.is_error === true) {
      const msg =
        typeof event.content === "string"
          ? event.content
          : typeof event.error === "string"
          ? event.error
          : "Tool execution failed";
      return `Tool error: ${truncate(msg, 120)}`;
    }
    return null;
  }

  if (type === "assistant") {
    const msg = event.message;
    if (msg && typeof msg === "object") {
      const content = (msg as Record<string, unknown>).content;
      if (Array.isArray(content)) {
        const toolLines: string[] = [];
        for (const item of content) {
          if (item && typeof item === "object") {
            const block = item as Record<string, unknown>;
            if (block.type === "tool_use" && typeof block.name === "string") {
              toolLines.push(formatToolUse(block.name, block.input));
            }
          }
        }
        if (toolLines.length > 0) {
          return toolLines.join(" | ");
        }
      }
    }
    return null;
  }

  if (type === "result") {
    if (event.is_error === true) {
      const errText =
        typeof event.result === "string"
          ? event.result
          : typeof event.error === "string"
          ? event.error
          : "CLI error";
      return `Error: ${truncate(errText, 140)}`;
    }
    const durationMs = typeof event.duration_ms === "number" ? event.duration_ms : null;
    return durationMs !== null
      ? `CLI finished (${(durationMs / 1000).toFixed(1)}s)`
      : "CLI finished";
  }

  if (type === "error") {
    const nested =
      event.error && typeof event.error === "object"
        ? (event.error as Record<string, unknown>).message
        : event.error;
    const msg =
      typeof nested === "string"
        ? nested
        : typeof event.message === "string"
        ? event.message
        : "Unknown CLI error";
    return `Error: ${truncate(msg, 140)}`;
  }

  return null;
}
