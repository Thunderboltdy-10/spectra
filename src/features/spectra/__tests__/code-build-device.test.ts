import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";
import { compileBrowserArtifact } from "../code/browser-build";
import { SERVER_TOOLS } from "../code/build-server";
import type { BuildTools } from "../code/build-tools";
import { checkCode } from "../code/check";
import { unpack } from "../code/library-packs";
import { compileReactArtifact } from "../code/react-build";
import { joinPath, normalizePath } from "../code/source-paths";
import { CHECKER, CHECKER_SETUP } from "../code/type-checker";

/* A browser and the server make the same program of the same project, and say the same is wrong with it. */

/** What build.worker.ts and types.worker.ts bring: esbuild as a browser runs it, and TypeScript with the packed type files. */
let device: BuildTools;
beforeAll(async () => {
  const require = createRequire(import.meta.url);
  // As in a worker, where the global is `self`.
  Object.assign(globalThis, { self: globalThis });
  const browser = require("esbuild-wasm/lib/browser.js") as typeof import("esbuild-wasm");
  await browser.initialize({ wasmModule: await WebAssembly.compile(await readFile("node_modules/esbuild-wasm/esbuild.wasm")), worker: false });
  const types = await unpack((await import("../code/libraries/types.generated")).default);
  const check = new Function("ts", "types", "setup", CHECKER)(ts, types, CHECKER_SETUP);
  device = { build: browser.build as unknown as BuildTools["build"], checkTypes: async (files) => check(files) };
}, 60_000);

const files = (all: Record<string, string>) => Object.entries(all).map(([path, source]) => ({ id: path, path, source }));
const REACT: Record<string, Record<string, string>> = {
  "a component with styles and folders": {
    "src/App.tsx": 'import { Card } from "@/components/Card";\nimport "./styles.css";\nexport default function App() { return <Card title="Hi" />; }',
    "src/components/Card.tsx": 'export function Card({ title }: { title: string }) { return <h1 className="card">{title}</h1>; }',
    "src/styles.css": ".card { color: red }",
  },
  "charts, icons and dates": {
    "App.tsx": 'import { LineChart, Line } from "recharts"; import { Sun } from "lucide-react"; import { format } from "date-fns";\nexport default function App() { return <LineChart width={300} height={200} data={[{ a: 1 }]}><Line dataKey="a" /><Sun />{format(new Date(), "d")}</LineChart>; }',
  },
  "a slip in its types": { "main.tsx": "const total: number = 'three';\nfor (;;) { gone(total); }" },
  "one that doesn't build": { "main.tsx": 'import axios from "axios"; import "./nowhere"; axios();' },
};
const PAGES: Record<string, Record<string, string>> = {
  "a plain page": { "index.html": "<h1>Hi</h1><script>while (true) { break; }</script>" },
  "modules and a library from the web": {
    "index.html": '<link rel="stylesheet" href="a.css"><script src="https://d3js.org/d3.v7.min.js"></script><script type="module" src="scene.js"></script>',
    "scene.js": 'import * as THREE from "three"; import { say } from "./lib/say.js"; say(new THREE.Scene());',
    "lib/say.js": "export const say = (x) => console.log(x);",
    "a.css": "h1 { color: blue }",
  },
};
const made = (work: Promise<unknown>) => work.catch((error: Error & { issues?: unknown; warnings?: unknown }) => ({ message: error.message, issues: error.issues, warnings: error.warnings }));

describe("the same program from the browser as from the server", () => {
  for (const [name, project] of Object.entries(REACT))
    it(`React: ${name}`, async () => {
      const [here, there] = await Promise.all([device, SERVER_TOOLS].map((tools) => made(compileReactArtifact({ files: files(project), entryFileId: Object.keys(project)[0] }, tools))));
      expect(here).toEqual(there);
    }, 60_000);
  for (const [name, project] of Object.entries(PAGES))
    it(`page: ${name}`, async () => {
      const [here, there] = await Promise.all([device, SERVER_TOOLS].map((tools) => made(compileBrowserArtifact(files(project), "index.html", tools))));
      expect(here).toEqual(there);
    }, 60_000);

  it("and the same check for the AI", async () => {
    for (const [runtime, project] of [["react", REACT["a slip in its types"]!], ["react", REACT["one that doesn't build"]!], ["browser", PAGES["modules and a library from the web"]!]] as const) {
      const content = { runtime, entryFileId: Object.keys(project)[0], files: files(project) };
      const [here, there] = await Promise.all([checkCode(content, device), checkCode(content, SERVER_TOOLS)]);
      expect(here).toEqual(there);
      expect(here).not.toBeNull();
    }
  }, 60_000);
});

it("reads paths as a server does", async () => {
  const { posix } = await import("node:path");
  for (const path of ["a/b", "./a", "a/../b", "../a", "a/../../b", "/a/../../b", "a//b/./c/", "", ".", "/", "..", "a/.."]) {
    expect(normalizePath(path)).toBe(posix.normalize(path));
    for (const folder of [".", "src", "src/deep", "/"]) expect(joinPath(folder, path)).toBe(posix.join(folder, path));
  }
});
