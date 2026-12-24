// 09-admin.md, School admin: Set up your school on the Overview (a ring with
// only the steps that apply), Lesson times and School calendars under
// ManageBac, and leaders for groups. Reads what each shows; changes nothing it doesn't put back.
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
  const times = page.locator(".days-card").first();
  out.lessonTimes = await times
    .evaluate((card) =>
      [...card.querySelectorAll(".days-row")].map((row) => [row.querySelector(".days-row-name").textContent, ...[...row.querySelectorAll("input")].map((input) => input.value)].join(" ")),
    )
    .catch(() => null);
  out.calendars = await page.locator(".days-cal-dot").count();
  if (out.lessonTimes) {
    await times.scrollIntoViewIfNeeded();
    await shot("admin-lesson-times");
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
