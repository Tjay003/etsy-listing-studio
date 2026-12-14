// /sheets: Test connection tells the seller which Apps Script version is deployed, and the
// script window holds the v4 code and the update steps. Google's reply is the only mock:
// the app's own test endpoint is answered in the browser, so nothing leaves the machine.
export default async function ({ page, shot, fact, assert }) {
  let reply = { ok: true, success: true, message: "Connected", scriptVersion: undefined };
  await page.route("**/export/sheets/test", (route) => route.fulfill({ json: reply }));

  await page.goto("/sheets");
  await page.getByRole("heading", { name: "Sheets & Export" }).waitFor({ timeout: 60_000 });
  const url = page.getByPlaceholder("https://script.google.com/macros/s/.../exec").filter({ visible: true });
  if (await url.count()) await url.first().fill("https://script.google.com/macros/s/verify-harness/exec");
  const test = page.getByRole("button", { name: "Test connection" }).filter({ visible: true }).first();

  // 1. A v3 script reports no version: the page asks for an update and opens the script window.
  await test.click();
  const update = page.getByRole("button", { name: /Script v3 – update to save photos to Google Drive/ });
  await update.first().waitFor({ timeout: 30_000 });
  await shot("script-v3-update-notice");
  await update.first().click();
  await page.getByText("Updating from v3:", { exact: true }).waitFor();
  const modalText = await page.locator("body").innerText();
  for (const needed of ["authorizeDrive", "Manage deployments", "New version"]) {
    assert.ok(modalText.includes(needed), `script window mentions ${needed}`);
  }
  assert.ok(modalText.includes("function syncPhotosToDrive"), "script window shows the v4 code");
  fact("script window", "v4 code and update steps");
  await shot("script-window");

  // 2. After the update the script reports version 4.
  reply = { ...reply, scriptVersion: 4 };
  await page.reload();
  if (await url.count()) await url.first().fill("https://script.google.com/macros/s/verify-harness/exec");
  await test.click();
  await page.getByText("Script v4", { exact: true }).first().waitFor({ timeout: 30_000 });
  assert.equal(await update.count(), 0, "no update notice for v4");
  fact("v4 notice", true);
  await shot("script-v4");
}
