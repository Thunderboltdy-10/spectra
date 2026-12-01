// 08-first-run.md, "Done when": every rail page has a ? beside its title that
// opens its help (what the page is for, its sections with Show me, its
// questions, its keys), ? opens it from the keyboard, Escape closes it, and a
// Show me on Home moves Spectra's cursor to the control and presses it.
//
//   playwright-cli -s=spectra run-code --filename=scripts/local/first-run-help.js
//
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a run-code file is one function expression
async (page) => {
  const current = await page.evaluate(() => location.origin).catch(() => "");
  const origin = current.startsWith("http") ? current : "http://localhost:3000";
  const pages = ["/home", "/library", "/calendar", "/tasks", "/mail", "/school", "/agents", "/connections", "/profile", "/settings/appearance"];
  const results = [];
  for (const route of pages) {
    await page.goto(origin + route, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2_500);
    const button = page.locator(".guide-help-button").first();
    if (!(await button.isVisible().catch(() => false))) {
      results.push({ route, ok: false, why: "no ? beside the title" });
      continue;
    }
    await button.click();
    const panel = page.locator(".guide-panel");
    await panel.waitFor({ state: "visible", timeout: 3_000 }).catch(() => null);
    const seen = await panel
      .evaluate((element) => ({
        heading: element.querySelector("h2")?.textContent?.trim() ?? "",
        sections: element.querySelectorAll(".guide-sections li").length,
        questions: element.querySelectorAll(".guide-faq details").length,
        showMe: element.querySelectorAll(".guide-chip").length,
      }))
      .catch(() => null);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const closed = !(await panel.isVisible().catch(() => false));
    // The ? key opens it too, when no field has the keyboard.
    await page.locator("body").click({ position: { x: 5, y: 5 } }).catch(() => null);
    await page.keyboard.press("Shift+Slash");
    await page.waitForTimeout(400);
    const byKey = await panel.isVisible().catch(() => false);
    await page.keyboard.press("Escape");
    results.push({ route, ok: Boolean(seen?.heading) && closed && byKey, ...seen, closed, byKey });
  }

  // Show me on Home: the composer takes the keyboard.
  await page.goto(origin + "/home", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2_500);
  await page.locator(".guide-help-button").first().click();
  const send = page.locator(".guide-panel .guide-chip", { hasText: /ask|send/i }).first();
  let showMe = "no Show me for the island";
  if (await send.isVisible().catch(() => false)) {
    await send.click();
    await page.waitForTimeout(1_400);
    showMe = await page.evaluate(() => (document.activeElement?.closest("[data-island-composer]") ? "composer focused" : `focus on ${document.activeElement?.tagName}`));
  }
  return { results, showMe, failed: results.filter((row) => !row.ok).map((row) => row.route) };
}
