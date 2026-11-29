// The Add sheet (docs/workspace/01-map.md, "New and Add") on a running,
// signed-in app: Add opens it on this device, every connected source is listed,
// ticking files fills the footer, and choosing a computer offers Copy and Sync.
// Nothing is added: the sheet closes with Escape.
//
//   playwright-cli -s=spectra run-code --filename=scripts/local/library-add-sheet.js
//
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a run-code file is one function expression
async (page) => {
  const current = await page.evaluate(() => location.origin).catch(() => "");
  const origin = current.startsWith("http") ? current : "http://localhost:3000";
  const report = {};
  await page.goto(origin + "/library", { waitUntil: "domcontentloaded" });
  const add = page.locator(".surface-add").first();
  await add.waitFor({ timeout: 20_000 });
  await add.click();
  const sheet = page.locator(".add-sheet");
  await sheet.waitFor({ timeout: 10_000 });
  report.sources = await sheet.locator(".add-sheet-source").allInnerTexts();
  report.emptyFooter = await sheet.locator(".add-sheet-what").innerText();
  report.deviceButtons = await sheet.locator(".add-sheet-actions button").allInnerTexts();

  // Two small files from this device, ticked by default (any two files on disk do).
  await sheet.locator('input[type="file"][multiple]').first().setInputFiles(["package.json", "README.md"]);
  report.tickedFooter = await sheet.locator(".add-sheet-what").innerText();
  await sheet.locator(".add-sheet-row").first().click();
  report.afterUntick = await sheet.locator(".add-sheet-what").innerText();
  report.place = await sheet.locator(".add-sheet-place").innerText();
  await page.screenshot({ path: ".playwright-cli/add-sheet-device.png" });

  const computer = sheet.locator(".add-sheet-source").nth(1);
  if (await computer.count()) {
    await computer.click();
    await page.waitForTimeout(800);
    report.computerButtons = await sheet.locator(".add-sheet-actions button").allInnerTexts();
    report.computerPane = (await sheet.locator(".add-sheet-browser").innerText()).slice(0, 300);
    await sheet.locator(".add-sheet-actions [data-mode='sync'] button").hover().catch(() => undefined);
    await page.screenshot({ path: ".playwright-cli/add-sheet-computer.png" });
  }
  await page.keyboard.press("Escape");
  report.closed = !(await sheet.isVisible().catch(() => false));
  return JSON.stringify(report, null, 2);
}
