// The PDF and picture viewer (docs/workspace/01-map.md, "PDFs and images") on
// a running, signed-in app: a PDF in the Library opens in Spectra's viewer
// (pages, thumbnails, zoom, find), and a picture opens with zoom and turn.
// The two fixture files are added from this device the first time.
//
//   playwright-cli -s=spectra run-code --filename=scripts/local/library-file-viewer.js
//
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a run-code file is one function expression
async (page) => {
  const current = await page.evaluate(() => location.origin).catch(() => "");
  const origin = current.startsWith("http") ? current : "http://localhost:3000";
  const report = {};
  const PDF = "Cell biology notes.pdf";
  const PICTURE = "Leaf cells.png";

  await page.goto(origin + "/library", { waitUntil: "domcontentloaded" });
  await page.locator(".surface-add").first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(1_500);
  // Added files are listed by name without the extension.
  const row = (file) => page.locator("[data-spectra-object]", { hasText: file.replace(/\.\w+$/, "") }).first();
  if (!(await row(PDF).count()) || !(await row(PICTURE).count())) {
    await page.locator(".surface-add").first().click();
    const sheet = page.locator(".add-sheet");
    await sheet.waitFor({ timeout: 10_000 });
    await sheet.locator('input[type="file"][multiple]').first().setInputFiles([`scripts/local/fixtures/${PDF}`, `scripts/local/fixtures/${PICTURE}`]);
    await sheet.locator(".add-sheet-actions button").last().click();
    await row(PDF).waitFor({ timeout: 30_000 });
    await row(PICTURE).waitFor({ timeout: 30_000 });
    report.added = true;
  }

  // The PDF: pages draw, thumbnails show, zoom and find answer.
  await row(PDF).click();
  const dock = page.getByRole("toolbar", { name: "PDF controls" });
  await dock.waitFor({ timeout: 30_000 });
  await page.locator(".pdf-page[data-drawn]").first().waitFor({ timeout: 20_000 });
  report.pdf = {
    url: page.url(),
    pages: await page.locator(".pdf-page").count(),
    thumbs: await page.locator(".pdf-thumb").count(),
    dock: (await dock.innerText()).replace(/\s+/g, " "),
  };
  await page.screenshot({ path: ".playwright-cli/viewer-pdf.png" });
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(400);
  report.pdf.zoomed = await page.locator(".viewer-dock-zoom").innerText();
  await page.keyboard.press("Control+f");
  await page.getByRole("textbox", { name: "Find in this PDF" }).fill("cell");
  await page.waitForTimeout(800);
  report.pdf.found = await page.locator(".pdf-find-count").innerText();
  report.pdf.marks = await page.locator("mark.pdf-hit").count();
  report.pdf.foundThumbs = await page.locator(".pdf-thumb[data-found]").count();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  report.pdf.next = await page.locator(".pdf-find-count").innerText();
  await page.screenshot({ path: ".playwright-cli/viewer-pdf-find.png" });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  report.pdf.findClosed = !(await page.locator(".pdf-find").count());
  await page.locator(".pdf-page").first().click({ position: { x: 20, y: 20 } });
  await page.keyboard.press("+");
  await page.waitForTimeout(200);
  report.pdf.keyZoom = await page.locator(".viewer-dock-zoom").innerText();
  await page.keyboard.press("0");
  await page.waitForTimeout(300);
  report.pdf.fitted = await page.locator(".viewer-dock-zoom").innerText();
  // Words can be selected over the drawing.
  report.pdf.words = (await page.locator(".pdf-page").first().locator(".pdf-text").innerText()).slice(0, 40);

  // The picture: fitted, then zoomed at the pointer, then turned.
  await page.goto(origin + "/library", { waitUntil: "domcontentloaded" });
  await row(PICTURE).waitFor({ timeout: 20_000 });
  await row(PICTURE).click();
  const pictureDock = page.getByRole("toolbar", { name: "Picture controls" });
  await pictureDock.waitFor({ timeout: 30_000 });
  const stage = page.locator(".image-stage");
  const box = await stage.boundingBox();
  report.picture = { fitted: await page.locator(".viewer-dock-zoom").innerText() };
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4);
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(300);
  report.picture.wheel = await page.locator(".viewer-dock-zoom").innerText();
  report.picture.map = await page.locator(".image-map[data-shown]").count();
  await page.screenshot({ path: ".playwright-cli/viewer-picture-zoomed.png" });
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press("r");
  await page.waitForTimeout(500);
  report.picture.turned = await page.locator(".image-picture").evaluate((image) => image.style.transform);
  await page.keyboard.press("0");
  await page.waitForTimeout(500);
  await page.screenshot({ path: ".playwright-cli/viewer-picture.png" });
  return JSON.stringify(report, null, 2);
}
