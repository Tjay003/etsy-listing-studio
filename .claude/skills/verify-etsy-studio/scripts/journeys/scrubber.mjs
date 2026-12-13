// /scrubber ("Cleaner" in the sidebar): upload a JPEG carrying EXIF, see the audit, download the clean
// file, and prove the downloaded bytes carry no EXIF.
import fs from "node:fs";
import path from "node:path";

export default async function ({ page, shot, fact, photo, assert, sharp, dir }) {
  const input = await photo("camera-shot.jpg", { r: 200, g: 120, b: 60 });
  const before = await sharp(input).metadata();
  assert.ok(before.exif, "fixture carries EXIF");
  fact("input", { bytes: fs.statSync(input).size, hasExif: true });

  await page.goto("/scrubber");
  await page.getByText("Drop images to scrub").waitFor();
  await shot("scrubber-loaded");

  // "Choose files" opens this hidden input.
  await page.locator('input[type="file"][accept="image/png,image/jpeg,image/webp"]').setInputFiles(input);
  await page.getByRole("heading", { name: /1 file scrubbed/ }).waitFor({ timeout: 60_000 });
  await shot("scrubbed-result");

  await page.getByRole("button", { name: "View audit for camera-shot.jpg" }).filter({ visible: true }).first().click();
  const audit = page.getByRole("dialog", { name: "Forensics audit" });
  await audit.waitFor();
  await shot("forensics-audit");
  await audit.getByRole("button", { name: "Close" }).first().click();
  await audit.waitFor({ state: "hidden" });

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    // clean_name is "clean_<original>"
    page.getByRole("button", { name: "Download clean_camera-shot.jpg" }).filter({ visible: true }).first().click(),
  ]);
  const out = path.join(dir, "downloads", download.suggestedFilename());
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await download.saveAs(out);
  const after = await sharp(out).metadata();
  fact("download", { file: download.suggestedFilename(), bytes: fs.statSync(out).size, format: after.format, hasExif: Boolean(after.exif) });
  assert.ok(!after.exif, "downloaded clean file has no EXIF");
  assert.equal(after.width, before.width, "pixels preserved (same width)");
}
