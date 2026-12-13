import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// Guard for src/**/*.tsx: native confirm()/alert() ignore dark mode and focus rules,
// block the page and break Playwright runs. Use <ConfirmDialog /> and the activity toast.

const ROOT = join(__dirname, "..", "..");
const SRC = join(ROOT, "src");

const NATIVE_DIALOG = /(?:\bwindow\.(?:confirm|alert)\(|(?<![\w.$])(?:confirm|alert)\()/;

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return tsxFiles(full);
    return full.endsWith(".tsx") ? [full] : [];
  });
}

export function nativeDialogLines(source: string): string[] {
  return source
    .split(/\r?\n/)
    .filter((line) => NATIVE_DIALOG.test(line))
    .map((line) => line.trim());
}

describe("no native dialogs", () => {
  it("detects window.confirm, confirm and alert calls, but not look-alikes", () => {
    expect(
      nativeDialogLines(
        [
          `if (!window.confirm("Sure?")) return;`,
          `if (!confirm("Discard?")) return;`,
          `alert(err.message);`,
          `onConfirm={() => handleConfirm()}`,
          `setConfirmState(null);`,
          `role="alert"`,
          `showAlert(x);`,
        ].join("\n"),
      ),
    ).toEqual([`if (!window.confirm("Sure?")) return;`, `if (!confirm("Discard?")) return;`, `alert(err.message);`]);
  });

  it("src/**/*.tsx never calls window.confirm, confirm or alert", () => {
    const hits = tsxFiles(SRC).flatMap((file) => {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      return nativeDialogLines(readFileSync(file, "utf8")).map((line) => `${rel}: ${line}`);
    });
    expect(hits).toEqual([]);
  });
});
