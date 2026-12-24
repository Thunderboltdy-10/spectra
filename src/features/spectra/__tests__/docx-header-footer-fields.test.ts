import { describe, expect, it } from "vitest";
import { Document } from "@ariadng/office/docx";
import * as docx from "docx";
import JSZip from "jszip";
import { docxProjectionFromContent } from "../lenses/document-projection";
import { docxLens } from "../lenses/docx-lens";
import { withUnwritten, writeDocx } from "../lenses/docx-save";

async function paged(headerLines: string[]) {
  const document = new docx.Document({
    sections: [{
      headers: {
        default: new docx.Header({
          children: headerLines.map((line, index) => new docx.Paragraph({
            alignment: index === 0 ? docx.AlignmentType.RIGHT : undefined,
            children: [new docx.TextRun({ text: line, bold: index === 0 })],
          })),
        }),
      },
      footers: {
        default: new docx.Footer({
          children: [new docx.Paragraph({ children: [new docx.TextRun("Page "), new docx.TextRun({ children: [docx.PageNumber.CURRENT] }), new docx.TextRun(" of the essay")] })],
        }),
      },
      children: [new docx.Paragraph("Body")],
    }],
  });
  return new Uint8Array(await docx.Packer.toBuffer(document));
}

async function part(bytes: Uint8Array, name: "header" | "footer") {
  const zip = await JSZip.loadAsync(bytes);
  const file = Object.keys(zip.files).find((path) => new RegExp(String.raw`^word/${name}\d*\.xml$`, "u").test(path))!;
  const xml = await zip.file(file)!.async("string");
  return (xml.match(/<w:p[ >][\s\S]*?<\/w:p>/gu) ?? []).map((paragraph) => ({
    text: [...paragraph.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/gu)].map((match) => match[1]).join(""),
    field: /fldChar|fldSimple/u.test(paragraph),
    right: paragraph.includes('<w:jc w:val="right"/>'),
    bold: /<w:b\/>|<w:b w:val="(?:true|1|on)"/u.test(paragraph),
  }));
}

describe("Word headers and footers keep their structure through edits", () => {
  it("changes one line of a header without duplicating or merging the others", async () => {
    const opened = await docxLens.open(await paged(["Candidate 001", "Extended essay"]));
    expect(opened.projection.pageSetup?.header).toBe("Candidate 001\nExtended essay");
    const output = await docxLens.mutate(opened.preservedCarry, { kind: "update-header-footer", slot: "header", text: "Candidate 001\nExtended essay in physics" });
    expect(await part(output, "header")).toEqual([
      { text: "Candidate 001", field: false, right: true, bold: true },
      { text: "Extended essay in physics", field: false, right: false, bold: false },
    ]);
    const reopened = await docxLens.open(output);
    expect(reopened.projection.pageSetup?.header).toBe("Candidate 001\nExtended essay in physics");
  });

  it("adds and removes header lines as paragraphs", async () => {
    const opened = await docxLens.open(await paged(["Candidate 001", "Extended essay"]));
    const added = await docxLens.mutate(opened.preservedCarry, { kind: "update-header-footer", slot: "header", text: "Candidate 001\nExtended essay\nMay 2027" });
    expect((await part(added, "header")).map((paragraph) => paragraph.text)).toEqual(["Candidate 001", "Extended essay", "May 2027"]);
    const removed = await docxLens.mutate((await docxLens.open(added)).preservedCarry, { kind: "update-header-footer", slot: "header", text: "Candidate 001" });
    expect(await part(removed, "header")).toEqual([{ text: "Candidate 001", field: false, right: true, bold: true }]);
  });

  it("edits the words around a page number and keeps the field", async () => {
    const opened = await docxLens.open(await paged(["Essay"]));
    const footer = opened.projection.pageSetup?.footer ?? "";
    expect(footer.startsWith("Page ")).toBe(true);
    const output = await docxLens.mutate(opened.preservedCarry, {
      kind: "update-header-footer", slot: "footer", text: footer.replace("of the essay", "of the extended essay"),
    });
    const [paragraph] = await part(output, "footer");
    expect(paragraph?.field).toBe(true);
    expect(paragraph?.text.startsWith("Page ")).toBe(true);
    expect(paragraph?.text.endsWith(" of the extended essay")).toBe(true);
    expect(paragraph?.text.match(/Page /gu)?.length).toBe(1);
  });

  it("lets words written over the page number take its place", async () => {
    const opened = await docxLens.open(await paged(["Essay"]));
    const output = await docxLens.mutate(opened.preservedCarry, { kind: "update-header-footer", slot: "footer", text: "Draft" });
    expect(await part(output, "footer")).toMatchObject([{ text: "Draft", field: false }]);
  });

  it("keeps the page number when the words on both sides of it change", async () => {
    const zip = await JSZip.loadAsync(await paged(["Essay"]));
    const file = Object.keys(zip.files).find((path) => /^word\/footer\d*\.xml$/u.test(path))!;
    const xml = await zip.file(file)!.async("string");
    // Word stores the number it last showed between "separate" and "end".
    zip.file(file, xml.replace(/(<w:fldChar w:fldCharType="separate"\/>)/u, "$1<w:t>7</w:t>"));
    const opened = await docxLens.open(await zip.generateAsync({ type: "uint8array" }));
    expect(opened.projection.pageSetup?.footer).toBe("Page 7 of the essay");
    const output = await docxLens.mutate(opened.preservedCarry, { kind: "update-header-footer", slot: "footer", text: "p. 7 of my essay" });
    expect(await part(output, "footer")).toMatchObject([{ text: "p. 7 of my essay", field: true }]);
  });

  /** A cover header as schools' templates have it: the subject at the left of a table, the candidate at the right. */
  async function tableHeader() {
    const cell = (paragraph: docx.Paragraph) => new docx.TableCell({ children: [paragraph] });
    return new Uint8Array(await docx.Packer.toBuffer(new docx.Document({ sections: [{
      headers: { default: new docx.Header({ children: [new docx.Table({ rows: [new docx.TableRow({ children: [
        cell(new docx.Paragraph("Physics EE")),
        cell(new docx.Paragraph({ alignment: docx.AlignmentType.RIGHT, children: [new docx.TextRun("Candidate number "), new docx.TextRun({ text: "0012", bold: true })] })),
      ] })] })] }) },
      children: [new docx.Paragraph("Body")],
    }] })));
  }

  /** A save the way the product makes one: written, read back and checked against what Spectra promised to keep. */
  async function save(header: string, body?: string) {
    const payload = await tableHeader();
    const opened = await docxLens.open(payload, "strict-native");
    const projection = {
      ...opened.projection,
      pageSetup: { ...opened.projection.pageSetup!, header },
      blocks: opened.projection.blocks.map((block) => body && block.text === "Body" ? { ...block, text: body, inlineContent: undefined } : block),
    };
    const update = docxProjectionFromContent(projection, opened.projection);
    return { projection: update.projection, ...await writeDocx({ payload, opened, ...update }) };
  }

  it("draws a header laid out in a table, and changes one of its cells", async () => {
    const opened = await docxLens.open(await tableHeader());
    expect(opened.projection.pageSetup?.header).toBe("Physics EE\nCandidate number 0012");
    expect(opened.projection.pageSetup?.chrome?.header).toBe("Physics EE\t\tCandidate number 0012");
    const output = await docxLens.mutate(opened.preservedCarry, { kind: "update-header-footer", slot: "header", text: "Physics EE\nCandidate number 0099" });
    expect(await part(output, "header")).toMatchObject([{ text: "Physics EE" }, { text: "Candidate number 0099", right: true, bold: true }]);
  });

  it("writes a table header back even when its lines were run together", async () => {
    const opened = await docxLens.open(await tableHeader());
    for (const [joined, candidate] of [["Physics EECandidate number 0012", "Candidate number 0012"], ["Physics EECandidate number 0099", "Candidate number 0099"]]) {
      const { output, next } = await save(joined!);
      expect((await part(output, "header")).map((paragraph) => paragraph.text)).toEqual(["Physics EE", candidate]);
      expect(next.projection.pageSetup?.header).toBe(`Physics EE\n${candidate}`);
    }
  });

  it("saves the rest of the document when Word's header can't hold the new words", async () => {
    const { output, next, unwritten, projection } = await save("Draft", "Body, rewritten");
    expect(next.projection.blocks.map((block) => block.text)).toContain("Body, rewritten");
    expect((await part(output, "header")).map((paragraph) => paragraph.text)).toEqual(["Physics EE", "Candidate number 0012"]);
    expect(unwritten).toMatchObject([{ regionId: "page:header", text: "Draft" }]);
    expect(withUnwritten(next.projection, projection, unwritten).pageSetup?.header).toBe("Draft");
  });

  it("writes a new header one paragraph per line", async () => {
    const document = new docx.Document({ sections: [{ children: [new docx.Paragraph("Body")] }] });
    const opened = await docxLens.open(new Uint8Array(await docx.Packer.toBuffer(document)));
    const output = await docxLens.mutate(opened.preservedCarry, { kind: "update-header-footer", slot: "header", text: "Name\nSubject" });
    expect((await part(output, "header")).map((paragraph) => paragraph.text)).toEqual(["Name", "Subject"]);
  });
});

it("gives a file its first header and footer", async () => {
  const source = Document.create();
  source.addParagraph("Body.");
  const payload = await source.save();
  const opened = await docxLens.open(payload, "strict-native");
  const output = await docxLens.mutate(opened.preservedCarry, { kind: "ai-edit", operations: [
    { kind: "update-header-footer", slot: "header", text: "Candidate 0042" },
    { kind: "update-header-footer", slot: "footer", text: "Physics EE" },
  ] });
  expect((await docxLens.open(output, "strict-native")).projection.pageSetup).toMatchObject({ header: "Candidate 0042", footer: "Physics EE" });
});
