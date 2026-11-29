// The Library's Connected section and a source's view (docs/workspace/01-map.md),
// on a running, signed-in app: Connected lists each computer and account, opening
// one shows its view, and a folder's menu is the App Map's.
//
//   playwright-cli -s=spectra run-code --filename=scripts/local/library-connected.js
//
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a run-code file is one function expression
async (page) => {
  const current = await page.evaluate(() => location.origin).catch(() => "");
  const origin = current.startsWith("http") ? current : "http://localhost:3000";
  const report = {};
  await page.goto(origin + "/library", { waitUntil: "domcontentloaded" });
  const connected = page.locator('[data-spectra-section="connected"] >> visible=true').first();
  await connected.waitFor({ timeout: 20_000 });
  const rows = connected.locator("li button");
  report.sources = await rows.allInnerTexts();
  report.states = await rows.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("data-sync-state")));
  if (report.sources.length) {
    await rows.first().click();
    const source = page.locator('[data-spectra-section="source"]');
    await source.waitFor({ timeout: 15_000 });
    await page.locator(".source-view-head h2").waitFor({ timeout: 15_000 });
    report.sourceTitle = await page.locator(".source-view-head h2").innerText();
    report.blocks = await source.locator("section[aria-label]").evaluateAll((sections) => sections.map((section) => section.getAttribute("aria-label")));
    report.crumbTail = await page.locator('nav[aria-label="Location"]').innerText();
    await page.screenshot({ path: ".playwright-cli/library-source.png" });
  } else {
    report.empty = await connected.innerText();
  }
  return JSON.stringify(report, null, 2);
}
