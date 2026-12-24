import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { documentCopyLook, exportDocxCopy } from "../lenses/docx-adapter";
import { docxLens } from "../lenses/docx-lens";
import { SPECTRA_DOCUMENT_LOOKS, spectraLookCatalogue } from "../lenses/spectra-word-styles";
import { documentBlocksFromJson, documentContentToProseMirrorJson, docxProjectionFromContent } from "../lenses/document-projection";
import { wordStyleOptions } from "../editor/word-style-options";
import { wordStyleSheet } from "../editor/word-style-sheet";

const essay = {
  type: "doc",
  content: [
    { type: "paragraph", attrs: { styleId: "Title" }, content: [{ type: "text", text: "Light and leaves" }] },
    { type: "paragraph", attrs: { styleId: "Subtitle" }, content: [{ type: "text", text: "A biology essay" }] },
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Introduction" }] },
    { type: "paragraph", content: [{ type: "text", text: "Plants make sugar from light." }] },
    { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "Light is life." }] }] },
    { type: "paragraph", attrs: { styleId: "Caption" }, content: [{ type: "text", text: "Figure 1: a leaf" }] },
  ],
};

describe("a document made in Spectra, in Word", () => {
  it("writes its look as real Word styles that reopen as the same look", async () => {
    const { bytes } = await exportDocxCopy(essay, { styles: spectraLookCatalogue("essay") });
    const reopened = await docxLens.open(bytes);
    const styles = reopened.projection.styles!;
    expect(reopened.projection.blocks.map((block) => block.attrs?.styleId ?? null)).toEqual(["Title", "Subtitle", "Heading1", null, "Quote", "Caption"]);
    for (const id of ["Normal", "Title", "Heading1", "Caption"] as const) {
      const wanted = SPECTRA_DOCUMENT_LOOKS.essay.paragraph[id]!;
      expect(styles.paragraph[id]).toMatchObject({ fontFamily: wanted.fontFamily, fontSizePoints: wanted.fontSizePoints });
    }
    expect(styles.paragraph.Title).toMatchObject({ role: "title", bold: true, alignment: "center" });
    expect(styles.paragraph.Heading1?.role).toBe("heading1");
    expect(styles.paragraph.Quote).toMatchObject({ role: "quote", italic: true, indentLeftPoints: 36 });
    const xml = await (await JSZip.loadAsync(bytes)).file("word/styles.xml")!.async("string");
    expect(xml.match(/w:default="1"/g)).toHaveLength(1);
    // The menu of the reopened file offers the same styles in the same order.
    expect(wordStyleOptions(styles).slice(0, 6).map((option) => option.label)).toEqual(["Normal", "Title", "Subtitle", "Heading 1", "Heading 2", "Heading 3"]);
  });

  it("keeps the plain copy unchanged when the document has no look", async () => {
    const { bytes } = await exportDocxCopy(essay);
    const reopened = await docxLens.open(bytes);
    expect(reopened.projection.blocks[0]!.attrs?.styleId ?? null).toBe(null);
    expect(reopened.projection.blocks[2]!.attrs?.styleId).toBe("Heading1");
  });

  it("reads the same in Word as on its page: spaced paragraphs, bold table headings, close cells, whole rows", async () => {
    const cell = (type: string, text: string, textAlign?: string) => ({ type, content: [{ type: "paragraph", ...(textAlign ? { attrs: { textAlign } } : {}), content: [{ type: "text", text }] }] });
    const page = { type: "doc", content: [...essay.content, { type: "table", content: [
      { type: "tableRow", content: [cell("tableHeader", "Distance"), cell("tableHeader", "Bubbles", "right")] },
      { type: "tableRow", content: [cell("tableCell", "10"), cell("tableCell", "49", "right")] },
    ] }] };
    const zip = await JSZip.loadAsync((await exportDocxCopy(page, { styles: spectraLookCatalogue("essay") })).bytes);
    const [styles, body, settings] = await Promise.all(["styles", "document", "settings"].map((name) => zip.file(`word/${name}.xml`)!.async("string")));
    // The body's spacing stands in the defaults, where a table's style can close it up.
    expect(styles).toMatch(/<w:pPrDefault[^>]*><w:pPr><w:spacing w:after="160" w:line="360" w:lineRule="auto"\/>/u);
    expect(/w:styleId="Normal">.*?<\/w:style>/u.exec(styles!)![0]).not.toContain("w:spacing");
    expect(body).toContain('<w:tblStyle w:val="SpectraTableGrid"/>');
    expect(/w:styleId="SpectraTableGrid">.*?<\/w:style>/u.exec(styles!)![0]).toContain('<w:tblStylePr w:type="firstRow"><w:rPr><w:b/>');
    expect(body!.match(/<w:cantSplit\/>/gu)).toHaveLength(2);
    expect(body!.match(/<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"\/>(?:<w:jc w:val="right"\/>)?<\/w:pPr>/gu)).toHaveLength(4);
    // Not "Compatibility Mode".
    expect(settings).toContain('w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"');
    // A page nobody chose a look for has its paragraphs apart too.
    const plain = await JSZip.loadAsync((await exportDocxCopy(essay)).bytes);
    expect(await plain.file("word/styles.xml")!.async("string")).toMatch(/<w:pPrDefault[^>]*><w:pPr><w:spacing w:after="160"/u);
  });

  it("a centred or hanging paragraph keeps the space its style gives it, in a copy and in a linked file", async () => {
    const line = (text: string, attrs: Record<string, unknown> = {}) => ({ type: "paragraph", attrs, content: [{ type: "text", text }] });
    const shapes = [line("Centred", { blockId: "new-1", textAlign: "center" }), line("Clark, M.", { blockId: "new-2", firstLineIndent: -36, indentLevel: 1 }), line("Tight", { blockId: "new-3", textAlign: "center", spacingAfter: 0, lineSpacing: 1 })];
    const spacing = async (bytes: Uint8Array, text: string) => {
      const body = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string");
      return /<w:spacing[^>]*>/u.exec(body.split("<w:p ").concat(body.split("<w:p>")).find((part) => part.includes(`>${text}<`) && part.length < 900) ?? "")?.[0] ?? null;
    };
    const copy = (await exportDocxCopy({ type: "doc", content: [line("Body"), ...shapes] }, { styles: spectraLookCatalogue("essay") })).bytes;
    expect(await spacing(copy, "Centred")).toBeNull();
    expect(await spacing(copy, "Clark, M.")).toBeNull();
    expect(await spacing(copy, "Tight")).toContain('w:after="0"');

    const linked = await docxLens.open((await exportDocxCopy({ type: "doc", content: [line("Body")] }, { styles: spectraLookCatalogue("essay") })).bytes);
    const page = documentContentToProseMirrorJson(linked.projection) as { type: "doc"; content: unknown[] };
    const save = async (from: typeof linked, content: unknown[]) => {
      const { projection } = docxProjectionFromContent({ ...from.projection, tiptap: { type: "doc", content }, blocks: documentBlocksFromJson({ type: "doc", content } as never) }, from.projection);
      const bytes = await docxLens.materialize({ carry: from.preservedCarry, projection });
      return { bytes, opened: await docxLens.open(bytes) };
    };
    const first = await save(linked, [...page.content, ...shapes]);
    expect(await spacing(first.bytes, "Centred")).toBeNull();
    expect(await spacing(first.bytes, "Clark, M.")).toBeNull();
    expect(await spacing(first.bytes, "Tight")).toContain('w:after="0"');
    // The page still says nothing of the space when the line is changed next: the file keeps its own.
    const id = first.opened.projection.blocks.find((block) => block.text === "Centred")!.id;
    const again = (documentContentToProseMirrorJson(first.opened.projection) as { content: { attrs?: Record<string, unknown> }[] }).content
      .map((node) => node.attrs?.blockId === id ? line("Centred", { blockId: id, textAlign: "right" }) : node);
    const second = await save(first.opened, again);
    expect(await spacing(second.bytes, "Centred")).toBeNull();
    expect(second.opened.projection.blocks.find((block) => block.id === id)!.attrs?.paragraphFormat).toMatchObject({ alignment: "right", spacingAfterPoints: 8, lineSpacing: 1.5 });
  });

  it("draws a quote on the page as its file has it, unless the file is Word's own", () => {
    const look = spectraLookCatalogue("essay");
    expect(wordStyleSheet(look, ".page", { ownQuotes: true })).toMatch(/:where\(blockquote\) > :where\(p\) \{ font-style: italic;[^}]*margin-left: 36pt/u);
    expect(wordStyleSheet(look, ".page")).not.toContain("blockquote");
  });

  it("is told the page's paper and styles wherever a copy is made", () => {
    expect(documentCopyLook({ styles: spectraLookCatalogue("notes"), pageSetup: { size: "a4", orientation: "landscape", header: "Biology", columns: 9, extra: 1 } }))
      .toMatchObject({ pageSetup: { size: "a4", orientation: "landscape", header: "Biology", columns: 3 }, styles: { defaultStyleId: "Normal" } });
    expect(documentCopyLook(undefined)).toEqual({ pageSetup: {} });
  });

  it("knows only its own looks", () => {
    expect(spectraLookCatalogue("brochure")).toBeUndefined();
    expect(spectraLookCatalogue("notes")).not.toBe(SPECTRA_DOCUMENT_LOOKS.notes);
  });
});
