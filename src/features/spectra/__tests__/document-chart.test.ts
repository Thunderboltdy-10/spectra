// @vitest-environment jsdom
import { writeFileSync } from "node:fs";
import JSZip from "jszip";
import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { Document } from "@ariadng/office/docx";
import { documentFromMarkdown, documentToMarkdown } from "../ai/harness/authoring/document";
import { insertChartAtCaret } from "../editor/chart-node";
import { documentSchemaExtensions } from "../editor/document-extensions";
import { chartFromTable, documentChartSvg, readDocumentChart, type DocumentChart } from "../lenses/document-chart";
import { documentBlocksFromJson, docxProjectionFromContent, documentContentToProseMirrorJson } from "../lenses/document-projection";
import { exportDocxCopy } from "../lenses/docx-adapter";
import { docxLens } from "../lenses/docx-lens";
import { writeDocx } from "../lenses/docx-save";

/*
 * A graph in a document: numbers on the page, a chart of Word's own in the
 * file, and the same numbers again when the file is read back.
 */
type Node = Record<string, unknown>;
const size = { widthEmu: 5_486_400, heightEmu: 3_200_400 };
const para = (id: string, value: string) => ({ type: "paragraph", attrs: { blockId: id }, content: [{ type: "text", text: value }] });
const chart = (id: string, data: DocumentChart, extra = size) => ({ type: "chart", attrs: { blockId: id, data, ...extra } });
const open = async (bytes: Uint8Array) => ({ bytes, opened: await docxLens.open(bytes, "strict-native") });
type File = Awaited<ReturnType<typeof open>>;
async function newFile() {
  const source = Document.create();
  source.addParagraph("Results.");
  const file = await open(await source.save());
  return { file, first: para(file.opened.projection.blocks[0]!.id, "Results.") };
}
async function save(file: File, nodes: Node[]) {
  const tiptap = { type: "doc", content: nodes };
  const update = docxProjectionFromContent({ nativeProjectionComplete: true, blocks: documentBlocksFromJson(tiptap as never), tiptap }, file.opened.projection);
  const { output, unwritten } = await writeDocx({ payload: file.bytes, opened: file.opened, ...update });
  expect(unwritten).toEqual([]);
  return { ...await open(output), operations: update.operations };
}
const keep = (name: string, bytes: Uint8Array) => { if (process.env.SPECTRA_OFFICE_OUT) writeFileSync(`${process.env.SPECTRA_OFFICE_OUT}/${name}.docx`, bytes); };
const chartsOf = (file: File) => file.opened.projection.blocks.flatMap((block) => (block.attrs?.chart ? [block.attrs.chart as { data: DocumentChart }] : []));

const means: DocumentChart = {
  type: "column", title: "Mean time to clear", xTitle: "Temperature (°C)", yTitle: "Mean time (s)",
  categories: ["20", "30", "40"], series: [{ name: "Mean time (s)", values: [412.5, 260, 151.25], errors: [12, 8.5, 6] }],
};
const kinds: Record<string, DocumentChart> = {
  means,
  bars: { type: "bar", categories: ["Red", "Blue"], series: [{ name: "One", values: [3, 5] }, { name: "Two", values: [4, null] }] },
  line: { type: "line", categories: ["Jan", "Feb", "Mar"], series: [{ name: "Rain", values: [40, 55, 61] }, { name: "Sun", values: [100, 90, 120], errors: [4, 5, 6] }], showLegend: false },
  area: { type: "area", categories: ["1990", "2000", "2010"], series: [{ name: "Exports", values: [10, 14, 22] }] },
  pie: { type: "pie", title: "Votes", categories: ["Yes", "No", "Unsure"], series: [{ name: "Votes", values: [14, 9, 2] }] },
  scatter: { type: "scatter", xTitle: "Length (m)", yTitle: "Period² (s²)", categories: ["0.2", "0.4", "0.8"], series: [{ name: "Trial", values: [0.81, 1.62, 3.2], errors: [0.05, 0.05, 0.1] }], trendline: true },
  plain: { type: "column", categories: [], series: [{ name: "Counted", values: [1, 2, 3] }] },
};

describe("a graph in a Word document", () => {
  it.each(Object.entries(kinds))("saves and reads back: %s", async (name, data) => {
    const { file, first } = await newFile();
    const nodes = [first, chart("block_c", data), para("block_z", "Figure 1: what it shows.")];
    const saved = await save(file, nodes);
    keep(name, saved.bytes);
    expect(chartsOf(saved)).toEqual([{ data, ...size }]);
    const zip = await JSZip.loadAsync(saved.bytes);
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(["word/charts/chart1.xml", "word/embeddings/Microsoft_Excel_Sheet1.xlsx"]));
    // Nothing more to save, whichever name the page has for it.
    expect((await save(saved, nodes)).operations).toEqual([]);
    const reopened = documentContentToProseMirrorJson(saved.opened.projection) as unknown as { content: Node[] };
    expect(reopened.content[1]).toMatchObject({ type: "chart", attrs: { data } });
    expect((await save(saved, reopened.content)).operations).toEqual([]);
  });

  it("changes the chart it wrote, in place", async () => {
    const { file, first } = await newFile();
    const one = await save(file, [first, chart("block_c", means)]);
    const changed: DocumentChart = { ...means, type: "line", title: "Mean times", categories: ["20", "30"], series: [{ name: "Mean", values: [400, 250] }, { name: "Again", values: [410, 240], errors: [3, 4] }] };
    const smaller = { widthEmu: 4_000_000, heightEmu: 2_000_000 };
    const two = await save(one, [first, chart("block_c", changed, smaller)]);
    keep("changed", two.bytes);
    expect(two.operations.map((operation) => operation.kind)).toEqual(["update-chart"]);
    expect(chartsOf(two)).toEqual([{ data: changed, ...smaller }]);
    const zip = await JSZip.loadAsync(two.bytes);
    expect(Object.keys(zip.files).filter((name) => /charts\/chart|embeddings\//.test(name))).toHaveLength(2 + (zip.files["word/charts/"] ? 1 : 0));
  });

  it("goes with its paragraph, and two graphs stay two", async () => {
    const { file, first } = await newFile();
    const one = await save(file, [first, chart("block_c", means), chart("block_d", kinds.pie!)]);
    keep("two", one.bytes);
    expect(chartsOf(one)).toHaveLength(2);
    const ids = [...new TextDecoder().decode(await (await JSZip.loadAsync(one.bytes)).file("word/document.xml")!.async("uint8array")).matchAll(/<wp:docPr id="(\d+)"/g)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(2);
    const two = await save(one, [first, chart("block_d", kinds.pie!)]);
    expect(chartsOf(two).map(({ data }) => data.type)).toEqual(["pie"]);
  });

  it("is in the Word copy of a Spectra document", async () => {
    const { bytes: payload } = await exportDocxCopy({ type: "doc", content: [para("a", "Intro"), chart("c", means)] } as never);
    keep("copy", payload);
    expect(chartsOf(await open(payload))).toEqual([{ data: means, ...size }]);
  });
});

describe("a graph on the page", () => {
  it("is drawn with its error bars, axes and line of best fit", () => {
    const svg = documentChartSvg(kinds.scatter!, 576, 336);
    expect(svg).toContain("Length (m)");
    expect(svg).toMatch(/y = [\d.]+x/);
    expect(svg).toContain("R² = 1");
    expect(documentChartSvg(means, 576, 336).match(/stroke="#404040"/g)).toHaveLength(3);
    if (process.env.SPECTRA_OFFICE_OUT) writeFileSync(`${process.env.SPECTRA_OFFICE_OUT}/page.html`, Object.values(kinds).map((data) => `<img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(documentChartSvg(data, 576, 336))}">`).join(""));
    for (const data of Object.values(kinds)) expect(documentChartSvg(data, 576, 336)).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("is made of the table the caret is in, after the table's caption", () => {
    const cell = (text: string, type = "tableCell") => ({ type, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
    const editor = new Editor({
      extensions: documentSchemaExtensions(),
      content: { type: "doc", content: [
        { type: "table", content: [
          { type: "tableRow", content: ["Temperature (°C)", "Mean time (s)", "SD (s)"].map((text) => cell(text, "tableHeader")) },
          ...[["20", "412.5", "12"], ["30", "260", "8"], ["40", "151", "6"]].map((row) => ({ type: "tableRow", content: row.map((text) => cell(text)) })),
        ] },
        para("cap", "Table 1: mean times"),
      ] },
    });
    editor.commands.setTextSelection(5);
    insertChartAtCaret(editor);
    const nodes = editor.getJSON().content!;
    expect(nodes.map((node) => node.type)).toEqual(["table", "paragraph", "chart", "paragraph"]);
    expect(nodes[2]!.attrs).toMatchObject({ data: { type: "scatter", xTitle: "Temperature (°C)", yTitle: "Mean time (s)", series: [{ values: [412.5, 260, 151], errors: [12, 8, 6] }] } });
    editor.destroy();
  });

  it("reads a table as a person would", () => {
    expect(chartFromTable([["Catalyst", "Trial 1", "Mean ± SD"], ["None", "12", "12.5 ± 0.4"], ["MnO₂", "–", "3,5 ± 0,2"]])).toEqual({
      type: "column", xTitle: "Catalyst", categories: ["None", "MnO₂"],
      series: [{ name: "Mean ± SD", values: [12.5, 3.5], errors: [0.4, 0.2] }], yTitle: "Mean ± SD",
    });
    expect(chartFromTable([["Name", "Notes"], ["Trial 1", "went well"]])).toBeNull();
  });
});

describe("a graph Spectra writes", () => {
  const written = "# Results\n\n```chart\n" + JSON.stringify({ type: "column", title: "Mean times", xTitle: "Temperature (°C)", yTitle: "Time (s)", categories: [20, 30], series: [{ name: "Mean", values: [412, 260], errors: [12, 8] }] }) + "\n```\n\nFigure 1: mean times. {.caption}";

  it("becomes a graph, and reads back as it was written", () => {
    const content = documentFromMarkdown(written);
    const node = content.tiptap.content[1]!;
    expect(node).toMatchObject({ type: "chart", attrs: { data: { type: "column", categories: ["20", "30"], series: [{ values: [412, 260], errors: [12, 8] }] } } });
    const again = documentFromMarkdown(documentToMarkdown(content), content);
    expect(again.tiptap).toEqual(content.tiptap);
  });

  it("takes the words other places use for a chart, and says what is wrong in a sentence", () => {
    expect(readDocumentChart({ chartType: "line", labels: ["a", "b"], series: [{ data: ["1", "2,5"] }] })).toMatchObject({ type: "line", series: [{ name: "Series 1", values: [1, 2.5] }] });
    expect(readDocumentChart({ type: "scatter", series: [{ name: "T", values: [[1, 2], [3, 4]] }] })).toMatchObject({ categories: ["1", "3"], series: [{ values: [2, 4] }] });
    expect(() => readDocumentChart({ type: "radar", series: [] })).toThrow(/no kind of graph/);
    expect(() => readDocumentChart({ type: "bar", categories: ["a"], series: [{ name: "x", values: [1, 2] }] })).toThrow(/1 categories and 2 values/);
    expect(() => documentFromMarkdown("```chart\n{type: column}\n```")).toThrow(/JSON can't be read/);
  });
});
