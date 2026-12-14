// /shop-profiles: a save that the server rejects keeps everything the seller typed, and a
// good save survives a reload. React 19 resets a form after its action runs, so a plain
// <form action> would wipe unsaved edits on an error.
export default async function ({ page, shot, fact, assert }) {
  const voice = `Verify voice ${Date.now()}`;
  await page.goto("/shop-profiles");
  const name = page.locator("#shop_name");
  await name.waitFor({ timeout: 60_000 });
  const originalName = await name.inputValue();
  const save = page.locator("form", { has: name }).locator('button[type="submit"]').first();

  // 1. A blank name passes the browser's "required" check but the server refuses it.
  await name.fill("   ");
  await page.locator("#voice").fill(voice);
  await save.click();
  const alert = page.locator("form", { has: name }).getByRole("alert");
  await alert.first().waitFor({ timeout: 30_000 });
  await shot("rejected-save");
  assert.equal(await page.locator("#voice").inputValue(), voice, "a rejected save keeps the typed voice");
  fact("rejected save keeps edits", true);

  // 2. Fix the name and save: the edit is stored.
  await name.fill(originalName);
  await save.click();
  await alert.first().waitFor({ state: "detached", timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  assert.equal(await page.locator("#voice").inputValue(), voice, "the form still shows the saved voice");
  await page.reload();
  await page.locator("#voice").waitFor();
  assert.equal(await page.locator("#voice").inputValue(), voice, "the saved voice survives a reload");
  assert.equal(await name.inputValue(), originalName);
  fact("saved voice after reload", voice);
  await shot("saved");
}
