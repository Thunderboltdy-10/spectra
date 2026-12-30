#!/usr/bin/env node
/**
 * Bundles the libraries a code artifact may import into generated modules, and the type files its
 * check needs, so a build never reads node_modules at runtime: a browser has none, and Vercel
 * functions do not ship what only esbuild would have opened.
 *
 *   node scripts/bundle-code-libraries.mjs          write the bundles
 *   node scripts/bundle-code-libraries.mjs --check  fail when they were made from other versions
 */
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const root = process.cwd();
const require = createRequire(join(root, "package.json"));
const OUT = "src/features/spectra/code/libraries";

/** A CommonJS package's names, spelled out so they can be imported one by one. */
const named = (specifier) => {
  process.env.NODE_ENV = "production";
  const names = Object.keys(require(specifier)).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name) && name !== "default");
  return `import all from ${JSON.stringify(specifier)}; export default all; export const { ${names.join(", ")} } = all;`;
};
const all = (specifier, fallback) => `export * from ${JSON.stringify(specifier)};${fallback ? ` export { default } from ${JSON.stringify(specifier)};` : ""}`;
/** Its names but for those that hold all the others, and would bring them along. */
const picked = (specifier, without) => `export { ${Object.keys(require(specifier)).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name) && name !== "default" && !without.includes(name)).join(", ")} } from ${JSON.stringify(specifier)};`;
const THREE_ADDONS = [
  "controls/OrbitControls.js",
  "controls/DragControls.js",
  "renderers/CSS2DRenderer.js",
  "geometries/ConvexGeometry.js",
  "geometries/ParametricGeometry.js",
  "geometries/RoundedBoxGeometry.js",
  "utils/BufferGeometryUtils.js",
];

/** Package → the modules of it that can be imported. */
const PACKAGES = {
  react: {
    react: { source: named("react"), external: [] },
    "react/jsx-runtime": { source: named("react/jsx-runtime"), external: ["react"] },
  },
  "react-dom": {
    "react-dom": { source: named("react-dom"), external: ["react"] },
    "react-dom/client": { source: named("react-dom/client"), external: ["react", "react-dom"] },
  },
  recharts: { recharts: { source: all("recharts"), external: ["react", "react-dom", "react/jsx-runtime"] } },
  "lucide-react": { "lucide-react": { source: picked("lucide-react", ["icons"]), external: ["react"], pure: /= createLucideIcon\(/g } },
  d3: { d3: { source: all("d3"), external: [] } },
  "date-fns": { "date-fns": { source: all("date-fns"), external: [] } },
  // MathML needs no stylesheet or fonts, which the sandbox could not load.
  katex: {
    katex: {
      source: `import katex from "katex"; const math = { output: "mathml", throwOnError: false };
        export const render = (text, element, options) => katex.render(text, element, { ...math, ...options, output: "mathml" });
        export const renderToString = (text, options) => katex.renderToString(text, { ...math, ...options, output: "mathml" });
        export default { ...katex, render, renderToString };`,
      external: [],
    },
  },
  three: {
    three: { source: all("three"), external: [] },
    ...Object.fromEntries(THREE_ADDONS.map((path) => [`three/addons/${path}`, { source: all(`three/addons/${path}`), external: ["three"] }])),
  },
};

const version = (name) => JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8")).version;
const versions = Object.fromEntries(Object.keys(PACKAGES).map((name) => [name, version(name)]));
/** Where the checker of types finds what it knows: TypeScript's own files for a web page, and React's. */
function typeFiles() {
  const files = {};
  const text = (...path) => readFileSync(join(root, "node_modules", ...path), "utf8");
  const take = (name) => {
    if (files[`/lib/${name}`]) return;
    files[`/lib/${name}`] = text("typescript", "lib", name);
    for (const [, needed] of files[`/lib/${name}`].matchAll(/^\/\/\/ <reference lib="([^"]+)" \/>/gm)) take(`lib.${needed}.d.ts`);
  };
  for (const name of ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"]) take(name);
  for (const [name, parts] of Object.entries(TYPE_PACKAGES))
    for (const part of [...parts, "package.json"]) files[`/node_modules/${name}/${part}`] = text(name, part);
  return files;
}
const TYPE_PACKAGES = {
  "@types/react": ["index.d.ts", "global.d.ts", "jsx-runtime.d.ts", "jsx-dev-runtime.d.ts"],
  "@types/react-dom": ["index.d.ts"],
  csstype: ["index.d.ts"],
};
const typeVersions = Object.fromEntries(["typescript", ...Object.keys(TYPE_PACKAGES)].map((name) => [name, version(name)]));
const TYPE_VERSIONS_PATH = `${OUT}/type-versions.generated.json`;
const VERSIONS_PATH = `${OUT}/versions.generated.json`;

/** Shared modules stay imports, also where a CommonJS package asks for them. */
const shared = (external) => ({
  name: "shared",
  setup(api) {
    api.onResolve({ filter: /.*/ }, (args) => {
      if (args.namespace === "shared" || !external.includes(args.path)) return null;
      return args.kind === "require-call" ? { path: args.path, namespace: "shared" } : { path: args.path, external: true };
    });
    api.onResolve({ filter: /.*/, namespace: "shared" }, (args) => ({ path: args.path, external: true }));
    api.onLoad({ filter: /.*/, namespace: "shared" }, (args) => ({
      contents: `import * as whole from ${JSON.stringify(args.path)}; module.exports = whole.default ?? whole;`,
      loader: "js",
    }));
  },
});

async function bundle({ source, external, pure }) {
  const result = await build({
    stdin: { contents: source, resolveDir: root, loader: "js" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    // Whitespace stays, with it the notes that let an unused part be dropped.
    minifyIdentifiers: !pure,
    minifySyntax: true,
    legalComments: "none",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [shared(external)],
    logLevel: "warning",
  });
  const text = result.outputFiles[0].text;
  return pure ? text.replace(pure, (call) => call.replace("= ", "= /* @__PURE__ */ ")) : text;
}

if (process.argv.includes("--check")) {
  const same = (path, now) => JSON.stringify(JSON.parse(readFileSync(join(root, path), "utf8"))) === JSON.stringify(now);
  if (!same(VERSIONS_PATH, versions) || !same(TYPE_VERSIONS_PATH, typeVersions)) {
    console.error("The code artifact libraries are from other versions. Run npm run code:libraries.");
    process.exit(1);
  }
} else {
  mkdirSync(join(root, OUT), { recursive: true });
  const write = (file, from, modules) => {
    const packed = gzipSync(JSON.stringify(modules), { level: 9 });
    packed[9] = 255; // The same bytes on every system.
    writeFileSync(
      join(root, OUT, `${file}.generated.ts`),
      `// Generated by scripts/bundle-code-libraries.mjs from ${from}. Do not edit.\nconst packed: string =\n  "${packed.toString("base64")}";\nexport default packed;\n`,
    );
    console.log(`${from}: ${Math.round(packed.length / 1000)} KB`);
  };
  for (const [name, modules] of Object.entries(PACKAGES)) {
    const built = {};
    for (const [specifier, options] of Object.entries(modules)) built[specifier] = await bundle(options);
    write(name, `${name} ${versions[name]}`, built);
  }
  write("types", `TypeScript ${typeVersions.typescript} and React's types`, typeFiles());
  writeFileSync(join(root, TYPE_VERSIONS_PATH), `${JSON.stringify(typeVersions, null, 2)}\n`);
  writeFileSync(join(root, VERSIONS_PATH), `${JSON.stringify(versions, null, 2)}\n`);
}
