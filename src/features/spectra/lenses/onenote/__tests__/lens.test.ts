import { createHash } from "node:crypto";
import { strFromU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { normalizeWhiteboardContent, whiteboardNodeText, type WhiteboardNode } from "../../../whiteboard/model";
import { inkContent } from "../../../whiteboard/ink";
import { openFamily, type OnenoteBoard } from "../board";
import { buildChangeSet } from "../changeset";
import { decodeIsf, encodeIsf, HIMETRIC_PER_POINT } from "../isf";
import { mergeBoards } from "../merge";
import { linesMarkdown, outlineLines, pageStyles, parseMarkdownLines } from "../outline";
import { readFamilyPackage } from "../package";
import { parseXml } from "../xml";

/*
 * Synthetic families only: nothing here comes from a real notebook. The
 * private notebooks are checked by scripts/onenote-private-check.ts, which
 * prints counts and never content.
 */

const ONE = "http://schemas.microsoft.com/office/onenote/2013/onenote";
const SPECTRA = "urn:spectra:onenote-package:1";
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function stroke(x0: number, y0: number, length: number, highlighter = false) {
  const steps = 12;
  return encodeIsf({
    x: Array.from({ length: steps + 1 }, (_, index) => (x0 + (length * index) / steps) * HIMETRIC_PER_POINT),
    y: Array.from({ length: steps + 1 }, (_, index) => (y0 + Math.sin(index / 2) * 4) * HIMETRIC_PER_POINT),
    color: highlighter ? "#ffff00" : "#1f1f1f",
    width: (highlighter ? 8 : 1.5) * HIMETRIC_PER_POINT,
    highlighter,
  });
}

function family(access: "read-write" | "read-only" = "read-write") {
  const ink = stroke(40, 200, 90);
  const inkSha = sha(ink);
  const page = (id: string, title: string, body: string) => `<?xml version="1.0"?>
<one:Page xmlns:one="${ONE}" xmlns:spectra="${SPECTRA}" ID="${id}" name="${title}">
  <one:QuickStyleDef index="0" name="PageTitle" fontColor="automatic" highlightColor="automatic" font="Calibri Light" fontSize="20.0" spaceBefore="0.0" spaceAfter="0.0"/>
  <one:QuickStyleDef index="1" name="p" fontColor="automatic" highlightColor="automatic" font="Calibri" fontSize="11.0" spaceBefore="0.0" spaceAfter="0.0"/>
  <one:Title><one:OE quickStyleIndex="0"><one:T><![CDATA[${title}]]></one:T></one:OE></one:Title>
  ${body}
</one:Page>`;
  const first = page(
    "{P1}{1}{B0}",
    "Cells",
    `<one:Outline objectID="{O1}{1}{B0}">
    <one:Position x="36.0" y="86.0" z="0"/><one:Size width="320.0" height="40.0"/>
    <one:OEChildren>
      <one:OE objectID="{E1}{1}{B0}" quickStyleIndex="1"><one:T><![CDATA[Cells are the unit of life]]></one:T></one:OE>
      <one:OE objectID="{E2}{1}{B0}" quickStyleIndex="1"><one:List><one:Bullet bullet="2" fontSize="11.0"/></one:List><one:T><![CDATA[Nucleus]]></one:T></one:OE>
    </one:OEChildren>
  </one:Outline>
  <one:InkDrawing objectID="{K1}{1}{B0}"><one:Position x="40.0" y="200.0" z="1"/><one:Size width="90.0" height="8.0"/><one:Data><spectra:Blob sha256="${inkSha}" size="${ink.length}"/></one:Data></one:InkDrawing>`,
  );
  const second = page(
    "{P2}{1}{B0}",
    "Mitosis",
    `<one:Outline objectID="{O2}{1}{B0}"><one:Position x="36.0" y="86.0" z="0"/><one:Size width="320.0" height="20.0"/>
    <one:OEChildren><one:OE objectID="{E3}{1}{B0}" quickStyleIndex="1"><one:T><![CDATA[Prophase comes first]]></one:T></one:OE></one:OEChildren></one:Outline>`,
  );
  const encoder = new TextEncoder();
  const manifest = {
    package: "spectra.onenote-family",
    version: 1,
    schema: "xs2013",
    complete: true,
    access,
    title: "Cells",
    pages: [
      { entry: "pages/000.xml", level: 1, title: "Cells" },
      { entry: "pages/001.xml", level: 2, title: "Mitosis" },
    ],
    blobs: [{ sha256: inkSha, size: ink.length, kind: "ink", format: "isf" }],
  };
  const bytes = zipSync({
    "manifest.json": encoder.encode(JSON.stringify(manifest)),
    "pages/000.xml": encoder.encode(first),
    "pages/001.xml": encoder.encode(second),
    [`blobs/${inkSha}`]: ink,
  });
  const pkg = readFamilyPackage(bytes);
  return { pkg, opened: openFamily(pkg) };
}

function changeSet(bytes: Uint8Array) {
  const entries = unzipSync(bytes);
  const manifest = JSON.parse(strFromU8(entries["changeset.json"]!)) as { baseRevision: string; steps: Array<{ kind: string; entry?: string; objectId?: string }> };
  return { manifest, xml: (entry: string) => strFromU8(entries[entry]!) };
}

const whiteboardText = (node: WhiteboardNode) => whiteboardNodeText(node).trim();

const edit = (board: OnenoteBoard, recipe: (nodes: WhiteboardNode[]) => void) => {
  const copy = normalizeWhiteboardContent(structuredClone(board)) as OnenoteBoard;
  recipe(copy.nodes);
  return copy;
};

describe("OneNote lens (synthetic families)", () => {
  it("opens a family as a board: pages, an outline as text, ink as a drawing", () => {
    const { opened } = family();
    expect(opened.readOnly).toBe(false);
    expect(opened.content.pages.map((page) => page.name)).toEqual(["Cells", "Mitosis"]);
    expect(opened.content.pages[1]!.level).toBe(2);
    expect(opened.content.pages[0]!.level).toBeUndefined();
    const [text, drawing] = opened.content.nodes;
    expect(text!.type).toBe("text");
    expect((text!.content as { text: string }).text).toBe("Cells are the unit of life\n- Nucleus");
    expect(text!.x).toBeCloseTo(36 * (4 / 3), 3);
    expect(drawing!.type).toBe("drawing");
    expect(inkContent(drawing!.content).strokes).toHaveLength(1);
    expect(opened.stats).toMatchObject({ pages: 2, outlines: 2, strokes: 1 });
    // No device-local id reaches a board id.
    expect(JSON.stringify(opened.content)).not.toMatch(/\{P1\}|\{O1\}|\{K1\}/);
  });

  it("writes nothing back when nothing changed, and merges an untouched board to itself", async () => {
    const { pkg, opened } = family();
    const same = normalizeWhiteboardContent(structuredClone(opened.content)) as OnenoteBoard;
    expect(await buildChangeSet(pkg, "base", opened, same, { expectedDigest: "d" })).toBeUndefined();
    const merged = mergeBoards(opened.content, opened.content, opened.content).content;
    expect(JSON.stringify(normalizeWhiteboardContent(merged))).toBe(JSON.stringify(same));
  });

  it("sends a text edit as one guarded page update", async () => {
    const { pkg, opened } = family();
    const target = edit(opened.content, (nodes) => {
      const text = nodes.find((node) => node.type === "text")!;
      text.content = { text: "Cells are the unit of life\n- Nucleus\n- Ribosomes" };
    });
    const built = (await buildChangeSet(pkg, "base-sha", opened, target, { expectedDigest: "digest" }))!;
    expect(built.summary).toMatchObject({ outlines: 1, pagesCreated: 0, pagesDeleted: 0 });
    const { manifest, xml } = changeSet(built.bytes);
    expect(manifest.baseRevision).toBe("base-sha");
    const update = manifest.steps.find((step) => step.kind === "update")!;
    const page = parseXml(xml(update.entry!));
    expect(page.name).toBe("one:Page");
    expect(page.attrs.ID).toBe("$PAGE");
    expect(xml(update.entry!)).toContain("Ribosomes");
    expect(xml(update.entry!)).not.toMatch(/one:(Notebook|Section|SectionGroup)\b/);
    // The same edit always makes the same bytes.
    expect(sha((await buildChangeSet(pkg, "base-sha", opened, target, { expectedDigest: "digest" }))!.bytes)).toBe(sha(built.bytes));
  });

  it("deletes a removed line by name, besides leaving it out of the update", async () => {
    const { pkg, opened } = family();
    const target = edit(opened.content, (nodes) => {
      const text = nodes.find((node) => node.type === "text")!;
      text.content = { text: "Cells are the unit of life" };
    });
    const built = (await buildChangeSet(pkg, "base", opened, target, { expectedDigest: "d" }))!;
    const { manifest, xml } = changeSet(built.bytes);
    const update = manifest.steps.find((step) => step.kind === "update")!;
    expect(xml(update.entry!)).not.toContain("Nucleus");
    expect(xml(update.entry!)).toContain("{E1}{1}{B0}");
    expect(manifest.steps.filter((step) => step.kind === "delete").map((step) => step.objectId)).toEqual(["{E2}{1}{B0}"]);
  });

  it("creates a subpage and new ink, and never writes to a read-only family", async () => {
    const { pkg, opened } = family();
    const target = normalizeWhiteboardContent(structuredClone(opened.content)) as OnenoteBoard;
    target.pages.push({ id: "page-new", name: "Practice", level: 2 });
    target.layers.push({ id: "layer-new", pageId: "page-new", name: "Layer 1", visible: true, locked: false });
    target.nodes.push({
      id: "notes", type: "text", pageId: "page-new", layerId: "layer-new", x: 48, y: 120, width: 300, height: 40, rotation: 0, zIndex: 1,
      content: { text: "What happens in prophase?" },
    });
    const built = (await buildChangeSet(pkg, "base", opened, target, { expectedDigest: "d" }))!;
    expect(built.summary.pagesCreated).toBe(1);
    expect(changeSet(built.bytes).manifest.steps.map((step) => step.kind)).toContain("create-page");

    const readOnly = family("read-only");
    expect(readOnly.opened.content.layers.filter((layer) => layer.origin === "native").every((layer) => layer.locked)).toBe(true);
    expect(readOnly.opened.content.layers.some((layer) => layer.name === "My notes" && !layer.locked)).toBe(true);
    const mine = edit(readOnly.opened.content, (nodes) => nodes.push({ ...target.nodes.at(-1)!, pageId: readOnly.opened.content.pages[0]!.id }));
    expect(await buildChangeSet(readOnly.pkg, "base", readOnly.opened, mine, { expectedDigest: "d" })).toBeUndefined();
  });

  it("keeps both sides of a three-way merge: their text, our moved ink", () => {
    const { opened } = family();
    const ours = edit(opened.content, (nodes) => {
      const drawing = nodes.find((node) => node.type === "drawing")!;
      drawing.x += 40;
    });
    const theirs = edit(opened.content, (nodes) => {
      const text = nodes.find((node) => node.type === "text")!;
      text.content = { text: "Cells are the smallest unit of life\n- Nucleus" };
    });
    const merged = mergeBoards(opened.content, ours, theirs).content;
    const drawing = merged.nodes.find((node) => node.type === "drawing")!;
    const text = merged.nodes.find((node) => node.type === "text")!;
    expect(drawing.x).toBeCloseTo(opened.content.nodes.find((node) => node.type === "drawing")!.x + 40, 3);
    expect((text.content as { text: string }).text).toMatch(/smallest/);
  });

  it("merges an object's content key by key: their new picture, our words", () => {
    const { opened } = family();
    const ours = edit(opened.content, (nodes) => {
      const text = nodes.find((node) => node.type === "text")!;
      text.content = { ...(text.content as object), text: "Ours", fontWeight: 600 };
    });
    const theirs = edit(opened.content, (nodes) => {
      const text = nodes.find((node) => node.type === "text")!;
      text.content = { ...(text.content as object), text: "Theirs", nativeBlob: "sha-new" };
    });
    const merged = mergeBoards(opened.content, ours, theirs).content;
    const content = merged.nodes.find((node) => node.type === "text")!.content as Record<string, unknown>;
    expect(content).toMatchObject({ text: "Ours", fontWeight: 600, nativeBlob: "sha-new" });
  });

  it("drops OneNote's copy of an object Spectra wrote and removed before taking that copy in", async () => {
    const { pkg, opened } = family();
    const written = edit(opened.content, (nodes) => {
      const text = nodes.find((node) => node.type === "text")!;
      nodes.push({ ...text, id: "mine", provenance: undefined, x: 400, y: 300, content: { text: "Spectra sync check" } });
    });
    // What OneNote reads back: the same words under its own id.
    const readback = edit(written, (nodes) => {
      const mine = nodes.find((node) => node.id === "mine")!;
      mine.id = "on_written";
      mine.provenance = { source: "onenote", sourceId: "written" };
    });
    const removed = edit(written, (nodes) => {
      nodes.splice(nodes.findIndex((node) => node.id === "mine"), 1);
    });
    const merged = mergeBoards(written, removed, readback, true);
    expect(merged.content.nodes.some((node) => whiteboardText(node) === "Spectra sync check")).toBe(false);
    expect(merged.theirsChanged).not.toContain("on_written");
    // Kept in Spectra it is OneNote's object from then on, written in place.
    const kept = mergeBoards(written, written, readback, true).content;
    expect(kept.nodes.filter((node) => whiteboardText(node) === "Spectra sync check")).toHaveLength(1);
    expect(kept.nodes.find((node) => whiteboardText(node) === "Spectra sync check")!.id).toBe("mine");
    expect(pkg).toBeTruthy();
  });

  it("drops OneNote's copy of a stroke Spectra drew and erased before taking that copy in", () => {
    const { opened } = family();
    const strokes = (board: OnenoteBoard) => inkContent(board.nodes.find((node) => node.type === "drawing")!.content).strokes;
    const withStroke = (board: OnenoteBoard, extra: (first: ReturnType<typeof strokes>[number]) => object) => edit(board, (nodes) => {
      const drawing = nodes.find((node) => node.type === "drawing")!;
      const ink = inkContent(drawing.content);
      drawing.content = { ...ink, strokes: [...ink.strokes, { ...ink.strokes[0]!, n: undefined, id: "mine", ...extra(ink.strokes[0]!) }] };
    });
    const written = withStroke(opened.content, () => ({}));
    const readback = edit(written, (nodes) => {
      const drawing = nodes.find((node) => node.type === "drawing")!;
      const ink = inkContent(drawing.content);
      drawing.content = { ...ink, strokes: ink.strokes.map((one) => one.id === "mine" ? { ...one, id: "on_mine", n: "0123456789abcdef" } : one) };
    });
    expect(strokes(written)).toHaveLength(2);
    expect(strokes(mergeBoards(written, opened.content, readback, true).content)).toHaveLength(1);
    expect(strokes(mergeBoards(written, written, readback, true).content)).toEqual([
      expect.anything(), expect.objectContaining({ id: "mine", n: "0123456789abcdef" }),
    ]);
  });

  it("round-trips outline Markdown and ink", () => {
    const outline = parseXml(`<one:Outline xmlns:one="${ONE}" objectID="{O}"><one:OEChildren>
      <one:OE><one:T><![CDATA[<span style='font-weight:bold'>Key</span> idea]]></one:T></one:OE>
      <one:OE><one:List><one:Number numberSequence="0" numberFormat="##." fontSize="11.0" text="1."/></one:List><one:T><![CDATA[First]]></one:T></one:OE>
    </one:OEChildren></one:Outline>`);
    const markdown = linesMarkdown(outlineLines(outline, pageStyles(parseXml(`<one:Page xmlns:one="${ONE}"/>`))));
    expect(markdown).toBe("**Key** idea\n1. First");
    expect(linesMarkdown(parseMarkdownLines(markdown))).toBe(markdown);

    const [decoded] = decodeIsf(stroke(10, 20, 50, true));
    expect(decoded!.attrs.highlighter).toBe(true);
    expect(decoded!.x[0]).toBeCloseTo(10 * HIMETRIC_PER_POINT, -1);
    expect(decoded!.x.length).toBe(13);
  });
});
