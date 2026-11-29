// 01-map.md, "Done when": Back from another rail page returns to the same
// scroll position, on every rail page, in a running, signed-in app.
//
//   playwright-cli -s=spectra run-code --filename=scripts/local/moving-around.js
//
// For each page: scroll its longest pane, open another rail page, go Back,
// and check the pane is where it was. A page too short to scroll is reported
// as such, not as a pass.
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a run-code file is one function expression
async (page) => {
  const current = await page.evaluate(() => location.origin).catch(() => "");
  const origin = current.startsWith("http") ? current : "http://localhost:3000";
  const pages = ["/home", "/library", "/calendar", "/school", "/agents", "/devices", "/profile", "/settings/appearance"];
  const away = "/settings/writing";
  await page.addInitScript(() => {
    const add = window.addEventListener.bind(window);
    window.addEventListener = (type, ...rest) => (type === "beforeunload" ? undefined : add(type, ...rest));
  });
  const results = [];
  for (const route of pages) {
    await page.goto(origin + route, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2_500);
    const scrolled = await page.evaluate(() => {
      const surface = document.querySelector("[data-spectra-app-surface]");
      if (!surface) return null;
      const panes = [surface, ...surface.querySelectorAll("*")].filter(
        (element) =>
          element instanceof HTMLElement &&
          element.scrollHeight - element.clientHeight > 200 &&
          /(auto|scroll)/.test(getComputedStyle(element).overflowY) &&
          !element.closest("[data-scroll-memory='off']"),
      );
      const pane = panes.sort((a, b) => b.scrollHeight - b.clientHeight - (a.scrollHeight - a.clientHeight))[0];
      if (!pane) return null;
      pane.setAttribute("data-moving-around-check", "");
      pane.scrollTop = Math.min(180, pane.scrollHeight - pane.clientHeight);
      pane.dispatchEvent(new Event("scroll"));
      return pane.scrollTop;
    });
    if (!scrolled) {
      results.push(`short ${route} nothing to scroll`);
      continue;
    }
    await page.waitForTimeout(700);
    // Away by the rail, the way a person goes, then Back.
    await page.evaluate((href) => {
      const link = document.querySelector(`a[href="${href}"]`);
      if (link instanceof HTMLElement) link.click();
      else window.history.pushState(null, "", href);
    }, away);
    await page.waitForURL((url) => url.pathname === away, { timeout: 10_000 }).catch(() => page.goto(origin + away));
    await page.waitForTimeout(1_200);
    await page.goBack({ waitUntil: "domcontentloaded" });
    let back = 0;
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      back = await page.evaluate(() => {
        const surface = document.querySelector("[data-spectra-app-surface]");
        if (!surface) return 0;
        const panes = [surface, ...surface.querySelectorAll("*")].filter(
          (element) => element instanceof HTMLElement && element.scrollTop > 0,
        );
        return panes.length ? Math.max(...panes.map((element) => element.scrollTop)) : 0;
      });
      if (Math.abs(back - scrolled) <= 4) break;
      await page.waitForTimeout(200);
    }
    results.push(`${Math.abs(back - scrolled) <= 4 ? "ok  " : "MISS"} ${route} scrolled ${scrolled}, back at ${back}`);
  }
  return results.join("\n");
}
