// Stills at the beats given: node shots.mjs out 1 5.5 …
import { openBrowser, renderStill, selectComposition } from "@remotion/renderer";
const [out, ...beats] = process.argv.slice(2);
const serveUrl = process.env.BUNDLE;
const opts = { serveUrl, browserExecutable: "/opt/pw-browsers/chromium", chromiumOptions: { gl: "swangle" } };
const puppeteerInstance = await openBrowser("chrome", { browserExecutable: opts.browserExecutable, chromiumOptions: opts.chromiumOptions });
const composition = await selectComposition({ ...opts, puppeteerInstance, id: "Opening" });
const queue = [...beats];
await Promise.all([0, 1, 2].map(async () => { for (let b; (b = queue.shift()); ) await renderStill({ ...opts, puppeteerInstance, composition, frame: Math.min(1511, Math.round(+b * 36)), output: `${out}/${String((+b).toFixed(2)).padStart(5, "0")}.jpeg`, imageFormat: "jpeg", scale: 0.5, onBrowserLog: (l) => l.type === "error" && console.log(l.text.slice(0, 300)) }); }));
await puppeteerInstance.close({ silent: true });
