import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

// Tailwind 3 silently drops class names it cannot generate. This guard compiles every
// shadow / rounded / blur / numeric-spacing class used in src/**/*.tsx against the
// project preset and fails when one produces no CSS (e.g. `shadow-hard-xs` before it
// was defined, or a Tailwind 4 name like `backdrop-blur-xs`).

const require = createRequire(import.meta.url);
const preset = require("../../tailwind.preset.cjs");
const ROOT = join(__dirname, "..", "..");
const SRC = join(ROOT, "src");

const SPACING_PREFIXES = [
  "p", "px", "py", "pt", "pr", "pb", "pl", "ps", "pe",
  "m", "mx", "my", "mt", "mr", "mb", "ml", "ms", "me",
  "gap", "gap-x", "gap-y", "space-x", "space-y",
  "inset", "inset-x", "inset-y", "top", "right", "bottom", "left",
  "w", "h", "min-w", "min-h", "max-w", "max-h", "size",
  "translate-x", "translate-y", "scroll-m", "scroll-p",
];
const CHECKED = new RegExp(
  `^-?(?:(?:shadow|rounded(?:-[trblse]{1,2})?|blur|backdrop-blur)(?:-[a-z0-9-]+)?|(?:${SPACING_PREFIXES.join("|")})-(?:\\d+(?:\\.\\d+)?|px))$`,
);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return tsxFiles(full);
    return full.endsWith(".tsx") ? [full] : [];
  });
}

/** Base utility of a candidate token, with variants (`sm:`, `hover:`), `!` and opacity stripped. */
export function baseUtility(token: string): string | null {
  if (token.includes("[")) return null; // arbitrary values always generate
  const base = token.split(":").pop()!.replace(/^!/, "");
  return CHECKED.test(base) ? base : null;
}

function usedClasses(): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of tsxFiles(SRC)) {
    for (const token of readFileSync(file, "utf8").split(/[\s"'`{}()<>,;=]+/)) {
      const base = baseUtility(token);
      if (base && !found.has(base)) found.set(base, relative(ROOT, file));
    }
  }
  return found;
}

const escapeClass = (cls: string) => "." + cls.replace(/([^a-zA-Z0-9_-])/g, "\\$1");

async function ungenerated(classes: string[]): Promise<string[]> {
  const result = await postcss([
    tailwindcss({ presets: [preset], content: [{ raw: classes.join(" "), extension: "html" }], corePlugins: { preflight: false } }),
  ]).process("@tailwind utilities;", { from: undefined });
  return classes.filter((cls) => !result.css.includes(escapeClass(cls)));
}

describe("tailwind token classes", () => {
  it("flags a class the preset does not define", async () => {
    expect(await ungenerated(["shadow-hard-sm", "shadow-hard-xxl", "px-4.75"])).toEqual(["shadow-hard-xxl", "px-4.75"]);
  });

  it("every shadow / rounded / blur / spacing class used in src/**/*.tsx is generated", async () => {
    const used = usedClasses();
    expect(used.size).toBeGreaterThan(50);
    const missing = await ungenerated([...used.keys()]);
    expect(missing.map((cls) => `${cls} (${used.get(cls)})`)).toEqual([]);
  });
});
