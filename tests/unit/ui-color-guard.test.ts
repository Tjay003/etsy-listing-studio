import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// Theme guard for src/**/*.tsx. Colors must come from the design tokens (tokens.css via
// tailwind.preset.cjs) so they flip in dark mode; `outline-none` must come with a
// keyboard focus style.

const ROOT = join(__dirname, "..", "..");
const SRC = join(ROOT, "src");
// The brand logo is the only place allowed to hard-code brand colors.
const ALLOWLIST = new Set(["src/components/brand-logo.tsx"]);
// Files allowed to keep hex color string literals, each with its reason.
const HEX_LITERAL_ALLOWLIST: Record<string, string> = {
  // The scene preset swatches preview each preset's photo look, so they stay fixed in both themes.
  "src/components/studio/scene-studio-pane.tsx": "decorative scene preset swatches",
};

const COLOR_PREFIX =
  "(?:bg|text|border(?:-[trblxyse])?|ring|ring-offset|outline|divide|from|via|to|fill|stroke|placeholder|accent|caret|decoration|shadow)";
const HUES =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";

const HEX_CLASS = new RegExp(`(?:^|[\\s"'\`:])(${COLOR_PREFIX}-\\[#[0-9a-fA-F]{3,8}\\](?:/\\d+)?)`, "g");
const PALETTE_CLASS = new RegExp(
  `(?:^|[\\s"'\`:])(${COLOR_PREFIX}-(?:(?:${HUES})-\\d{2,3}|white|black)(?:/\\d+)?)(?=[\\s"'\`]|$)`,
  "g",
);
// A string literal that is only a hex color, e.g. style={{ background: "#0F766E" }}.
const HEX_LITERAL = /["'`](#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))["'`]/g;
// Modal scrims stay black in both themes.
const SCRIM = /^bg-black\/\d+$/;

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return tsxFiles(full);
    return full.endsWith(".tsx") ? [full] : [];
  });
}

export function hardCodedColors(source: string): string[] {
  const hits: string[] = [];
  for (const m of source.matchAll(HEX_CLASS)) hits.push(m[1]);
  for (const m of source.matchAll(PALETTE_CLASS)) if (!SCRIM.test(m[1])) hits.push(m[1]);
  return hits;
}

export function hexLiterals(source: string): string[] {
  return [...source.matchAll(HEX_LITERAL)].map((m) => m[1]);
}

/** Lines that remove the outline without a focus-visible replacement. */
export function unfocusableLines(source: string): string[] {
  return source
    .split(/\r?\n/)
    .filter((line) => /(?:^|[\s"'`])(?:focus:)?outline-none(?=[\s"'`]|$)/.test(line))
    .filter((line) => !/focus-visible:|\bfocus-ring\b/.test(line))
    .map((line) => line.trim());
}

function scan(check: (source: string) => string[], alsoSkip: readonly string[] = []): string[] {
  return tsxFiles(SRC).flatMap((file) => {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    if (ALLOWLIST.has(rel) || alsoSkip.includes(rel)) return [];
    return check(readFileSync(file, "utf8")).map((hit) => `${rel}: ${hit}`);
  });
}

describe("ui color guard", () => {
  it("detects hex and default-palette color classes, but not tokens or scrims", () => {
    expect(
      hardCodedColors(
        `className="bg-[#FDE3E1] text-[#7F1D1D] hover:text-red-600 bg-accent text-white border-white/10 bg-black/60 bg-ok-bg text-ok-fg w-[#x]"`,
      ),
    ).toEqual(["bg-[#FDE3E1]", "text-[#7F1D1D]", "text-red-600", "text-white", "border-white/10"]);
  });

  it("detects hex color string literals, but not other strings that contain #", () => {
    expect(
      hexLiterals(
        [`bg: "#A8A29E",`, `color: '#fff'`, "fill={`#123456`}", `href="#section"`, `"bg-[#FDE3E1]"`, `"#12345"`].join("\n"),
      ),
    ).toEqual(["#A8A29E", "#fff", "#123456"]);
  });

  it("detects outline-none without a focus-visible style", () => {
    expect(
      unfocusableLines(
        [`className="outline-none"`, `className="focus:outline-none"`, `className="focus-ring"`, `className="outline-none focus-visible:ring-2"`].join("\n"),
      ),
    ).toEqual([`className="outline-none"`, `className="focus:outline-none"`]);
  });

  it("src/**/*.tsx uses only token colors", () => {
    expect(scan(hardCodedColors)).toEqual([]);
  });

  it("src/**/*.tsx has no hex color string literals outside the allowlist", () => {
    expect(scan(hexLiterals, Object.keys(HEX_LITERAL_ALLOWLIST))).toEqual([]);
  });

  it("src/**/*.tsx never removes the focus outline without a replacement", () => {
    expect(scan(unfocusableLines)).toEqual([]);
  });
});
