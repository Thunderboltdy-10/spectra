// 09-admin.md, "Usage": Superadmin › Usage starts at everyone; Split by school
// shows each school, pressing one opens it, Split by person there, pressing
// one opens that person, and Back walks out again with the range kept. Then
// Limits: an override applies at once and End now takes it away.
//
//   playwright-cli -s=spectra run-code --filename=scripts/local/admin-usage-drill.js
//
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a run-code file is one function expression
async (page) => {
  const current = await page.evaluate(() => location.origin).catch(() => "");
  const origin = current.startsWith("http") ? current : "http://localhost:3000";
  const out = { trail: [] };
  const trail = () => page.locator(".scoped-usage-trail ol li").allTextContents();
  const split = async () => {
    const box = page.locator(".scoped-usage-split input");
    if ((await box.count()) && !(await box.isChecked())) await box.check();
    await page.waitForTimeout(1_500);
  };
  const pickFirst = async () => {
    const pick = page.locator(".scoped-usage .admin-chart-pick").first();
    if (!(await pick.isVisible().catch(() => false))) return false;
    await pick.click();
    await page.waitForTimeout(1_500);
    return true;
  };

  await page.goto(origin + "/superadmin?tab=usage", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(4_000);
  // A range other than the default, to see it kept through the drill.
  await page.locator(".scoped-usage-tools [role=radio]").nth(1).click();
  const range = await page.locator(".scoped-usage-tools [role=radio][aria-checked=true]").textContent();
  out.trail.push(await trail());
  await split();
  out.school = await pickFirst();
  out.trail.push(await trail());
  if (out.school) {
    await split();
    out.person = await pickFirst();
    out.trail.push(await trail());
  }
  out.rangeKept = (await page.locator(".scoped-usage-tools [role=radio][aria-checked=true]").textContent()) === range;
  while (await page.locator(".scoped-usage-back").isVisible().catch(() => false)) {
    await page.locator(".scoped-usage-back").click();
    await page.waitForTimeout(800);
    out.trail.push(await trail());
  }
  out.splitKeptAtTop = await page.locator(".scoped-usage-split input").isChecked().catch(() => null);

  // Limits: give everyone a little more until changed, see it running, end it.
  await page.goto(origin + "/superadmin?tab=limits", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3_000);
  await page.getByRole("button", { name: "Give more" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 5_000 });
  await dialog.getByRole("radio", { name: "Everyone" }).click();
  await dialog.locator(".limit-bumps button").first().click();
  await dialog.getByRole("radio", { name: "Until changed" }).click().catch(() => null);
  out.preview = await dialog.locator(".limit-preview").textContent().catch(() => null);
  await dialog.getByRole("button", { name: "Set limit" }).click();
  await page.waitForTimeout(1_500);
  const running = page.locator(".limit-line").first();
  out.running = await running.textContent().catch(() => null);
  out.defaultsCard = await page.locator(".limit-defaults").first().textContent().catch(() => null);
  const end = page.getByRole("button", { name: "End now" }).first();
  if (await end.isVisible().catch(() => false)) {
    await end.click();
    await page.waitForTimeout(1_500);
    out.endedLeft = await page.getByRole("button", { name: "End now" }).count();
  }
  return out;
}
