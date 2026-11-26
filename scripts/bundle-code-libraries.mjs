#!/usr/bin/env node
/**
 * Bundles the libraries a code artifact may import into generated modules, so a build never reads
 * node_modules at runtime (Vercel functions do not ship what only esbuild would have opened).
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
  const made = JSON.parse(readFileSync(join(root, VERSIONS_PATH), "utf8"));
  if (JSON.stringify(made) !== JSON.stringify(versions)) {
    console.error("The code artifact libraries are from other versions. Run npm run code:libraries.");
    process.exit(1);
  }
} else {
  mkdirSync(join(root, OUT), { recursive: true });
  for (const [name, modules] of Object.entries(PACKAGES)) {
    const built = {};
    for (const [specifier, options] of Object.entries(modules)) built[specifier] = await bundle(options);
    const packed = gzipSync(JSON.stringify(built), { level: 9 });
    packed[9] = 255; // The same bytes on every system.
    writeFileSync(
      join(root, OUT, `${name}.generated.ts`),
      `// Generated by scripts/bundle-code-libraries.mjs from ${name} ${versions[name]}. Do not edit.\nconst packed: string =\n  "${packed.toString("base64")}";\nexport default packed;\n`,
    );
    console.log(`${name} ${versions[name]}: ${Math.round(packed.length / 1000)} KB`);
  }
  writeFileSync(join(root, VERSIONS_PATH), `${JSON.stringify(versions, null, 2)}\n`);
}
