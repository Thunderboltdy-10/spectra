import { describe, expect, it } from "vitest";
import * as docx from "docx";
import JSZip from "jszip";
import { documentContentToProseMirrorJson, documentBlocksFromJson } from "../../../../../../../shared/document-projection.mjs";
import { docxLens } from "../../../../lenses/docx-lens";
import { docxProjectionFromContent } from "../../../../lenses/document-projection";
import { writeDocx } from "../../../../lenses/docx-save";
import { applyDocumentEdits, documentChunks, documentFromMarkdown, documentToMarkdown, type DocumentEditOp } from "../document";
import { withFiguresDrawn } from "../word-figures";
import { mergeDocxProjections } from "@/app/api/spectra/lenses/docx/route";
import type { PmNode } from "../markdown";
import { isOwnContents, wordTocField } from "../../../../editor/word-fields";

const caption = (label: string, words: string) =>
  new docx.Paragraph({ style: "Caption", children: [new docx.TextRun(`${label} `), new docx.SimpleField(` SEQ ${label} \\* ARABIC `, "1"), new docx.TextRun(`: ${words}`)] });

async function report() {
  const document = new docx.Document({
    styles: { paragraphStyles: [{ id: "Caption", name: "caption", basedOn: "Normal", run: { italics: true } }] },
    sections: [{
      children: [
        new docx.Paragraph({ text: "Rates", heading: docx.HeadingLevel.TITLE }),
        new docx.Paragraph({ text: "Method", heading: docx.HeadingLevel.HEADING_1 }),
        new docx.Paragraph("Ten readings were taken."),
        new docx.Paragraph({ text: "Results", heading: docx.HeadingLevel.HEADING_1 }),
        new docx.Table({ rows: [["Temperature", "Time"], ["20", "41"]].map((row) => new docx.TableRow({ children: row.map((cell) => new docx.TableCell({ children: [new docx.Paragraph(cell)] })) })) }),
        caption("Table", "mean times"),
      ],
    }],
  });
  const payload = new Uint8Array(await docx.Packer.toBuffer(document));
  return { payload, opened: await docxLens.open(payload) };
}

const edited = (content: unknown, ops: DocumentEditOp[]) => documentFromMarkdown(applyDocumentEdits(documentToMarkdown(content), ops), content);
const nodesOf = (content: unknown) => ((documentContentToProseMirrorJson(content) as PmNode).content ?? []) as PmNode[];
const wordsOf = (content: unknown) => documentChunks(content).map((chunk) => chunk.markdown);

async function saved(file: Awaited<ReturnType<typeof report>>, content: unknown) {
  const update = docxProjectionFromContent(content as never, file.opened.projection);
  const { output, unwritten } = await writeDocx({ payload: file.payload, opened: file.opened, ...update } as never);
  expect(unwritten).toEqual([]);
  return { output, xml: await (await JSZip.loadAsync(output)).file("word/document.xml")!.async("string"), projection: (await docxLens.open(output)).projection };
}

describe("a contents page the AI asks for", () => {
  it("is Word's own field listing the headings, and stays through later edits", async () => {
    const file = await report();
    const once = edited(file.opened.projection, [{ op: "insert", markdown: "[[toc]]\n\n[[page-break]]", before: "Method" }]);
    const field = nodesOf(once).find((node) => node.content?.[0]?.type === "wordField" && String((node.content[0].attrs!.native as { instruction: string }).instruction).startsWith("TOC"))!;
    expect((field.content![0]!.attrs!.native as { text: string }).text).toBe("Method\nResults");
    expect(nodesOf(once).filter((node) => node.content?.[0]?.text === "Contents")).toHaveLength(1);
    expect(wordsOf(once)).toContain("[[toc]]");
    const { xml } = await saved(file, once);
    expect(xml).toMatch(/TOC \\o/);
    const twice = edited(once, [{ op: "replace", find: "Ten readings", replace: "Twelve readings" }]);
    expect(nodesOf(twice).find((node) => node.attrs?.blockId === field.attrs?.blockId)).toEqual(field);
  });

  it("carries its page numbers in the file, on dots at the right-hand margin", async () => {
    const file = await report();
    const content = edited(file.opened.projection, [{ op: "insert", markdown: "[[toc]]", before: "Method" }]) as { tiptap: PmNode };
    const page = JSON.parse(JSON.stringify(content)) as typeof content;
    const place = page.tiptap.content!.find((node) => isOwnContents(node.content?.[0]?.attrs?.native))!;
    const native = place.content![0]!.attrs!.native as { fieldId: string };
    place.content![0]!.attrs!.native = wordTocField([{ title: "Method", level: 1, page: 1 }, { title: "Cups & water", level: 2, page: 1 }, { title: "Results", level: 1, page: 2 }], native.fieldId);
    const { xml, projection } = await saved(file, { ...page, blocks: documentBlocksFromJson(page.tiptap as never) });
    const paragraph = /<w:p(?: [^>]*)?>(?:(?!<\/w:p>).)*TOC (?:(?!<\/w:p>).)*<\/w:p>/u.exec(xml)![0];
    expect(paragraph).toMatch(/<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="\d{4,5}"\/><\/w:tabs>/);
    expect(paragraph.match(/<w:tab\/>/g)).toHaveLength(3);
    const again = nodesOf(projection).find((node) => node.content?.[0]?.type === "wordField")!.content![0]!.attrs!.native;
    expect(isOwnContents(again) && again.text).toBe("Method\t1\n\u2003Cups & water\t1\nResults\t2");
  });

  it("goes under a title that is there already, and brings one where there is none", () => {
    const own = documentFromMarkdown("# Contents\n\n[[toc]]\n\n# One\n\nWords.\n\n## Two\n\nMore.");
    expect(nodesOf(own).filter((node) => JSON.stringify(node.content).includes('"Contents"'))).toHaveLength(1);
    expect(JSON.stringify(own.tiptap)).toContain('"text":"One\\n\u2003Two"');
    const given = documentFromMarkdown("[[toc]]\n\n# One\n\nWords.");
    expect(nodesOf(given)[0]!.content![0]!.text).toBe("Contents");
    expect(documentToMarkdown(given)).toContain("[[toc]]\n\n# One");
  });
});

describe("what Spectra added, once it is in the file", () => {
  it("is no change of ours when Word changes the same place", async () => {
    const file = await report();
    const content = edited(file.opened.projection, [
      { op: "insert", markdown: "[[toc]]", before: "Method" },
      { op: "insert", markdown: "Rate is $r = \\\\frac{1}{t}$ here.\n\nTable 1: variables {.caption}", after: "Ten readings were taken." },
    ]);
    const update = docxProjectionFromContent(content as never, file.opened.projection);
    const { output, next } = await writeDocx({ payload: file.payload, opened: file.opened, ...update } as never);
    const base = (await docxLens.open(output)).projection;
    // The page keeps what it wrote, under the addresses the file gave it.
    const here = { ...update.projection, blocks: update.projection.blocks.map((block, index) => ({ ...base.blocks[index]!, inlineContent: block.inlineContent ?? base.blocks[index]!.inlineContent })) };
    expect(next.projection.blocks).toHaveLength(here.blocks.length);
    const fields = base.blocks.filter((block) => block.inlineContent?.some((item) => item.kind === "field"));
    expect(fields).toHaveLength(3);
    const word = { ...base, blocks: base.blocks.filter((block) => !fields.includes(block)) };
    const merged = mergeDocxProjections(base, here as never, word);
    expect(merged.conflicts).toEqual([]);
    expect(merged.spectraChanged).toEqual([]);
    expect(merged.projection.blocks.map((block) => block.id)).toEqual(word.blocks.map((block) => block.id));
  });
});

describe("captions in a Word file", () => {
  it("get Word's own number, and the ones after them move on", async () => {
    const file = await report();
    const before = wordsOf(file.opened.projection).at(-1)!;
    expect(before).toBe("Table 1: mean times {.caption}");
    const next = edited(file.opened.projection, [
      { op: "insert", markdown: "| Variable | How |\n| --- | --- |\n| pH | Buffer |\n\nTable 1: variables {.caption}", after: "Ten readings were taken." },
      { op: "insert", markdown: '```chart\n{"type":"column","categories":["20"],"series":[{"name":"Time","values":[41]}]}\n```\n\nFigure 1: mean times {.caption}', position: "end" },
    ]);
    expect(wordsOf(next).filter((words) => words.endsWith("{.caption}"))).toEqual(["Table 1: variables {.caption}", "Table 2: mean times {.caption}", "Figure 1: mean times {.caption}"]);
    const { xml, projection } = await saved(file, next);
    expect(xml.match(/SEQ (?:Table|Figure)/g)).toEqual(["SEQ Table", "SEQ Table", "SEQ Figure"]);
    expect(wordsOf(projection).filter((words) => words.endsWith("{.caption}"))).toHaveLength(3);
  });

  it("keep their number when their words change", async () => {
    const { opened } = await report();
    const next = edited(opened.projection, [{ op: "replace", find: "mean times", replace: "mean time to clear" }]);
    const last = nodesOf(next).at(-1)!;
    expect(last.content!.map((node) => node.type)).toEqual(["text", "wordField", "text"]);
    expect(wordsOf(next).at(-1)).toBe("Table 1: mean time to clear {.caption}");
  });

  it("are plain words in a Spectra document", () => {
    const content = documentFromMarkdown("| a |\n| --- |\n| 1 |\n\nTable 1: one {.caption}");
    expect(JSON.stringify(content.tiptap)).not.toContain("wordField");
  });
});

describe("a figure in a Word file", () => {
  const svg = '<svg viewBox="0 0 640 200"><text x="10" y="20">CO₂</text></svg>';

  it("is drawn as a picture in its place", async () => {
    const { opened } = await report();
    const next = edited(opened.projection, [{ op: "insert", markdown: `\`\`\`visual How it clears\n${svg}\n\`\`\``, after: "Ten readings were taken." }]);
    const drawn = await withFiguresDrawn(next, async ({ title, html }) => {
      expect([title, html]).toEqual(["How it clears", svg]);
      return { src: "/api/spectra/assets/content?assetId=a1", assetId: "a1", mediaType: "image/png", widthEmu: 5_731_510, heightEmu: 1_791_097 };
    });
    const picture = nodesOf(drawn).find((node) => node.content?.[0]?.type === "image")!;
    expect(picture.content![0]!.attrs).toMatchObject({ assetId: "a1", alt: "How it clears" });
    expect(wordsOf(drawn).find((words) => words.includes("picture"))).toMatch(/keep:\S+ picture: How it clears/);
  });

  it("says what to draw instead when it can't be a still picture", async () => {
    const { opened } = await report();
    const insert = (html: string) => () => edited(opened.projection, [{ op: "insert", markdown: `\`\`\`visual Panel\n${html}\n\`\`\``, position: "end" }]);
    expect(insert("<div>Two columns</div>")).toThrow(/The visual "Panel": In a Word file a figure is kept as a picture/);
    expect(insert('<svg viewBox="0 0 10 10"><script>go()</script></svg>')).toThrow(/show_widget/);
  });
});
