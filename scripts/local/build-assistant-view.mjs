import { createHash } from "node:crypto";
import { access, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

/*
 * Packs Spectra into the one view ChatGPT and Claude show:
 *
 *   node scripts/local/build-assistant-view.mjs [--plain] [--out=<folder>]
 *
 * The same source as the app, with Next.js and Clerk replaced by the small
 * stand-ins in assistants/view/shims, and the page's address by the one in
 * assistants/view/address.ts. The narrow gateway serves it. --out is for
 * workers/assistants/view.mjs, which serves it in production and compresses it itself. --plain keeps the
 * code readable and React's warnings in, for finding what is wrong.
 */

const plain = process.argv.includes("--plain");
const MODE = JSON.stringify(plain ? "development" : "production");
const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const view = resolve(root, "src/features/spectra/assistants/view");
const elsewhere = process.argv.find((arg) => arg.startsWith("--out="))?.slice(6);
const out = elsewhere ? resolve(elsewhere) : resolve(root, ".spectra-local/assistant-view");
const assets = resolve(out, "assets");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 10);

// Earlier builds stay: a chat that was opened with one still asks for its files.
await mkdir(assets, { recursive: true });

/** Workers are files of their own: each is packed first, and the line that starts it names what came out. */
const STARTS_WORKER = /new URL\("\.\/([\w.-]+\.worker)\.ts", import\.meta\.url\)/g;
/** A program a page loads from a package, such as the bundler for code: it goes beside the view's own files. */
const NAMES_PROGRAM = /new URL\("([\w-]+\/[\w.-]+\.wasm)", import\.meta\.url\)/g;
const packedWorkers = new Map();
const programs = new Set();
const packWorker = (file) => {
  if (!packedWorkers.has(file))
    packedWorkers.set(
      file,
      build({ entryPoints: [file], outdir: assets, bundle: true, format: "esm", target: "es2022", minify: !plain, metafile: true, entryNames: "worker-[hash]", tsconfig: resolve(root, "tsconfig.json"), define: { "process.env.NODE_ENV": MODE, "process.env": "{}", global: "globalThis" }, logLevel: "warning" }).then(({ metafile }) => basename(Object.keys(metafile.outputs)[0])),
    );
  return packedWorkers.get(file);
};
const workers = {
  name: "workers",
  setup(pack) {
    pack.onLoad({ filter: /src[\\/].*\.tsx?$/ }, async ({ path }) => {
      const source = await readFile(path, "utf8");
      let contents = source;
      for (const [line, name] of source.matchAll(STARTS_WORKER)) contents = contents.replace(line, `(__spectraEnv.assets + ${JSON.stringify(await packWorker(resolve(path, "..", `${name}.ts`)))})`);
      for (const [line, file] of source.matchAll(NAMES_PROGRAM)) {
        const bytes = await readFile(resolve(root, "node_modules", file));
        const name = `${basename(file, ".wasm")}-${hash(bytes)}.wasm`;
        await writeFile(resolve(assets, name), bytes);
        programs.add(name);
        contents = contents.replace(line, `new URL(__spectraEnv.assets + ${JSON.stringify(name)})`);
      }
      return contents === source ? undefined : { contents, loader: path.endsWith("x") ? "tsx" : "ts" };
    });
  },
};

const shim = (name) => resolve(view, "shims", name);
const result = await build({
  entryPoints: [resolve(view, "main.tsx")],
  outdir: assets,
  bundle: true,
  splitting: true,
  format: "esm",
  target: "es2022",
  minify: !plain,
  jsx: "automatic",
  metafile: true,
  entryNames: "view-[hash]",
  chunkNames: "part-[hash]",
  assetNames: "file-[hash]",
  tsconfig: resolve(root, "tsconfig.json"),
  define: {
    "process.env.NODE_ENV": MODE,
    "process.env.NEXT_PUBLIC_CONVEX_URL": "__spectraEnv.convexUrl",
    "process.env.NEXT_PUBLIC_APP_URL": "__spectraEnv.appUrl",
    "process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY": '"view"',
    "process.env": "{}",
    global: "globalThis",
    // The page's address is the host's; Spectra's own is kept in memory.
    ...Object.fromEntries(["", "window.", "self.", "globalThis.", "document."].flatMap((of) => [[`${of}location`, "__spectraLocation"], ...(of === "document." ? [] : [[`${of}history`, "__spectraHistory"]])])),
  },
  plugins: [workers],
  alias: {
    "@clerk/nextjs/errors": shim("clerk.tsx"),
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
/** The sheets of Spectra's own that a page imports for itself. The app loads each with its page; here every page shares one. */
const brought = new Set(Object.keys(result.metafile.inputs).flatMap((input) => /(?:^|\/)src\/styles\/([\w-]+\.css)$/.exec(input)?.[1] ?? []));
const everyStyle = (css) => {
  const last = '@import "../styles/spectra-proposals.css";';
  if (!css.includes(last)) throw new Error("globals.css no longer imports spectra-proposals.css.");
  return css.replace(last, `${last}\n${[...brought].map((name) => `@import "../styles/${name}";`).join("\n")}`);
};
const compiled = await postcss([tailwind({ base: root })]).process(everyStyle(await readFile(globals, "utf8")), { from: globals });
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
// Anything else a part brings along would be missing from the page.
const missing = Object.entries(result.metafile.outputs)
  .filter(([name, output]) => name.endsWith(".css") && Object.keys(output.inputs).some((input) => !brought.has(basename(input))))
  .map(([name]) => name);
if (missing.length) console.warn("Styles imported by components, not in the page's sheet:", missing);

for (const file of ["icon.svg", "favicon.png", "icon-192.png", "vendor/pdf.worker-6.2.108.min.mjs", "vendor/sql-wasm.wasm"])
  await writeFile(resolve(assets, basename(file)), await readFile(resolve(root, "public", file)));
const python = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
for (const file of python) await writeFile(resolve(assets, file), await readFile(resolve(root, "node_modules", "pyodide", file)));
/*
 * What a view is about to need, named in its page so it is all fetched at
 * once. Left to itself the browser finds each file only after reading the one
 * before it, a round trip at a time.
 */
const outputs = new Map(Object.entries(result.metafile.outputs).map(([path, output]) => [path, output]));
const partOf = (source) => [...outputs].find(([, output]) => output.entryPoint === `src/features/spectra/${source}`)?.[0];
function neededBy(sources) {
  const needed = new Set();
  const visit = (path) => {
    if (!path || needed.has(path) || !path.endsWith(".js")) return;
    needed.add(path);
    for (const { path: next, kind, external } of outputs.get(path)?.imports ?? []) if (!external && kind === "import-statement") visit(next);
  };
  for (const source of sources) {
    const part = partOf(source);
    if (!part) throw new Error(`No part starts at ${source}. Has it moved?`);
    visit(part);
  }
  return [...needed].map((path) => basename(path)).filter((name) => name !== script);
}
const first = ["assistants/view/main.tsx", "assistants/view/start.tsx"];
const ahead = {
  card: neededBy([...first, "assistants/view/ask.tsx"]),
  work: neededBy([...first, "assistants/view/app.tsx", "pages/chat-shell.tsx", "pages/spectra-shell.tsx", "components/artifact-studio.tsx", "components/document-studio.tsx", "components/artifact-rich-text-editor.tsx"]),
};

if (!elsewhere) await writeFile(resolve(out, "meta.json"), JSON.stringify(result.metafile));
const packed = promisify(brotliCompress);
/** Kept beside each file, for whoever serves it. */
const squeeze = async (name) => {
  if (elsewhere) return;
  const file = resolve(assets, name);
  if (await access(`${file}.br`).then(() => true, () => false)) return;
  await writeFile(`${file}.br`, await packed(await readFile(file), { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }));
};
await Promise.all([...python.filter((name) => !name.endsWith(".zip")), ...programs].map(squeeze));
const written = [...outputs.keys()].map((path) => basename(path)).concat([...packedWorkers.values()].length ? await Promise.all(packedWorkers.values()) : [], style).filter((name) => /\.(?:js|css)$/.test(name));
for (let at = 0; at < written.length; at += 8) await Promise.all(written.slice(at, at + 8).map(squeeze));

await writeFile(resolve(out, "manifest.json"), JSON.stringify({ version: hash(`${script}${style}`), script, style, ahead }));

const size = async (name) => `${Math.round((await stat(resolve(assets, name))).size / 1024)} KB`;
const parts = Object.values(result.metafile.outputs).reduce((sum, output) => sum + output.bytes, 0);
const weight = async (names) => `${names.length} files, ${Math.round((await Promise.all(names.map(async (name) => (await stat(resolve(assets, `${name}.br`))).size))).reduce((sum, bytes) => sum + bytes, 0) / 1024)} KB`;
if (!elsewhere) console.log(`Asked for at once: a card ${await weight(ahead.card)}; Spectra ${await weight(ahead.work)}; styles ${await weight([style])}.`);
console.log(`Built ${script} (${await size(script)}), ${style} (${await size(style)}), ${Math.round(parts / 1024)} KB of script in all.`);
