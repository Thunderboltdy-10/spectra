import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

/*
 * Packs Spectra's own editor into the one view ChatGPT and Claude show:
 *
 *   node scripts/local/build-assistant-view.mjs
 *
 * The same source as the app, with Next.js, Clerk and Convex replaced by the
 * small stand-ins in assistants/view/shims. The narrow gateway serves it.
 */

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const view = resolve(root, "src/features/spectra/assistants/view");
const out = resolve(root, ".spectra-local/assistant-view");
const assets = resolve(out, "assets");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 10);

// Earlier builds stay: a chat that was opened with one still asks for its files.
await mkdir(assets, { recursive: true });

const shim = (name) => resolve(view, "shims", name);
const result = await build({
  entryPoints: [resolve(view, "main.tsx")],
  outdir: assets,
  bundle: true,
  splitting: true,
  format: "esm",
  target: "es2022",
  minify: true,
  jsx: "automatic",
  metafile: true,
  entryNames: "view-[hash]",
  chunkNames: "part-[hash]",
  assetNames: "file-[hash]",
  tsconfig: resolve(root, "tsconfig.json"),
  define: { "process.env.NODE_ENV": '"production"', "process.env": "{}", global: "globalThis" },
  alias: {
    "convex/react": shim("convex-react.tsx"),
    "convex/react-clerk": shim("convex-react.tsx"),
    "@clerk/nextjs": shim("clerk.tsx"),
    "next/navigation": shim("next.tsx"),
    "next/link": shim("next-link.ts"),
    "next/image": shim("next-image.ts"),
    "next/dynamic": shim("next-dynamic.ts"),
    "next/font/google": shim("next-font.ts"),
    yjs: resolve(root, "node_modules/yjs"),
  },
  loader: { ".woff2": "file", ".woff": "empty", ".ttf": "empty", ".svg": "file", ".png": "file" },
  logLevel: "warning",
});
const script = basename(Object.entries(result.metafile.outputs).find(([, output]) => output.entryPoint?.endsWith("view/main.tsx"))[0]);

/** The app's typefaces, Latin only, as next/font gives them to the app. */
async function fonts() {
  const address =
    "https://fonts.googleapis.com/css2?family=Figtree:wght@300..900&family=IBM+Plex+Mono:wght@400;500;600&family=Newsreader:ital,opsz,wght@0,6..72,200..800;1,6..72,200..800&display=swap";
  const response = await fetch(address, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36" } });
  if (!response.ok) throw new Error(`The typefaces couldn't be read (${response.status}).`);
  const faces = (await response.text()).match(/@font-face \{[^}]+\}/g).filter((face) => face.includes("U+0000-00FF"));
  const rules = [];
  for (const face of faces) {
    const from = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/.exec(face)[1];
    const bytes = Buffer.from(await (await fetch(from)).arrayBuffer());
    const name = `font-${hash(bytes)}.woff2`;
    await writeFile(resolve(assets, name), bytes);
    rules.push(face.replace(from, `./${name}`));
  }
  return `${rules.join("\n")}\n:root{--font-figtree:Figtree;--font-newsreader:Newsreader;--font-plex-mono:"IBM Plex Mono"}\n`;
}

const globals = resolve(root, "src/app/globals.css");
const compiled = await postcss([tailwind({ base: root })]).process(await readFile(globals, "utf8"), { from: globals });
const own = await readFile(resolve(view, "view.css"), "utf8");
const css = await build({
  stdin: { contents: `${await fonts()}${compiled.css}\n${own}`, loader: "css", resolveDir: resolve(root, "node_modules/katex/dist") },
  bundle: true,
  minify: true,
  write: false,
  outdir: assets,
  assetNames: "file-[hash]",
  external: ["./font-*", "/*"],
  loader: { ".woff2": "file", ".woff": "empty", ".ttf": "empty" },
  logLevel: "error",
});
let style = "";
for (const file of css.outputFiles) {
  const name = file.path.endsWith(".css") ? (style = `view-${hash(file.contents)}.css`) : basename(file.path);
  await writeFile(resolve(assets, name), file.contents);
}
// The editor's own imported styles, when a part brings some along.
const brought = Object.keys(result.metafile.outputs).filter((name) => name.endsWith(".css"));
if (brought.length) console.warn("Styles imported by components, not in the page's sheet:", brought);

await writeFile(resolve(assets, "icon.svg"), await readFile(resolve(root, "public/icon.svg")));
await writeFile(resolve(out, "manifest.json"), JSON.stringify({ version: hash(`${script}${style}`), script, style }));

const size = async (name) => `${Math.round((await stat(resolve(assets, name))).size / 1024)} KB`;
const parts = Object.values(result.metafile.outputs).reduce((sum, output) => sum + output.bytes, 0);
console.log(`Built ${script} (${await size(script)}), ${style} (${await size(style)}), ${Math.round(parts / 1024)} KB of script in all.`);
