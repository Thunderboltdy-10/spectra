import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { WIDGET_MESSAGE, buildWidgetDocument } from "../widget-document";
import { WIDGET_STOPPED_NOTE, WIDGET_WATCHDOG, guardWidgetScript, guardWidgetScripts, heartbeatCheck, widgetWatchdogScript } from "../widget-watchdog";

const tick = WIDGET_WATCHDOG.tick;

/** A frame-like global: timers fire only on turn(), and the clock moves 1 ms a read. */
function frame() {
  let clock = 0;
  let timerId = 0;
  const posted: unknown[] = [];
  const replaced: Array<{ textContent: string; attributes: Record<string, string> }> = [];
  const cleared: number[] = [];
  const pending = new Map<number, () => void>();
  const sandbox: Record<string, unknown> = {
    setTimeout: (callback: () => void) => {
      pending.set(++timerId, callback);
      return timerId;
    },
    setInterval: () => ++timerId,
    clearTimeout: (id: number) => cleared.push(id),
    clearInterval: (id: number) => cleared.push(id),
    performance: { now: () => (clock += 1) },
    parent: { postMessage: (message: unknown) => posted.push(message) },
    document: {
      createElement: () => {
        const attributes: Record<string, string> = {};
        return { attributes, style: {}, textContent: "", setAttribute: (name: string, value: string) => (attributes[name] = value) };
      },
      body: { replaceChildren: (node: { textContent: string; attributes: Record<string, string> }) => replaced.push(node) },
    },
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(widgetWatchdogScript(WIDGET_MESSAGE), context);
  /** The page gets a turn: the timers due now run. */
  const turn = () => {
    const due = [...pending.values()];
    pending.clear();
    due.forEach((callback) => callback());
  };
  return { context, posted, replaced, cleared, turn, run: (code: string) => vm.runInContext(guardWidgetScript(code), context) };
}

describe("widget watchdog: guarding loops", () => {
  it("checks the watchdog in while, do-while and three-part for loops", () => {
    expect(guardWidgetScript("while (x < 3) x++;")).toBe(`while (${tick}()&&(x < 3)) x++;`);
    expect(guardWidgetScript("do { x++ } while (x)")).toBe(`do { x++ } while (${tick}()&&(x))`);
    expect(guardWidgetScript("for (let i = 0; i < n; i++) {}")).toBe(`for (let i = 0;${tick}()&&( i < n); i++) {}`);
    expect(guardWidgetScript("for (;;) {}")).toBe(`for (;${tick}();) {}`);
  });

  it("leaves for-of, for-in, properties, strings, comments, templates and regexes as written", () => {
    for (const code of [
      "for (const item of items) total += item;",
      "for (const key in record) keys.push(key);",
      "api.while(1); config.for = 2;",
      "const s = 'while (true) {}'; const d = \"for (;;)\";",
      "// while (true) {}\n/* for (;;) {} */ const a = 1;",
      "const t = `while (true) ${ 'for (;;)' }`;",
      "const r = /while (true)/g.test(x) ? a / b : c;",
    ])
      expect(guardWidgetScript(code)).toBe(code);
  });

  it("guards only JavaScript blocks of a widget", () => {
    const html = '<p>x</p><script>while (go) step()</script><script type="application/json">{"while (a)":1}</script><script type="module">for (;;) {}</script>';
    const guarded = guardWidgetScripts(html);
    expect(guarded).toContain(`while (${tick}()&&(go)) step()`);
    expect(guarded).toContain('{"while (a)":1}');
    expect(guarded).toContain(`for (;${tick}();) {}`);
  });

  it("keeps what finite loops compute", () => {
    const { run } = frame();
    expect(run("var total = 0; for (var i = 1; i <= 100; i++) { total += i } var j = 0; while (j < 10) j++; do { j-- } while (j > 5); [total, j]")).toEqual([5050, 5]);
  });
});

describe("widget watchdog: stopping a busy loop", () => {
  it("stops a loop that never yields, shows a plain note and tells the app", () => {
    const { run, posted, replaced, cleared } = frame();
    run("setTimeout(function () {}, 10); setInterval(function () {}, 10)");
    expect(() => run("var n = 0; while (true) { n++ }")).toThrow(/stopped this visual's scripts/);
    expect(posted).toContainEqual({ type: WIDGET_MESSAGE.stopped });
    expect(replaced).toHaveLength(1);
    expect(replaced[0]!.textContent).toBe(WIDGET_STOPPED_NOTE);
    expect(replaced[0]!.attributes.role).toBe("status");
    expect(cleared.length).toBeGreaterThanOrEqual(2);
    // It stays stopped: any later loop ends at once, and the check cannot be replaced.
    expect(() => run("for (;;) {}")).toThrow(/stopped/);
    expect(() => run(`${tick} = function () { return true }; for (;;) {}`)).toThrow();
  });

  it("lets a long but yielding script run", () => {
    const { run, turn, posted } = frame();
    // Each stretch runs about 1.2 s; the page gets a turn between them.
    for (let stretch = 0; stretch < 5; stretch += 1) {
      run("for (var i = 0; i < 20000; i++) {}");
      turn();
    }
    expect(posted).toEqual([]);
  });
});

describe("widget document", () => {
  it("runs the watchdog before the widget's own scripts, which are guarded", () => {
    const doc = buildWidgetDocument({ title: "Loop", html: "<script>while (true) {}</script>", theme: "light" });
    expect(doc.indexOf(`"${tick}"`)).toBeGreaterThan(0);
    expect(doc.indexOf(`"${tick}"`)).toBeLessThan(doc.indexOf(`while (${tick}()&&(true))`));
  });
});

describe("the app's side of the heartbeat", () => {
  const beat = WIDGET_WATCHDOG.heartbeatMs;
  const run = (seconds: number, at: (second: number) => { heard: number | null; hidden?: boolean }) => {
    const silent = heartbeatCheck();
    return Array.from({ length: seconds }, (_, second) => silent({ now: second * beat, hidden: false, ...at(second) }));
  };

  it("removes a frame that answered and then stopped, a few seconds later", () => {
    const seen = run(12, (second) => ({ heard: Math.min(second, 2) * beat }));
    expect(seen.indexOf(true)).toBe(2 + WIDGET_WATCHDOG.silenceMs / beat + 1);
  });

  it("leaves a frame that keeps answering, or has not started, alone", () => {
    expect(run(30, (second) => ({ heard: second * beat }))).not.toContain(true);
    expect(run(30, () => ({ heard: null }))).not.toContain(true);
  });

  it("does not take a hidden page's slowed timers for silence", () => {
    expect(run(30, () => ({ heard: 0, hidden: true }))).not.toContain(true);
    // Shown again: the frame gets its full time to answer.
    const seen = run(30, (second) => ({ heard: 0, hidden: second < 20 }));
    expect(seen.indexOf(true)).toBeGreaterThan(20 + WIDGET_WATCHDOG.silenceMs / beat - 2);
  });

  it("starts the wait again when the app's own checks were held up", () => {
    const silent = heartbeatCheck();
    silent({ now: 0, heard: 0, hidden: false });
    expect(silent({ now: 60_000, heard: 0, hidden: false })).toBe(false);
    expect(silent({ now: 61_000, heard: 60_500, hidden: false })).toBe(false);
  });
});
