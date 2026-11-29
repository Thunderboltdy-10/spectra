// Ctrl+K, the find box (docs/workspace/01-map.md, "Ctrl+K: find, open and do")
// on a running, signed-in app: it opens anywhere, finds a page, a section by
// another word ("bin"), a setting (which lands on its row), a folder (Tab
// narrows to it), offers "New …", and sends anything else to the island.
//
//   playwright-cli -s=spectra run-code --filename=scripts/local/find-box.js
//
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a run-code file is one function expression
async (page) => {
  const current = await page.evaluate(() => location.origin).catch(() => "");
  const origin = current.startsWith("http") ? current : "http://localhost:3000";
  const report = {};
  const box = page.getByRole("dialog", { name: "Find anything" });
  const field = box.getByRole("combobox");
  const options = () => box.getByRole("option").evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label")));
  const open = async () => {
    await page.keyboard.press("Control+k");
    await field.waitFor({ timeout: 10_000 });
  };
  const ask = async (text, wait = 500) => {
    await field.fill(text);
    await page.waitForTimeout(wait);
    return options();
  };

  // Records the moment a setting row lights up, however briefly.
  await page.addInitScript(() => {
    window.__arrived = [];
    new MutationObserver((changes) => {
      for (const change of changes) if (change.target.hasAttribute("data-arrived")) window.__arrived.push(change.target.textContent.slice(0, 40));
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-arrived"] });
  });
  await page.goto(origin + "/library", { waitUntil: "domcontentloaded" });
  await page.locator(".surface-add").first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(1_200);

  // The empty box: recent things, things to do, the pages.
  await open();
  await page.waitForTimeout(600);
  report.empty = {
    groups: await box.locator(".find-group-title").allInnerTexts(),
    rows: (await options()).slice(0, 12),
  };
  await page.screenshot({ path: ".playwright-cli/find-empty.png" });

  // A page, Trash by another word, and a setting by the words people use.
  report.calendar = (await ask("calen")).slice(0, 3);
  report.bin = (await ask("bin")).slice(0, 3);
  report.darkMode = (await ask("dark mode")).slice(0, 3);
  await page.screenshot({ path: ".playwright-cli/find-setting.png" });
  await page.keyboard.press("Enter");
  report.boxGoneAtOnce = (await box.count()) === 0;
  await page.waitForURL(/\/settings\/appearance/, { timeout: 15_000, waitUntil: "commit" });
  await page.waitForFunction(() => window.__arrived.length > 0, null, { timeout: 10_000 }).catch(() => undefined);
  report.settingLanded = await page.evaluate(() => window.__arrived);
  report.settingUrl = page.url();
  await page.screenshot({ path: ".playwright-cli/find-setting-landed.png" });

  // "New …" is something to do.
  await open();
  report.newQuiz = (await ask("new quiz")).slice(0, 3);

  // A folder from the Library: Tab narrows the box to it.
  report.someRows = (await ask("a", 900)).slice(0, 10);
  const firstFolder = box.locator('[data-kind="thing"]').filter({ has: page.locator('[data-icon="folder"]') }).first();
  if (await firstFolder.count()) {
    const name = await firstFolder.locator(".find-label").innerText();
    await field.fill(name);
    await page.waitForTimeout(500);
    const row = box.locator('[data-kind="thing"]').filter({ hasText: name }).first();
    await row.hover();
    await page.keyboard.press("Tab");
    await page.waitForTimeout(400);
    report.narrowed = {
      name,
      chip: await box.locator(".find-scope").innerText().catch(() => null),
      placeholder: await field.getAttribute("placeholder"),
      rows: (await options()).slice(0, 6),
    };
    await page.screenshot({ path: ".playwright-cli/find-narrowed.png" });
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(400);
    report.leftScope = (await box.locator(".find-scope").count()) === 0;
  } else report.narrowed = "no folder in the index";

  // Anything else goes to the island, sent from this page.
  const text = "what do I have due this week";
  const rows = await ask(text);
  report.askLast = rows.at(-1);
  await page.screenshot({ path: ".playwright-cli/find-ask.png" });

  // Escape closes; nothing is sent here.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  report.closed = (await box.count()) === 0 || !(await box.isVisible());
  return report;
}
