// 09-admin.md, School admin: Set up your school on the Overview (a ring with
// only the steps that apply), School days and School calendars under
// ManageBac (the year as one ribbon, "This week is Week N"), and leaders for
// groups. Reads what each shows; changes nothing it doesn't put back.
//
//   playwright-cli -s=spectra run-code --filename=scripts/local/admin-school-setup.js
//
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a run-code file is one function expression
async (page) => {
  const current = await page.evaluate(() => location.origin).catch(() => "");
  const origin = current.startsWith("http") ? current : "http://localhost:3000";
  // Screenshots go where the caller says (run-code has no environment): set globalThis.spectraShots first.
  const shots = globalThis.spectraShots ?? "";
  const shot = async (name) => (shots ? page.screenshot({ path: `${shots}/${name}.png` }) : null);
  const out = {};

  await page.goto(origin + "/admin?tab=overview", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3_500);
  out.setup = await page
    .locator(".school-setup")
    .evaluate((card) => ({
      ring: card.querySelector(".finish-ring")?.getAttribute("aria-label"),
      steps: [...card.querySelectorAll(".finish-item")].map((item) => `${item.querySelector(".finish-item-title")?.firstChild?.textContent}${item.hasAttribute("data-done") ? " (done)" : ""}`),
    }))
    .catch(() => "not shown (finished, hidden, or not a school admin)");
  await shot("admin-overview");

  await page.goto(origin + "/admin?tab=integrations", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3_500);
  const days = page.locator(".days-card");
  out.days = await days
    .evaluate((card) => ({
      terms: card.querySelectorAll(".days-ribbon-term").length,
      daysOff: card.querySelectorAll(".days-ribbon-off").length,
      today: Boolean(card.querySelector(".days-ribbon-now")),
      cycle: card.querySelectorAll(".days-cycle-week i").length,
      thisWeek: card.querySelector(".days-setting [role=radio][aria-checked=true]")?.textContent ?? null,
      calendars: card.querySelectorAll(".days-cal-dot").length,
    }))
    .catch(() => null);
  if (out.days) {
    await days.scrollIntoViewIfNeeded();
    await shot("admin-school-days");
    // "This week is": choose the other week, see it lit, then put it back.
    const weeks = days.locator(".days-setting").first().locator("[role=radio]");
    const count = await weeks.count();
    if (count >= 2 && out.days.thisWeek) {
      const before = out.days.thisWeek;
      const other = before.endsWith("1") ? 1 : 0;
      await weeks.nth(other).click();
      await page.waitForTimeout(1_200);
      const lit = await days.locator(".days-cycle-week[data-now]").count();
      const after = await days.locator(".days-setting [role=radio][aria-checked=true]").first().textContent();
      await weeks.nth(other === 1 ? 0 : 1).click();
      await page.waitForTimeout(1_000);
      out.correctWeek = { before, after, lit, back: await days.locator(".days-setting [role=radio][aria-checked=true]").first().textContent() };
    }
  }

  await page.goto(origin + "/admin?tab=groups", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3_000);
  await page.getByRole("button", { name: "New group" }).click();
  await page.waitForTimeout(600);
  const star = page.locator(".group-leader-toggle").first();
  if (await star.isVisible().catch(() => false)) {
    await star.click();
    await page.waitForTimeout(400);
    out.leader = {
      pressed: await star.getAttribute("aria-pressed"),
      memberToo: await page.locator(".group-person").first().locator("input[type=checkbox]").isChecked(),
      counts: await page.locator(".group-counts").textContent(),
    };
    await shot("admin-group-leader");
  }
  await page.keyboard.press("Escape");
  return out;
}
