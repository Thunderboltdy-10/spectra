// Pablo's feedback folded into Phase 2, checked in a running, signed-in app:
// Home's cards have a right-click menu; the Library shelf chooses several
// cards with Ctrl and Shift and offers what to do with all of them; the
// island's agent list starts folded.
//
//   playwright-cli -s=spectra run-code --filename=scripts/local/feedback-fixes.js
//
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a run-code file is one function expression
async (page) => {
  const current = await page.evaluate(() => location.origin).catch(() => "");
  const origin = current.startsWith("http") ? current : "http://localhost:3000";
  const results = {};

  // Home: a right-click on a card opens its own menu.
  await page.goto(origin + "/home", { waitUntil: "domcontentloaded" });
  const card = page.locator(".today-works [data-work-card]").first();
  await card.waitFor({ state: "visible", timeout: 20_000 }).catch(() => undefined);
  if (await card.count()) {
    await card.waitFor({ state: "visible", timeout: 15_000 });
    await card.click({ button: "right" });
    const menu = page.getByRole("menu");
    await menu.waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined);
    results.homeMenu = (await menu.getByRole("menuitem").allInnerTexts().catch(() => [])).map((text) => text.trim());
    await page.keyboard.press("Escape");
  } else results.homeMenu = "no cards on Home";

  // Library shelf: Ctrl, then Shift, chooses cards; the bar counts them.
  await page.goto(origin + "/library", { waitUntil: "domcontentloaded" });
  const cards = page.locator('[data-spectra-section="contents"] [data-shelf-select]');
  await cards.first().waitFor({ state: "visible", timeout: 20_000 }).catch(() => undefined);
  const count = await cards.count();
  results.shelfCards = count;
  if (count >= 3) {
    await cards.nth(0).click({ modifiers: ["Control"] });
    await cards.nth(2).click({ modifiers: ["Shift"] });
    const bar = page.locator("[data-selection-bar]");
    await bar.waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined);
    results.shelfBar = await bar.getAttribute("aria-label").catch(() => null);
    results.shelfChosen = await page.locator('[data-shelf-select][data-picked]').count();
    await bar.getByRole("button", { name: "Select all" }).click().catch(() => undefined);
    results.afterSelectAll = await bar.getAttribute("aria-label").catch(() => null);
    await bar.getByRole("button", { name: "Clear selection" }).click().catch(() => undefined);
    results.cleared = (await page.locator("[data-selection-bar]").count()) === 0;
  }

  // The island: the agent list starts folded, Auto in view.
  await page.goto(origin + "/home", { waitUntil: "domcontentloaded" });
  const agentSwitch = page.locator("[data-agent-switch]").first();
  await agentSwitch.waitFor({ state: "attached", timeout: 20_000 }).catch(() => undefined);
  if (await agentSwitch.count()) {
    await agentSwitch.click({ timeout: 10_000 }).catch(() => undefined);
    const menu = page.getByRole("menu");
    await menu.waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined);
    results.agentRadios = await menu.getByRole("menuitemradio").count().catch(() => -1);
    results.agentFold = await menu.locator("[aria-expanded]").first().innerText().catch(() => null);
    await page.keyboard.press("Escape");
  } else results.agentRadios = "no island on Home";

  return results;
}
