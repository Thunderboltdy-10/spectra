/* eslint-disable @typescript-eslint/no-explicit-any -- Docs requests are walked as the loose JSON they are on the wire. */
import { describe, expect, it } from "vitest";
import { documentToRegions, hintsFrom, regionsToDocument } from "../connectors/document-lens";
import { mergeRegions, type Region } from "../connectors/regions";
import {
  bodyRequests, docRegions, docsPalette, docsShape, flatten, identify, readDocument, type DocsTextStyle, type GoogleDocument,
} from "../connectors/google/docs-lens";

/*
 * A small Google Docs: paragraphs only, kept as characters with the paragraph
 * style on each newline, the way Docs indexes them. It applies the requests
 * the lens sends with Docs' rules for splitting, merging and bullets, so a
 * write can be checked by reading the result back.
 */

type Bullet = { kind: "bulleted" | "numbered" | "todo"; nesting: number };
type Char = { ch: string; style: DocsTextStyle; named?: string; bullet?: Bullet };

const PRESETS: Record<string, Bullet["kind"]> = {
  BULLET_DISC_CIRCLE_SQUARE: "bulleted", NUMBERED_DECIMAL_ALPHA_ROMAN: "numbered", BULLET_CHECKBOX: "todo",
};

class FakeDoc {
  chars: Char[] = [];
  revision = 1;
  constructor(paragraphs: Array<{ text: string; named?: string; bullet?: Bullet; style?: DocsTextStyle }>) {
    for (const paragraph of paragraphs) {
      for (const ch of paragraph.text) this.chars.push({ ch, style: { ...(paragraph.style ?? {}) } });
      this.chars.push({ ch: "\n", style: {}, named: paragraph.named ?? "NORMAL_TEXT", ...(paragraph.bullet ? { bullet: paragraph.bullet } : {}) });
    }
    if (!this.chars.length) this.chars.push({ ch: "\n", style: {}, named: "NORMAL_TEXT" });
  }
  /** Index of the newline closing the paragraph that holds document index `index`. */
  private paragraphEnd(index: number) {
    for (let at = Math.max(0, index - 1); at < this.chars.length; at += 1) if (this.chars[at]!.ch === "\n") return at;
    return this.chars.length - 1;
  }
  private paragraphsIn(start: number, end: number) {
    const out: number[] = [];
    for (let at = start - 1; at < this.chars.length; at += 1) {
      if (this.chars[at]!.ch !== "\n") continue;
      out.push(at);
      if (at >= end - 2) break;
    }
    return out;
  }
  apply(requests: Array<Record<string, any>>) {
    for (const request of requests) {
      const [kind, body] = Object.entries(request)[0]!;
      if (kind === "insertText") {
        const at = body.location.index - 1;
        const paragraph = this.chars[this.paragraphEnd(body.location.index)]!;
        const style = { ...(this.chars[at - 1]?.ch !== "\n" ? this.chars[at - 1]?.style : this.chars[at]?.style) ?? {} };
        const inserted = [...body.text as string].map((ch): Char =>
          ch === "\n" ? { ch, style: {}, named: paragraph.named, ...(paragraph.bullet ? { bullet: { ...paragraph.bullet } } : {}) } : { ch, style: { ...style } });
        this.chars.splice(at, 0, ...inserted);
      } else if (kind === "deleteContentRange") {
        const { startIndex, endIndex } = body.range;
        expect(endIndex).toBeLessThanOrEqual(this.chars.length); // never the body's last newline
        expect(endIndex).toBeGreaterThan(startIndex);
        const startsParagraph = startIndex === 1 || this.chars[startIndex - 2]?.ch === "\n";
        const first = this.chars[this.paragraphEnd(startIndex)]!;
        const removed = this.chars.splice(startIndex - 1, endIndex - startIndex);
        if (!startsParagraph && removed.some((char) => char.ch === "\n")) {
          // Paragraphs merged: the first one's style wins.
          const survivor = this.chars[this.paragraphEnd(startIndex)]!;
          survivor.named = first.named;
          survivor.bullet = first.bullet;
        }
      } else if (kind === "updateParagraphStyle") {
        for (const at of this.paragraphsIn(body.range.startIndex, body.range.endIndex))
          this.chars[at]!.named = body.paragraphStyle.namedStyleType;
      } else if (kind === "deleteParagraphBullets") {
        for (const at of this.paragraphsIn(body.range.startIndex, body.range.endIndex)) delete this.chars[at]!.bullet;
      } else if (kind === "createParagraphBullets") {
        const ends = this.paragraphsIn(body.range.startIndex, body.range.endIndex);
        for (const end of [...ends].reverse()) {
          let start = end;
          while (start > 0 && this.chars[start - 1]!.ch !== "\n") start -= 1;
          let tabs = 0;
          while (this.chars[start + tabs]?.ch === "\t") tabs += 1;
          this.chars.splice(start, tabs);
          this.chars[end - tabs]!.bullet = { kind: PRESETS[body.bulletPreset]!, nesting: tabs };
        }
      } else if (kind === "updateTextStyle") {
        const fields = String(body.fields).split(",");
        for (let at = body.range.startIndex - 1; at < body.range.endIndex - 1; at += 1) {
          const char = this.chars[at]!;
          for (const field of fields) {
            const value = (body.textStyle as Record<string, unknown>)[field];
            if (value === undefined) delete (char.style as Record<string, unknown>)[field];
            else (char.style as Record<string, unknown>)[field] = value;
          }
        }
      } else throw new Error(`unexpected request ${kind}`);
    }
    this.revision += 1;
  }
  read(): GoogleDocument {
    const content: NonNullable<GoogleDocument["body"]>["content"] = [{ endIndex: 1, sectionBreak: {} }];
    const lists: GoogleDocument["lists"] = {
      bulleted: { listProperties: { nestingLevels: Array.from({ length: 9 }, () => ({ glyphSymbol: "●" })) } },
      numbered: { listProperties: { nestingLevels: Array.from({ length: 9 }, () => ({ glyphType: "DECIMAL" })) } },
      todo: { listProperties: { nestingLevels: Array.from({ length: 9 }, () => ({})) } },
    };
    let start = 0;
    this.chars.forEach((char, at) => {
      if (char.ch !== "\n") return;
      const elements: Array<{ startIndex: number; endIndex: number; textRun: { content: string; textStyle: DocsTextStyle } }> = [];
      for (let index = start; index <= at; index += 1) {
        const piece = this.chars[index]!;
        const last = elements[elements.length - 1];
        if (last && JSON.stringify(last.textRun.textStyle) === JSON.stringify(piece.style)) {
          last.textRun.content += piece.ch;
          last.endIndex += 1;
        } else elements.push({ startIndex: index + 1, endIndex: index + 2, textRun: { content: piece.ch, textStyle: { ...piece.style } } });
      }
      content.push({
        startIndex: start + 1, endIndex: at + 2,
        paragraph: {
          elements, paragraphStyle: { namedStyleType: char.named ?? "NORMAL_TEXT" },
          ...(char.bullet ? { bullet: { listId: char.bullet.kind, nestingLevel: char.bullet.nesting } } : {}),
        },
      });
      start = at + 1;
    });
    return { documentId: "doc-test-1", revisionId: `r${this.revision}`, body: { content }, lists };
  }
}

const mediaUrl = (objectId: string) => `/media/${objectId}`;
const readRegions = (doc: FakeDoc, against: Region[]) => {
  const read = readDocument(doc.read(), { mediaUrl });
  const entries = identify(read, against);
  return { read, entries, regions: docRegions(entries) };
};
/** What the reader sees, without ids: type, depth, text and marks. */
const outline = (regions: Region[]) =>
  flatten(regions).map(({ region, depth }) => ({
    type: region.type, depth, ...(region.level ? { level: region.level } : {}),
    spans: (region.spans ?? []).map(({ text, ...marks }) => ({ text, ...marks })),
  }));

function write(doc: FakeDoc, base: Region[], target: Region[]) {
  const first = readRegions(doc, base);
  doc.apply(bodyRequests(first.read, first.entries, flatten(target)));
  return readRegions(doc, target);
}

const para = (id: string, text: string, extra: Partial<Region> = {}): Region => ({ id, type: "paragraph", spans: text ? [{ text }] : [], ...extra });

describe("Google Docs lens", () => {
  const start = () => new FakeDoc([
    { text: "Cells", named: "HEADING_1" },
    { text: "Cells are the unit of life." },
    { text: "Nucleus", bullet: { kind: "bulleted", nesting: 0 } },
    { text: "DNA", bullet: { kind: "bulleted", nesting: 1 } },
    { text: "Membrane", bullet: { kind: "bulleted", nesting: 0 } },
    { text: "Revise", bullet: { kind: "numbered", nesting: 0 } },
  ]);

  it("reads headings, paragraphs and nested lists, and hides Docs' trailing paragraph", () => {
    const { regions } = readRegions(start(), []);
    expect(outline(regions)).toEqual([
      { type: "heading", depth: 0, level: 1, spans: [{ text: "Cells" }] },
      { type: "paragraph", depth: 0, spans: [{ text: "Cells are the unit of life." }] },
      { type: "bulleted", depth: 0, spans: [{ text: "Nucleus" }] },
      { type: "bulleted", depth: 1, spans: [{ text: "DNA" }] },
      { type: "bulleted", depth: 0, spans: [{ text: "Membrane" }] },
      { type: "numbered", depth: 0, spans: [{ text: "Revise" }] },
    ]);
  });

  it("gives the same ids on every read and keeps ids across an edit", () => {
    const doc = start();
    const first = readRegions(doc, []).regions;
    const again = readRegions(doc, first).regions;
    expect(flatten(again).map(({ region }) => region.id)).toEqual(flatten(first).map(({ region }) => region.id));
    const edited = new FakeDoc([
      { text: "Cells", named: "HEADING_1" },
      { text: "Cells are the smallest unit of life." },
      { text: "Nucleus", bullet: { kind: "bulleted", nesting: 0 } },
      { text: "DNA", bullet: { kind: "bulleted", nesting: 1 } },
      { text: "Membrane", bullet: { kind: "bulleted", nesting: 0 } },
      { text: "Revise", bullet: { kind: "numbered", nesting: 0 } },
    ]);
    const next = readRegions(edited, first).regions;
    expect(flatten(next).map(({ region }) => region.id)).toEqual(flatten(first).map(({ region }) => region.id));
  });

  it("round-trips through a Spectra document without a change to send", () => {
    const { regions } = readRegions(start(), []);
    const doc = regionsToDocument(regions, docsPalette);
    const current = documentToRegions(doc, docsPalette, hintsFrom(regions, regions));
    const local = docsShape(current.regions, new Set(), current.sources as Map<string, unknown>);
    const merged = mergeRegions(regions, local, regions);
    expect(merged.localChanged).toBe(false);
    expect(merged.conflicts).toEqual([]);
  });

  it("writes edits, inserts and deletes so Docs reads back the target", () => {
    const doc = start();
    const base = readRegions(doc, []).regions;
    const [heading, intro, nucleus, membrane, revise] = [base[0]!, base[1]!, base[2]!, base[3]!, base[4]!];
    const target: Region[] = [
      { ...heading, spans: [{ text: "Animal cells" }] },
      para("new-1", "A first new paragraph."),
      { ...intro, spans: [{ text: "Cells are the " }, { text: "smallest", bold: true }, { text: " unit of life." }] },
      { ...nucleus, children: [{ ...nucleus.children![0]!, spans: [{ text: "DNA and RNA" }] }, { id: "new-2", type: "bulleted", spans: [{ text: "Nucleolus" }] }] },
      { id: membrane.id, type: "heading", level: 2, spans: [{ text: "Membrane" }] },
      para("new-3", "Closing words."),
    ];
    void revise;
    const after = write(doc, base, target);
    expect(outline(after.regions)).toEqual(outline(target));
  });

  it("deletes the last paragraph and the first one", () => {
    const doc = start();
    const base = readRegions(doc, []).regions;
    const target = base.slice(1, -1);
    const after = write(doc, base, target);
    expect(outline(after.regions)).toEqual(outline(target));
  });

  it("fills an empty doc", () => {
    const doc = new FakeDoc([]);
    const target: Region[] = [
      { id: "a1", type: "heading", level: 1, spans: [{ text: "Title" }] },
      para("a2", "Body text."),
      { id: "a3", type: "numbered", spans: [{ text: "One" }], children: [{ id: "a4", type: "numbered", spans: [{ text: "One.one" }] }] },
      { id: "a5", type: "numbered", spans: [{ text: "Two" }] },
    ];
    const after = write(doc, [], target);
    expect(outline(after.regions)).toEqual(outline(target));
  });

  it("changes a list item into a paragraph and back", () => {
    const doc = start();
    const base = readRegions(doc, []).regions;
    const target = base.map((region) => region.type === "numbered" ? para(region.id, "Revise") : region);
    expect(outline(write(doc, base, target).regions)).toEqual(outline(target));
    const again = readRegions(doc, target).regions;
    const back = again.map((region) => region.id === base[4]!.id ? { ...region, type: "numbered" as const } : region);
    expect(outline(write(doc, again, back).regions)).toEqual(outline(back));
  });
});

describe("documents exported from other apps", () => {
  const paragraph = (start: number, text: string, listId?: string, named = "NORMAL_TEXT") => ({
    startIndex: start, endIndex: start + text.length + 1,
    paragraph: {
      elements: [{ startIndex: start, endIndex: start + text.length + 1, textRun: { content: `${text}\n`, textStyle: {} } }],
      paragraphStyle: { namedStyleType: named },
      ...(listId ? { bullet: { listId, nestingLevel: 0 } } : {}),
    },
  });

  it("reads a list with only a start number as numbered, and one with nothing as a checklist", () => {
    const doc: GoogleDocument = {
      documentId: "exported", revisionId: "r1",
      body: { content: [{ endIndex: 1, sectionBreak: {} }, paragraph(1, "First", "plain"), paragraph(7, "Buy milk", "check")] },
      lists: {
        plain: { listProperties: { nestingLevels: [{ glyphType: "GLYPH_TYPE_UNSPECIFIED", startNumber: 1 }] } },
        check: { listProperties: { nestingLevels: [{ glyphType: "GLYPH_TYPE_UNSPECIFIED" }] } },
      },
    };
    const regions = docRegions(identify(readDocument(doc, { mediaUrl }), []));
    expect(flatten(regions).map(({ region }) => region.type)).toEqual(["numbered", "todo"]);
  });

  it("shows a heading deeper than three levels as level 3 and keeps its own level going back", () => {
    const deep: Region = { id: "h4", type: "heading", level: 4, spans: [{ text: "Detail" }] };
    const shown = regionsToDocument([deep], docsPalette);
    expect((shown.content?.[0]?.attrs as { level?: number }).level).toBe(3);
    const back = documentToRegions(shown, docsPalette, hintsFrom([deep]));
    expect(back.regions[0]).toMatchObject({ type: "heading", level: 4 });
  });
});
