// node stills.mjs out.jpg t1 t2 … : those seconds of the film on one sheet
import { selectComposition, renderStill, openBrowser } from "@remotion/renderer";
import { execFileSync } from "node:child_process"; import fs from "node:fs";
const [out, ...ts] = process.argv.slice(2); const dir = out + ".d"; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
const browserExecutable = "/opt/pw-browsers/chromium";
const b = await openBrowser("chrome", { browserExecutable }); const serveUrl = process.env.BUNDLE;
const composition = await selectComposition({ serveUrl, id: "Launch", browserExecutable, puppeteerInstance: b });
const q = ts.map((t, i) => [t, i]); const errs = new Set();
await Promise.all([0, 1, 2].map(async () => { for (let j; (j = q.shift());) await renderStill({ composition, serveUrl, frame: Math.round(+j[0] * 60), output: `${dir}/${String(j[1]).padStart(3, "0")}.jpeg`, imageFormat: "jpeg", scale: +(process.env.SCALE || 0.34), puppeteerInstance: b, browserExecutable, onBrowserLog: (l) => l.type === "error" && errs.add(l.text.slice(0, 200)) }); }));
await b.close({ silent: true }); if (errs.size) console.log([...errs]);
execFileSync("ffmpeg", ["-v", "error", "-y", "-i", `${dir}/%03d.jpeg`, "-vf", `tile=${process.env.COLS || 4}x${Math.ceil(ts.length / (process.env.COLS || 4))}:padding=4`, "-frames:v", "1", out]); process.exit(0);
