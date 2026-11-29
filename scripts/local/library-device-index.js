// The Library index on the device (docs/workspace/06-data.md, "Loading fast")
// on a running, signed-in app: opening the Library builds the index in
// IndexedDB, and on the next visit the rows are on screen before the live
// answer lands.
//
//   playwright-cli -s=spectra run-code --filename=scripts/local/library-device-index.js
//
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a run-code file is one function expression
async (page) => {
  const current = await page.evaluate(() => location.origin).catch(() => "");
  const origin = current.startsWith("http") ? current : "http://localhost:3000";
  const report = {};
  const readIndex = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const open = indexedDB.open("spectra-library-index-v1");
          open.onerror = () => resolve(null);
          open.onsuccess = () => {
            const db = open.result;
            if (!db.objectStoreNames.contains("rows")) return resolve({ rows: 0 });
            const tx = db.transaction(["rows", "meta"], "readonly");
            const count = tx.objectStore("rows").count();
            const meta = tx.objectStore("meta").get("meta");
            tx.oncomplete = () => {
              resolve({ rows: count.result, cursor: meta.result?.cursor ?? null });
              db.close();
            };
          };
        }),
    );

  await page.goto(origin + "/library", { waitUntil: "domcontentloaded" });
  await page.locator(".surface-add").first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(2_500);
  report.afterFirstVisit = await readIndex();

  // Second visit: count rows the moment the list draws, and whether the live answer had landed.
  const changes = [];
  page.on("request", (request) => {
    if (request.url().includes("libraryIndex")) changes.push(request.url());
  });
  const started = Date.now();
  await page.goto(origin + "/library", { waitUntil: "domcontentloaded" });
  const firstRow = page.locator("[data-spectra-object]").first();
  await firstRow.waitFor({ timeout: 20_000 });
  report.firstRowMs = Date.now() - started;
  report.rowsAtFirstDraw = await page.locator("[data-spectra-object]").count();
  await page.waitForTimeout(2_000);
  report.rowsSettled = await page.locator("[data-spectra-object]").count();
  report.afterSecondVisit = await readIndex();
  await page.screenshot({ path: ".playwright-cli/library-device-index.png" });
  return JSON.stringify(report, null, 2);
}
