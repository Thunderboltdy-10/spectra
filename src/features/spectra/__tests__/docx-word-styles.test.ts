// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import * as docx from "docx";
import JSZip from "jszip";
import { Editor } from "@tiptap/core";
import { docxLens } from "../lenses/docx-lens";
import {
  docxProjectionFromContent,
  documentBlocksFromJson,
  documentContentToProseMirrorJson,
  type DocumentJsonNode,
} from "../lenses/document-projection";
import { documentSchemaExtensions } from "../editor/document-extensions";
import { wordStyleSheet } from "../editor/word-style-sheet";

async function styledEssay() {
  const document = new docx.Document({
    styles: {
      default: { document: { run: { font: "Cambria", size: 24 }, paragraph: { spacing: { after: 160 } } } },
      paragraphStyles: [
        { id: "BodyText", name: "Body Text", basedOn: "Normal", next: "BodyText", run: { font: "Georgia", size: 22 }, paragraph: { spacing: { after: 240 }, indent: { firstLine: 360 } } },
        { id: "EssayTitle", name: "Title", basedOn: "Normal", next: "Normal", run: { size: 56, color: "1F3864" } },
      ],
    },
    sections: [{
      children: [
        new docx.Paragraph({ style: "EssayTitle", children: [new docx.TextRun("The light of the festival")] }),
        new docx.Paragraph({ style: "BodyText", children: [new docx.TextRun("Opening paragraph.")] }),
        new docx.Paragraph({ children: [new docx.TextRun("A plain paragraph.")] }),
      ],
    }],
  });
  return new Uint8Array(await docx.Packer.toBuffer(document));
}

const cleanup: Array<() => void> = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

describe("a Word document's own styles", () => {
  it("opens with a catalogue of its styles and marks each styled paragraph", async () => {
    const opened = await docxLens.open(await styledEssay());
    const styles = opened.projection.styles!;
    expect(styles.defaultStyleId).toBe("Normal");
    expect(styles.paragraph.Normal).toMatchObject({ fontFamily: "Cambria", fontSizePoints: 12, spacingAfterPoints: 8 });
    expect(styles.paragraph.BodyText).toMatchObject({ name: "Body Text", next: "BodyText", fontFamily: "Georgia", fontSizePoints: 11, spacingAfterPoints: 12, firstLineIndentPoints: 18 });
    expect(styles.paragraph.EssayTitle).toMatchObject({ role: "title", next: "Normal", fontSizePoints: 28, color: "1F3864" });
    const json = documentContentToProseMirrorJson(opened.projection) as DocumentJsonNode;
    expect(json.content?.map((node) => node.attrs?.styleId ?? null)).toEqual(["EssayTitle", "BodyText", null]);
  });

  it("writes nothing back for an untouched styled document", async () => {
    const opened = await docxLens.open(await styledEssay());
    const base = opened.projection;
    const json = documentContentToProseMirrorJson(base) as DocumentJsonNode;
    expect(docxProjectionFromContent({ ...base, tiptap: json, blocks: documentBlocksFromJson(json), nativeProjectionComplete: true }, base).operations).toEqual([]);
  });

  it("opens runs with only their own formatting and writes nothing for older content that spelled out the style's font", async () => {
    const opened = await docxLens.open(await styledEssay());
    const base = opened.projection;
    // Each run's font is its style's, so no run carries one.
    expect(base.blocks.flatMap((block) => block.inlineContent ?? []).some((item) => "format" in item && item.format?.fontFamily)).toBe(false);
    const json = documentContentToProseMirrorJson(base) as DocumentJsonNode;
    // Content stored before direct-only formats carried every run's resolved font and size.
    const resolved: Record<string, { fontFamily: string; fontSize: string }> = {
      EssayTitle: { fontFamily: "Cambria", fontSize: "28pt" },
      BodyText: { fontFamily: "Georgia", fontSize: "11pt" },
    };
    for (const node of json.content!) {
      const style = resolved[String(node.attrs?.styleId ?? "")] ?? { fontFamily: "Cambria", fontSize: "12pt" };
      for (const child of node.content ?? []) if (child.type === "text") child.marks = [{ type: "textStyle", attrs: style }];
    }
    expect(docxProjectionFromContent({ ...base, tiptap: json, blocks: documentBlocksFromJson(json), nativeProjectionComplete: true }, base).operations).toEqual([]);
  });

  it("writes a new paragraph in the style the writer continued", async () => {
    const opened = await docxLens.open(await styledEssay());
    const base = opened.projection;
    const json = documentContentToProseMirrorJson(base) as DocumentJsonNode;
    json.content!.splice(2, 0, { type: "paragraph", attrs: { styleId: "BodyText" }, content: [{ type: "text", text: "Second paragraph." }] });
    const { operations } = docxProjectionFromContent({ ...base, tiptap: json, blocks: documentBlocksFromJson(json), nativeProjectionComplete: true }, base);
    const output = await docxLens.mutate(opened.preservedCarry, { kind: "ai-edit", operations });
    const xml = await (await JSZip.loadAsync(output)).file("word/document.xml")!.async("string");
    const second = (xml.match(/<w:p[ >][\s\S]*?<\/w:p>/gu) ?? []).find((paragraph) => paragraph.includes("Second paragraph."));
    expect(second).toContain('<w:pStyle w:val="BodyText"/>');
    // Words typed in a styled paragraph carry no font of their own: the style decides.
    expect(second).not.toContain("w:rFonts");
  });

  it("draws the page from the catalogue", async () => {
    const opened = await docxLens.open(await styledEssay());
    const sheet = wordStyleSheet(opened.projection.styles, ".page .ProseMirror");
    expect(sheet).toContain('--prose-font: "Cambria", var(--word-font-caladea), serif');
    expect(sheet).toContain("--prose-size: 12pt");
    expect(sheet).toMatch(/p\[data-style="BodyText"\]\) \{[^}]*font-family: "Georgia", serif[^}]*margin-bottom: 12pt[^}]*text-indent: 18pt/u);
    expect(sheet).toMatch(/p\[data-style="EssayTitle"\]\) \{ color: #1F3864; \}/u);
  });

  it("spaces the page as Word does: the font's own line, single and no space where the paragraph says so, lists closed up", async () => {
    const word = new docx.Document({
      numbering: { config: [{ reference: "steps", levels: [{ level: 0, format: docx.LevelFormat.DECIMAL, text: "%1.", alignment: docx.AlignmentType.LEFT }] }] },
      styles: {
        default: { document: { run: { font: "Times New Roman", size: 24 }, paragraph: { spacing: { after: 160, line: 480 } } } },
        paragraphStyles: [
          { id: "Steps", name: "List Number", basedOn: "Normal", paragraph: { contextualSpacing: true } },
          { id: "ReportTitle", name: "Title", basedOn: "Normal", run: { font: "Calibri" }, paragraph: { border: { bottom: { style: docx.BorderStyle.SINGLE, size: 8, space: 4, color: "4F81BD" } } } },
        ],
      },
      sections: [{ children: [
        new docx.Paragraph({ style: "ReportTitle", text: "Serfdom" }),
        new docx.Paragraph({ text: "Double spaced." }),
        new docx.Paragraph({ text: "A quotation.", spacing: { line: 240, after: 0 } }),
        new docx.Paragraph({ style: "Steps", text: "First", numbering: { reference: "steps", level: 0 } }),
        new docx.Paragraph({ style: "Steps", text: "Second", numbering: { reference: "steps", level: 0 } }),
      ] }],
    });
    const opened = await docxLens.open(new Uint8Array(await docx.Packer.toBuffer(word)));
    const json = documentContentToProseMirrorJson(opened.projection) as DocumentJsonNode;
    expect(json.content![1]!.attrs).toMatchObject({ lineSpacing: 2, spacingAfter: 8 });
    expect(json.content![2]!.attrs).toMatchObject({ lineSpacing: 1, spacingAfter: 0 });
    const items = json.content![3]!.content!;
    expect(items.map((item) => item.content![0]!.attrs?.closeUp)).toEqual([true, true]);
    const sheet = wordStyleSheet(opened.projection.styles!, ".page");
    expect(sheet).toContain("--single-line: 1.1499");
    expect(sheet).toMatch(/ReportTitle[^}]*--single-line: 1\.2207/u);
    expect(sheet).toMatch(/ReportTitle[^}]*border-bottom: 1pt solid #4F81BD/u);
    // Drawn, and nothing of it is written back.
    const editor = new Editor({ extensions: documentSchemaExtensions(), content: json as never });
    cleanup.push(() => editor.destroy());
    expect(editor.getHTML()).toMatch(/margin-bottom: 0(pt|px)[^>]*>A quotation/u);
    const blocks = documentBlocksFromJson(editor.getJSON() as never);
    expect(docxProjectionFromContent({ ...opened.projection, tiptap: json, blocks, nativeProjectionComplete: true }, opened.projection).operations).toEqual([]);
    // "Single" chosen on a double-spaced page is a change, and Word gets it.
    editor.commands.setTextSelection(12);
    editor.commands.setParagraphLineSpacing(1);
    const single = docxProjectionFromContent({ ...opened.projection, blocks: documentBlocksFromJson(editor.getJSON() as never), nativeProjectionComplete: true }, opened.projection);
    const saved = await docxLens.open(new Uint8Array(await docxLens.mutate(opened.preservedCarry, { kind: "ai-edit", operations: single.operations })));
    expect(saved.projection.blocks[1]!.attrs?.paragraphFormat).toMatchObject({ lineSpacing: 1, spacingAfterPoints: 8 });
  });

  it("hangs a reference's first line back out of its own indent, and keeps Word's indent when chosen here", () => {
    const paragraph = (attrs: Record<string, unknown>) => ({ type: "paragraph", attrs, content: [{ type: "text", text: "Moon, D. (2001)" }] });
    const editor = new Editor({ extensions: documentSchemaExtensions(), content: { type: "doc", content: [paragraph({ firstLineIndent: -36, indentLevel: 1 }), paragraph({})] } });
    cleanup.push(() => editor.destroy());
    expect(editor.getHTML()).not.toContain("padding-left");
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 2);
    editor.commands.setParagraphFirstLine(-36);
    expect(editor.state.doc.child(1).attrs).toMatchObject({ firstLineIndent: -36, indentLevel: 1 });
    editor.commands.setParagraphFirstLine(0);
    expect(editor.state.doc.child(1).attrs).toMatchObject({ firstLineIndent: null, indentLevel: null });
  });

  it("gives the paragraph after a title the title's next style when the writer presses Enter at its end", async () => {
    const opened = await docxLens.open(await styledEssay());
    const element = document.createElement("div");
    document.body.appendChild(element);
    const editor = new Editor({ element, extensions: documentSchemaExtensions(), content: documentContentToProseMirrorJson(opened.projection) });
    cleanup.push(() => { editor.destroy(); element.remove(); });
    (editor.storage as unknown as Record<string, { nextStyle: Map<string, string | null> }>).spectraParagraphFrame!.nextStyle =
      new Map([["EssayTitle", null], ["BodyText", "BodyText"]]);
    const titleEnd = editor.state.doc.child(0).nodeSize - 1;
    editor.commands.setTextSelection(titleEnd);
    editor.view.someProp("handleKeyDown", (handler) => handler(editor.view, new KeyboardEvent("keydown", { key: "Enter" })));
    expect(editor.state.doc.child(1).attrs.styleId).toBeNull();
    expect(editor.state.doc.child(0).attrs.styleId).toBe("EssayTitle");
    // A body paragraph continues as body text.
    const bodyEnd = editor.state.doc.child(0).nodeSize + editor.state.doc.child(1).nodeSize + editor.state.doc.child(2).nodeSize - 1;
    editor.commands.setTextSelection(bodyEnd);
    editor.view.someProp("handleKeyDown", (handler) => handler(editor.view, new KeyboardEvent("keydown", { key: "Enter" })));
    expect(editor.state.doc.child(3).attrs.styleId).toBe("BodyText");
  });
});
