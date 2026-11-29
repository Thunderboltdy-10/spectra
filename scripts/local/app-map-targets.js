// The rendered half of check:app-map (docs/workspace/07-ai.md): on each rail
// page of a running, signed-in app, the App Map's placed control or its
// section is on screen, so Spectra's performer has somewhere to work.
//
//   playwright-cli -s=spectra run-code --filename=scripts/local/app-map-targets.js
//
// Each entry is a page and the selectors one of which must be visible.
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a run-code file is one function expression
async (page) => {
  // The sandbox has no URL global: take the origin from the page itself.
  const current = await page.evaluate(() => location.origin).catch(() => "");
  const origin = current.startsWith("http") ? current : "http://localhost:3000";
  const checks = [
    { route: "/home", any: ['[data-spectra-target="conversation.find_thread"]', '[data-spectra-section="conversation"]'] },
    { route: "/library", any: ['[data-spectra-target="library.import"]', '[data-spectra-section="contents"]'] },
    { route: "/calendar", any: ['[data-spectra-target="calendar.add_event"]', '[data-spectra-section="grid"]'] },
    { route: "/school", any: ['[data-spectra-target="managebac.sync_now"]', '[data-spectra-section="overview"]'] },
    { route: "/agents", any: ['[data-spectra-target="work.create"]', '[data-spectra-section="list"]'] },
    { route: "/devices", any: ['[data-spectra-target="devices.pair"]', '[data-spectra-section="overview"]'] },
    { route: "/profile", any: ['[data-spectra-target="memory.remember"]', '[data-spectra-section="general"]'] },
    { route: "/settings?section=writing", any: ['[data-spectra-target="/settings/writing/smartCompletion"]', '[data-spectra-section="writing"]'] },
  ];
  const results = [];
  // This check only looks: leave prompts (an artifact still syncing) are not
  // its business, so pages it opens do not register them.
  await page.addInitScript(() => {
    const add = window.addEventListener.bind(window);
    window.addEventListener = (type, ...rest) => (type === "beforeunload" ? undefined : add(type, ...rest));
  });
  for (const check of checks) {
    // A leave prompt aborts the first navigation; the second goes through.
    await page.goto(origin + check.route, { waitUntil: "domcontentloaded" }).catch(() =>
      page.goto(origin + check.route, { waitUntil: "domcontentloaded" }),
    );
    let found = null;
    const deadline = Date.now() + 15_000;
    while (!found && Date.now() < deadline) {
      for (const selector of check.any) {
        if (await page.locator(`${selector} >> visible=true`).first().isVisible().catch(() => false)) {
          found = selector;
          break;
        }
      }
      if (!found) await page.waitForTimeout(250);
    }
    results.push(`${found ? "ok  " : "MISS"} ${check.route} ${found ?? check.any.join(" | ")}`);
  }
  return results.join("\n");
}
