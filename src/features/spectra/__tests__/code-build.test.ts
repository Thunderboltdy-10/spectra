import { describe, expect, it } from "vitest";
import { compileBrowserArtifact as compileBrowser } from "../code/browser-build";
import { SERVER_TOOLS } from "../code/build-server";
import { checkCode as check } from "../code/check";
import { librarySpecifier } from "../code/libraries";
import { compileReactArtifact, typecheckSource as typecheck } from "../code/react-build";
import { buildSpectraSandboxDocument } from "../embed/sandbox-protocol";

const compileBrowserArtifact = (files: Parameters<typeof compileBrowser>[0], entry?: unknown) => compileBrowser(files, entry, SERVER_TOOLS);
const checkCode = (content: unknown) => check(content, SERVER_TOOLS);
const typecheckSource = (files: Parameters<typeof typecheck>[0]) => typecheck(files, SERVER_TOOLS);
const project = (runtime: string, files: Record<string, string>, entry = Object.keys(files)[0]!) => ({
  runtime,
  entryFileId: entry,
  files: Object.entries(files).map(([path, source]) => ({ id: path, path, source })),
});
const react = (files: Record<string, string>) => compileReactArtifact({ files: project("react", files).files, entryFileId: Object.keys(files)[0], check: false }, SERVER_TOOLS);

describe("libraries", () => {
  it("are imported by name in either runtime, and only what is used comes along", async () => {
    const chart = await react({
      "App.tsx": 'import { LineChart, Line } from "recharts"; import { Sun } from "lucide-react"; import { format } from "date-fns";\nexport default function App() { return <LineChart width={300} height={200} data={[{ a: 1 }]}><Line dataKey="a" /><Sun />{format(new Date(), "d")}</LineChart>; }',
    });
    expect(Object.keys(chart.lockedDependencies)).toEqual(["date-fns", "lucide-react", "react", "react-dom", "recharts"]);
    expect(chart.outputBytes).toBeLessThan(900_000);
    const scene = await compileBrowserArtifact(project("browser", {
      "index.html": '<body><script type="importmap">{"imports":{"three":"https://unpkg.com/three"}}</script><script type="module" src="scene.js"></script></body>',
      "scene.js": 'import * as THREE from "three"; import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"; import katex from "https://esm.sh/katex@0.16"; console.log(new THREE.Scene(), OrbitControls, katex);',
    }).files, "index.html");
    expect(scene.files.find((file) => file.path === "index.html")!.source).not.toContain("importmap");
    expect(scene.outputBytes).toBeLessThan(2_000_000);
  }, 60_000);

  it("come from a script tag as the name they are known by", async () => {
    const { files } = await compileBrowserArtifact(project("browser", { "index.html": '<script src="https://d3js.org/d3.v7.min.js"></script><script>d3.max([1, 2])</script>' }).files, "index.html");
    expect(files[0]!.source).toMatch(/globalThis\.d3=/);
    expect(librarySpecifier("https://cdn.jsdelivr.net/npm/three@0.160/examples/jsm/controls/OrbitControls.js")).toBe("three/addons/controls/OrbitControls.js");
    expect(librarySpecifier("./three.js")).toBe("./three.js");
  }, 30_000);

  it("say which there are when one is not", async () => {
    await expect(react({ "main.tsx": 'import axios from "axios"; console.log(axios);' })).rejects.toThrow(/"axios" cannot be imported here.*recharts, d3, three/);
  });
});

describe("a React project", () => {
  it("starts from a component alone, with its styles and folders", async () => {
    const built = await react({
      "src/App.tsx": 'import { Card } from "@/components/Card";\nexport default function App() { return <Card title="Hi" />; }',
      "src/components/Card.tsx": "export function Card({ title }) { return <h1 className=\"card\">{title}</h1>; }",
      "src/styles.css": ".card { color: red }",
    });
    expect(built.css).toContain(".card");
    expect(built.js).toMatch(/getElementById\("root"\)/);
  }, 30_000);

  it("has the place it mounts in", async () => {
    const built = await react({ "main.tsx": 'import { createRoot } from "react-dom/client"; createRoot(document.getElementById("app")!).render(<p />);' });
    expect(built.js).toContain('["app"]');
  }, 30_000);
});

describe("a page of html, css and scripts", () => {
  const run = (files: Record<string, string>) =>
    buildSpectraSandboxDocument({ files: Object.entries(files).map(([path, source]) => ({ path, source, language: path.split(".").pop() })), channel: "c", title: "t" });

  it("has the stylesheets it links, with what they import, and no others", () => {
    const { srcDoc, diagnostics } = run({
      "index.html": '<html><head><link rel="stylesheet" href="css/main.css"></head><body class="dark"><p>Hi</p></body></html>',
      "css/main.css": '@import "base.css"; p { color: red }',
      "css/base.css": "p { margin: 0 }",
      "other.css": ".other { color: blue }",
    });
    expect(srcDoc).toContain("p { margin: 0 }");
    expect(srcDoc).not.toContain(".other");
    expect(srcDoc).toContain('<body class="dark">');
    expect(diagnostics).toEqual([]);
    expect(run({ "index.html": "<p>Hi</p>", "style.css": "p { top: 1px }" }).srcDoc).toContain("p { top: 1px }");
  });

  it("runs its scripts as a page does, and keeps the data in it", () => {
    const { srcDoc } = run({
      "index.html": '<script type="application/json" id="data">{"a":1}</script><script src="data.js"></script><script src="app.js"></script>',
      "data.js": "const rows = [1];",
      "app.js": "console.log(rows);",
    });
    expect(srcDoc).toContain('<script type="application/json" id="data">{"a":1}</script>');
    expect(srcDoc).toContain("sourceURL=");
    expect(srcDoc!.indexOf("const rows")).toBeLessThan(srcDoc!.indexOf("console.log(rows)"));
  });
});

describe("checking a project", () => {
  it("has nothing to say of one that works", async () => {
    expect(
      await checkCode(
        project("browser", {
          "index.html": '<html><head><link rel="stylesheet" href="style.css"></head><body><button id="go">Go</button><script src="data.js"></script><script src="app.js"></script></body></html>',
          "style.css": "button { color: red }",
          "data.js": "const rows = [1, 2];",
          "app.js": 'const button = document.querySelector("#go"); button.addEventListener("click", (event) => { button.textContent = event.target.id + rows.length; button.style.color = "red"; }); go.focus();',
        }),
      ),
    ).toEqual({ ok: true, problems: [] });
    expect(await checkCode(project("python", { "main.py": "print(1)" }))).toBeNull();
  }, 30_000);

  it("names the file and line of what is wrong", async () => {
    const broken = await checkCode(project("browser", { "index.html": '<script src="app.js"></script>', "app.js": "let a = 1;\nlet b = ;" }));
    expect(broken).toMatchObject({ ok: false });
    expect(broken!.problems[0]).toMatch(/^app\.js:2 /);
    const loose = await checkCode(
      project("browser", {
        "index.html": '<html><head><link rel="stylesheet" href="styles.css"></head><body><img src="cat.png"><script src="app.js"></script></body></html>',
        "style.css": "p { color: red }",
        "app.js": "function draw() {\n  return totl + 1;\n}\ndraw();",
      }),
    );
    expect(loose!.ok).toBe(true);
    expect(loose!.problems).toEqual([
      "The stylesheet styles.css is not in the project.",
      "index.html shows cat.png, which is not in the project.",
      "app.js:2 Cannot find name 'totl'.",
    ]);
  }, 30_000);

  it("looks at every page, and at React components", async () => {
    const pages = await checkCode(project("browser", { "one.html": "<title>One</title><p>1</p>", "two.html": '<title>Two</title><script src="gone.js"></script>' }));
    expect(pages!.problems).toEqual(["The script gone.js is not in the project."]);
    const component = await checkCode(project("react", { "App.tsx": "export default function App() {\n  const [n, setN] = useState(0);\n  return <Chart n={n} onPick={setN} />;\n}" }));
    expect(component!.problems).toEqual(expect.arrayContaining([expect.stringMatching(/^App\.tsx:2 Cannot find name 'useState'/), expect.stringMatching(/^App\.tsx:3 Cannot find name 'Chart'/)]));
    const fine = await checkCode(project("react", { "App.tsx": 'import { useState } from "react";\nimport * as THREE from "three";\nexport default function App({ start = 1 }) {\n  const [n, setN] = useState(start);\n  const scene: THREE.Scene = new THREE.Scene();\n  return <button onClick={() => setN(n + 1)}>{n}{scene.name}</button>;\n}' }));
    expect(fine).toEqual({ ok: true, problems: [] });
  }, 60_000);

  it("checks a thirteenth page too", async () => {
    const files: Record<string, string> = {};
    for (let page = 1; page <= 13; page += 1) files[`page-${String(page).padStart(2, "0")}.html`] = page === 13 ? '<title>13</title><script src="gone.js"></script>' : `<title>${page}</title><p>${page}</p>`;
    expect((await checkCode(project("browser", files)))!.problems).toEqual(["The script gone.js is not in the project."]);
  }, 60_000);

  it("says a value of the wrong type in TypeScript, and stays quiet about JavaScript's guesses", async () => {
    const typed = await typecheckSource([{ path: "count.ts", source: ["let count: number = 1;", 'count = "three";', "export { count };"].join("\n") }]);
    expect(typed).toEqual([expect.objectContaining({ file: "count.ts", line: 2, message: expect.stringMatching(/not assignable to type 'number'/) })]);
    const loose = await typecheckSource([{ path: "count.js", source: ["let count = 1;", 'count = "three";', "export { count };"].join("\n") }]);
    expect(loose).toEqual([]);
  }, 60_000);
});

describe("controls with long names", () => {
  it("open when two share a full-length key", async () => {
    const { normalizeCodeContent } = await import("../code/model");
    const key = "k".repeat(80);
    const content = normalizeCodeContent({ ...project("browser", { "index.html": "<p>1</p>" }), parameters: [{ key, type: "number" }, { key, type: "number" }, { key, type: "number" }] });
    const keys = content.parameters!.map((parameter) => parameter.key);
    expect(new Set(keys).size).toBe(3);
    expect(keys.every((each) => each.length <= 80)).toBe(true);
  });
});
