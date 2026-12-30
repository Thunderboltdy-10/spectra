import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileBrowserArtifact } from "../code/browser-build";
import { compileReactArtifact, typecheckSource } from "../code/react-build";
import { SERVER_TOOLS } from "../code/build-server";
import { scriptTags } from "../code/script-tags";

/* A build reads the project it was given and nothing else on the server: not
   its files, and so not its environment either (/proc/self/environ is a file). */

const SECRET = "made-up-value-91";
let folder = "", name = "";
beforeAll(async () => {
  folder = await mkdtemp(join(process.cwd(), ".sealed-test-"));
  name = basename(folder);
  await writeFile(join(folder, "environ"), `KEY=${SECRET}\0OTHER=1`);
  await writeFile(join(folder, "kept.json"), JSON.stringify({ [SECRET]: 1 }));
  await writeFile(join(folder, "kept.ts"), `export const KEY = "${SECRET}" as const;`);
});
afterAll(() => rm(folder, { recursive: true, force: true }));

type Files = { path: string; source: string }[];
/** What a person gets back, whether it built or not. */
const answers = async (files: Files) =>
  Promise.all([() => compileReactArtifact({ files, check: false }, SERVER_TOOLS), () => compileBrowserArtifact(files, undefined, SERVER_TOOLS)].map((make) =>
    make().then((built) => JSON.stringify(built), (error: Error & { issues?: unknown }) => `${error.message} ${JSON.stringify(error.issues ?? "")}`)));
const script = (source: string): Files => [{ path: "main.jsx", source }];

describe("a build of someone's code", () => {
  const ways: Record<string, () => Files> = {
    "an import": () => script(`import x from "~x/../../${name}/environ"; console.log(x)`),
    "an import as text": () => script(`import x from "~x/../../${name}/environ" with { type: "text" }; console.log(x)`),
    "an import from the root": () => script(`import x from "~/../../${name}/environ" with { type: "text" }; console.log(x)`),
    "an import as a pattern": () => script(`const n = "kept"; import("./${name}/" + n + ".json").then(console.log)`),
    "a require as a pattern": () => script(`const n = "kept"; console.log(require("./${name}/" + n))`),
    "a stylesheet": () => [...script('import "./a.css"'), { path: "a.css", source: `@import "~x/../../${name}/environ"; a { b: url("~x/../../${name}/kept.json") }` }],
    "where JSX comes from": () => script(`/** @jsxImportSource ~x/../../${name}/environ?a= */ console.log(<a/>)`),
  };
  for (const [way, files] of Object.entries(ways))
    it(`cannot read the server's files through ${way}`, async () => {
      for (const answer of await answers(files())) expect(answer).not.toContain(SECRET);
    }, 30_000);

  it("cannot see the server's files through their types", async () => {
    const root = process.cwd().replaceAll("\\", "/");
    for (const from of [`${root}/${name}/kept`, `../${name}/kept`, `../${name}/kept.json`]) {
      const issues = await typecheckSource([{ path: "main.ts", source: `import * as all from "${from}"; const n: 5 = all.KEY; all.other;` }], SERVER_TOOLS);
      expect(JSON.stringify(issues)).not.toContain(SECRET);
      expect(issues[0]?.message).toMatch(/^Cannot find module/);
    }
  }, 60_000);
});

it("a refused path says so without the server's own paths", async () => {
  for (const from of ["../../../x", "~/../../x", "@/../../../x"])
    await expect(compileReactArtifact({ files: script(`import x from "${from}"; x()`), check: false }, SERVER_TOOLS)).rejects.toSatisfy((error: { issues: unknown }) => {
      const said = JSON.stringify(error.issues);
      return said.includes("Local module not found") && !/node_modules|react-build|\bat /.test(said);
    });
});

describe("code made to keep the server busy", () => {
  it("has its types given up on, while the server goes on", async () => {
    const types = Array.from({ length: 6 }, (_, i) => `type Q${i}<S extends string, A extends string = ""> = S extends \`\${infer H}\${infer T}\` ? Q${i}<T, \`\${A}\${H}\`> | Q${i}<T, \`\${H}\${A}${i}\`> : A; const q${i}: Q${i}<"abcdefghijklmnopqr"> = "";`).join("\n");
    let turns = 0;
    const clock = setInterval(() => (turns += 1), 50);
    const started = Date.now();
    expect(await typecheckSource([{ path: "main.ts", source: types }], SERVER_TOOLS)).toEqual([]);
    clearInterval(clock);
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(turns).toBeGreaterThan(20);
    // The next check starts afresh.
    expect((await typecheckSource([{ path: "next.ts", source: "gone();" }], SERVER_TOOLS))[0]?.message).toBe("Cannot find name 'gone'.");
  }, 60_000);

  it("has its scripts read in one walk", () => {
    const started = performance.now();
    expect(scriptTags("<script>".repeat(50_000))).toEqual([]);
    expect(scriptTags("<script ".repeat(50_000))).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(scriptTags('<p><SCRIPT src="a.js"></script ><script>1 < 2</script><script>').map(({ attributes, source }) => [attributes, source])).toEqual([[' src="a.js"', ""], ["", "1 < 2"]]);
  });
});
