import { describe, expect, it, vi } from "vitest";
import { withKeptFiles } from "../../../ai/harness/authoring/kept-files";
import { runPythonTool } from "../../../ai/harness/tools/python";
import type { HarnessSession } from "../../../ai/harness/tools/shared";
import { normalizeSheetsContent } from "../../../sheets/model";
import { sheetCsv } from "../../../sheets/csv";
import { packagesFor, type PackageList } from "../packages";

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0L9 9" stroke="#141318"/><script>alert(1)</script></svg>';
const png = Buffer.concat([Buffer.from("\x89PNG", "latin1"), Buffer.alloc(8)]);
const ctx = { signal: new AbortController().signal, toolCallId: "call-1", runId: "run-1" } as never;

function session(answer: unknown, over: Record<string, unknown> = {}) {
  const backend = {
    device: vi.fn(async () => answer),
    dataFiles: vi.fn(async () => ({ files: [{ name: "results.csv", mediaType: "text/csv", bytes: new TextEncoder().encode("a,b\n1,2"), read: { title: "Results", id: "sheet-1" } }], problems: [] })),
    keepMade: vi.fn(async (files: unknown[]) => files.map((_, index) => `kept-file-${index}`)),
    ...over,
  };
  return { backend, tool: runPythonTool({ backend } as unknown as HarnessSession) };
}

describe("a Python step", () => {
  it("hands data over by id, shows the graph tidied, and names what it kept", async () => {
    const { backend, tool } = session({
      ok: true,
      answer: { stdout: "k = 24.6\n", stderr: "", figures: 1 },
      files: [{ name: "figure-1.svg", mediaType: "image/svg+xml", bytes: Buffer.from(svg) }, { name: "figure-1.png", mediaType: "image/png", bytes: png }, { name: "fit.csv", mediaType: "text/csv", bytes: Buffer.from("k\n24.6") }],
      ran: { kind: "python", title: "Spring", ok: true },
    });
    const outcome = await tool.execute(tool.parse!({ code: "print(1)", title: "Spring", files: [{ id: "sheet-1", as: "results.csv" }] }), ctx);
    const [asked] = backend.device.mock.calls[0] as unknown as [{ kind: string; files: Array<{ name: string }>; reads: unknown }];
    expect(asked).toMatchObject({ kind: "python", files: [{ name: "results.csv" }], reads: [{ title: "Results", id: "sheet-1" }] });
    expect(outcome.ok).toBe(true);
    expect(outcome.content).toContain("k = 24.6");
    expect(outcome.content).toContain("figure:kept-file-0");
    expect(outcome.content).toContain("table:kept-file-2");
    expect(outcome.widgets).toHaveLength(1);
    expect(outcome.widgets![0]!.html).not.toContain("script");
    expect(outcome.ran).toMatchObject({ title: "Spring" });
  });

  it("runs nothing when the data can't be opened", async () => {
    const { backend, tool } = session(null, { dataFiles: vi.fn(async () => ({ files: [], problems: ['There is no "x".'] })) });
    const outcome = await tool.execute(tool.parse!({ code: "1", files: ["x"] }), ctx);
    expect(outcome.ok).toBe(false);
    expect(outcome.content).toContain('There is no "x".');
    expect(backend.device).not.toHaveBeenCalled();
  });

  it("says why when it failed, waits for the next worker, and says when no device is open", async () => {
    const failed = session({ ok: true, answer: { stdout: "", stderr: "", figures: 0, error: "ZeroDivisionError: division by zero" }, files: [] });
    expect(await failed.tool.execute(failed.tool.parse!({ code: "1/0" }), ctx)).toMatchObject({ ok: false, content: expect.stringContaining("ZeroDivisionError") });
    const later = session({ ok: false, why: "later", message: "" });
    expect(await later.tool.execute(later.tool.parse!({ code: "1" }), ctx)).toMatchObject({ later: true });
    const nobody = session({ ok: false, why: "nobody", message: "No page is open." });
    expect(await nobody.tool.execute(nobody.tool.parse!({ code: "1" }), ctx)).toMatchObject({ ok: false, content: "No page is open." });
  });
});

describe("what a step made, named in an artifact", () => {
  const read = async (id: string) => (id === "kept-file-0" ? "<svg/>" : id === "kept-file-2" ? "x,name\n1.5,A\n-2,007b" : null);
  it("puts the drawing and the rows where their names stand", async () => {
    expect(await withKeptFiles({ text: "Before\n```visual\nfigure:kept-file-0\n```\nAfter", rows: "table:kept-file-2" }, read)).toEqual({
      text: "Before\n```visual\n<svg/>\n```\nAfter",
      rows: [["x", "name"], [1.5, "A"], [-2, "007b"]],
    });
  });
  it("leaves prose alone and refuses a name that isn't there", async () => {
    expect(await withKeptFiles("See figure:kept-file-0 above", read)).toBe("See figure:kept-file-0 above");
    await expect(withKeptFiles("figure:nothing-here", read)).rejects.toThrow("nothing-here");
  });
});

it("reads a sheet as numbers, from its first cell in use, with formulas worked out", () => {
  const book = normalizeSheetsContent({});
  const sheet = book.sheets[0]!;
  sheet.cells = { B2: { value: "Force, N" }, C2: { value: "Double" }, B3: { value: 1.25 }, C3: { formula: "=B3*2" } } as never;
  const read = sheetCsv(book);
  expect(read?.csv).toBe('"Force, N",Double\n1.25,2.5');
  expect(sheetCsv(book, "No such sheet")).toBeNull();
});

it("brings the packages a program needs, with what those need, and nothing else", () => {
  const listed = (name: string, depends: string[] = [], imports = [name]) => ({ name, file_name: `${name}.whl`, sha256: "00", depends, imports });
  const packages: PackageList = { numpy: listed("numpy"), pandas: listed("pandas", ["numpy"]), matplotlib: listed("matplotlib", ["numpy"]), "scikit-learn": listed("scikit-learn", ["numpy"], ["sklearn"]), "python-calamine": listed("python-calamine") };
  expect(packagesFor(["pandas"], "pd.read_csv('a.csv')", [], packages).sort()).toEqual(["numpy", "pandas"]);
  expect(packagesFor(["pandas"], "df.plot()", ["a.xlsx"], packages).sort()).toEqual(["matplotlib", "numpy", "pandas", "python-calamine"]);
  expect(packagesFor(["sklearn", "os", "nothing"], "", [], packages).sort()).toEqual(["numpy", "scikit-learn"]);
});
