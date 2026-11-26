import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { boundsOf, inkContent, inkNodeFrame, packInto, strokeToBoard, type InkPoints } from "../../../whiteboard/ink";
import { normalizeWhiteboardContent, whiteboardNodeText, type WhiteboardNode } from "../../../whiteboard/model";
import { openFamily, PX_PER_PT, type OnenoteBoard } from "../board";
import { buildChangeSet } from "../changeset";
import { encodeIsf, HIMETRIC_PER_POINT } from "../isf";
import { mergeBoards } from "../merge";
import { readFamilyPackage } from "../package";

/*
 * Working on one page in Spectra and in OneNote by turns: ink moved on one
 * side before the other has heard of it, a copy left open and out of date,
 * the same thing changed on both. Nothing may come twice, go missing or go
 * back to where it was.
 */

const ONE = "http://schemas.microsoft.com/office/onenote/2013/onenote";
const SPECTRA = "urn:spectra:onenote-package:1";
const INK = "#1f1f1f";
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** A word-like scribble, in points on the page. Every seed is another word. */
function scribble(seed: number, x0: number, y0: number) {
  const x: number[] = [], y: number[] = [];
  for (let step = 0; step <= 40; step += 1) {
    x.push(x0 + step * 1.4 + Math.sin(step * 0.9 + seed * 1.7) * 3);
    y.push(y0 + Math.sin(step * (0.5 + (seed % 5) * 0.12) + seed) * (5 + (seed % 3)) + Math.cos(step * 1.3 + seed * 2.1) * 2);
  }
  return { x, y };
}

type NativeInk = { id: string; seed: number; x: number; y: number };
type NativeNote = { id: string; text: string; x?: number; y?: number };

function family(inks: NativeInk[], notes: NativeNote[]) {
  const blobs = new Map<string, Uint8Array>();
  const ink = inks.map(({ id, seed, x, y }) => {
    const line = scribble(seed, x, y);
    const bytes = encodeIsf({ x: line.x.map((v) => v * HIMETRIC_PER_POINT), y: line.y.map((v) => v * HIMETRIC_PER_POINT), color: INK, width: 1.5 * HIMETRIC_PER_POINT });
    const key = sha(bytes);
    blobs.set(key, bytes);
    const left = Math.min(...line.x), top = Math.min(...line.y);
    return `<one:InkDrawing objectID="{${id}}{1}{B0}"><one:Position x="${left}" y="${top}" z="1"/><one:Size width="${Math.max(...line.x) - left}" height="${Math.max(...line.y) - top}"/><one:Data><spectra:Blob sha256="${key}" size="${bytes.length}"/></one:Data></one:InkDrawing>`;
  });
  const outlines = notes.map(({ id, text, x = 36, y = 86 }) => `<one:Outline objectID="{${id}}{1}{B0}"><one:Position x="${x}" y="${y}" z="0"/><one:Size width="320" height="20"/><one:OEChildren>${text.split("\n").map((line, index) => `<one:OE objectID="{${id}${index}}{1}{B0}" quickStyleIndex="1"><one:T><![CDATA[${line}]]></one:T></one:OE>`).join("")}</one:OEChildren></one:Outline>`);
  const xml = `<?xml version="1.0"?><one:Page xmlns:one="${ONE}" xmlns:spectra="${SPECTRA}" ID="{P1}{1}{B0}" name="Waves">
    <one:QuickStyleDef index="0" name="PageTitle" fontColor="automatic" highlightColor="automatic" font="Calibri Light" fontSize="20.0" spaceBefore="0.0" spaceAfter="0.0"/>
    <one:QuickStyleDef index="1" name="p" fontColor="automatic" highlightColor="automatic" font="Calibri" fontSize="11.0" spaceBefore="0.0" spaceAfter="0.0"/>
    <one:Title><one:OE quickStyleIndex="0"><one:T><![CDATA[Waves]]></one:T></one:OE></one:Title>${outlines.join("")}${ink.join("")}</one:Page>`;
  const encoder = new TextEncoder();
  const pkg = readFamilyPackage(zipSync({
    "manifest.json": encoder.encode(JSON.stringify({
      package: "spectra.onenote-family", version: 1, schema: "xs2013", complete: true, access: "read-write", title: "Waves",
      pages: [{ entry: "pages/000.xml", level: 1, title: "Waves" }],
      blobs: [...blobs].map(([key, bytes]) => ({ sha256: key, size: bytes.length, kind: "ink", format: "isf" })),
    })),
    "pages/000.xml": encoder.encode(xml),
    ...Object.fromEntries([...blobs].map(([key, bytes]) => [`blobs/${key}`, bytes])),
  }));
  return { pkg, opened: openFamily(pkg) };
}

const copy = (board: OnenoteBoard) => normalizeWhiteboardContent(structuredClone(board)) as OnenoteBoard;
const edit = (board: OnenoteBoard, recipe: (nodes: WhiteboardNode[], board: OnenoteBoard) => void) => {
  const next = copy(board);
  recipe(next.nodes, next);
  return normalizeWhiteboardContent(next) as OnenoteBoard;
};
const strokes = (board: OnenoteBoard) => board.nodes.filter((node) => node.type === "drawing").flatMap((node) => {
  const ink = inkContent(node.content);
  return ink.strokes.map((stroke) => ({ stroke, points: strokeToBoard(node, ink.box, stroke) }));
});
const corners = (board: OnenoteBoard) => strokes(board).map(({ points }) => Math.round(boundsOf(points).x / PX_PER_PT)).sort((a, b) => a - b);
const texts = (board: OnenoteBoard) => board.nodes.filter((node) => node.type !== "drawing").map((node) => whiteboardNodeText(node).trim());

/** A drawing made in Spectra: strokes OneNote has no name for yet. */
function drawn(board: OnenoteBoard, inks: Array<{ seed: number; x: number; y: number }>, id = "mine") {
  return edit(board, (nodes) => {
    const points = inks.map(({ seed, x, y }): InkPoints => {
      const line = scribble(seed, x, y);
      return { x: Float64Array.from(line.x, (v) => v * PX_PER_PT), y: Float64Array.from(line.y, (v) => v * PX_PER_PT) };
    });
    const width = 1.5 * PX_PER_PT;
    const frame = inkNodeFrame(points.map((entry) => ({ points: entry, width })));
    nodes.push({
      ...board.nodes[0]!, ...frame, id, type: "drawing", provenance: undefined, rotation: 0, style: {}, locked: false,
      content: packInto(frame, points.map((entry, index) => ({ id: `${id}${index}`, tool: "pen", color: INK, width, points: entry }))),
    } as WhiteboardNode);
  });
}
const blank = () => family([], [{ id: "O1", text: "Waves carry energy" }]);
const drawing = (board: OnenoteBoard, id = "mine") => board.nodes.find((node) => node.id === id)!;

describe("ink drawn in Spectra and moved in OneNote", () => {
  const inks = [{ seed: 1, x: 40, y: 200 }, { seed: 2, x: 110, y: 200 }, { seed: 3, x: 180, y: 200 }];
  const wrote = drawn(blank().opened.content, inks);
  const note = [{ id: "O1", text: "Waves carry energy" }];
  const native = (by: number) => inks.map((ink, index) => ({ ...ink, id: `K${index}`, x: ink.x + by }));

  it("is the same ink where OneNote moved it, before Spectra ever read it back", () => {
    for (const readback of [true, false]) {
      const merged = mergeBoards(wrote, wrote, family(native(400), note).opened.content, readback);
      expect(strokes(merged.content)).toHaveLength(3);
      expect(strokes(merged.content).every(({ stroke }) => stroke.n)).toBe(true);
      expect(corners(merged.content)[0]).toBeGreaterThan(420);
      expect(merged.owed).toBe(false);
    }
  });

  it("is the same ink even with no base to compare with", () => {
    const theirs = family(native(400), note).opened.content;
    const merged = mergeBoards(undefined, wrote, theirs);
    expect(strokes(merged.content)).toHaveLength(3);
    expect(corners(merged.content)[0]).toBeGreaterThan(420);
  });

  it("stays so however often the two are brought together, with more written in its old place", () => {
    const later = family([...native(400), { id: "N1", seed: 9, x: 45, y: 200 }], note);
    let ancestor = wrote, ours = wrote;
    for (let round = 0; round < 4; round += 1) {
      const merged = mergeBoards(ancestor, ours, later.opened.content);
      ancestor = mergeBoards(ancestor, ancestor, later.opened.content).content;
      ours = merged.content;
      expect(strokes(ours)).toHaveLength(4);
    }
    expect(corners(ours).filter((x) => x < 200)).toHaveLength(1);
  });

  it("writes nothing to OneNote that OneNote already has", async () => {
    const { pkg, opened } = family(native(400), note);
    // Even a board that never heard of the names writes no second copy.
    const built = await buildChangeSet(pkg, "base", opened, edit(wrote, (nodes) => {
      const mine = nodes.find((node) => node.id === "mine")!;
      mine.x += 400 * PX_PER_PT;
    }), { expectedDigest: "d", ancestor: opened.content });
    expect(built?.summary.strokes ?? 0).toBe(0);
    const merged = mergeBoards(wrote, wrote, opened.content).content;
    expect(await buildChangeSet(pkg, "base", opened, merged, { expectedDigest: "d", ancestor: opened.content })).toBeUndefined();
  });

  it("takes up the new names OneNote gives ink it regroups", () => {
    const before = family(native(0), note).opened.content;
    const known = mergeBoards(wrote, wrote, before, true).content;
    const regrouped = family(native(300).map((ink) => ({ ...ink, id: `Z${ink.id}` })), note).opened.content;
    const merged = mergeBoards(before, known, regrouped);
    expect(strokes(merged.content)).toHaveLength(3);
    expect(corners(merged.content)[0]).toBeGreaterThan(320);
    expect(drawing(merged.content)).toBeTruthy();
  });

  it("goes when it is erased in OneNote, and comes back from neither side", () => {
    const before = family(native(0), note).opened.content;
    const known = mergeBoards(wrote, wrote, before, true).content;
    const erased = family(native(0).slice(1), note).opened.content;
    expect(strokes(mergeBoards(before, known, erased).content)).toHaveLength(2);
  });

  it("keeps two dots or dashes drawn apart as two", () => {
    const dash = (board: OnenoteBoard, x: number, id: string) => edit(board, (nodes) => {
      const points: InkPoints = { x: Float64Array.from([x, x + 20, x + 40]), y: Float64Array.from([300, 300, 300]) };
      const frame = inkNodeFrame([{ points, width: 2 }]);
      nodes.push({ ...board.nodes[0]!, ...frame, id, type: "drawing", provenance: undefined, style: {}, content: packInto(frame, [{ id, tool: "pen", color: INK, width: 2, points }]) } as WhiteboardNode);
    });
    const base = blank().opened.content;
    const theirs = edit(dash(base, 700, "on_dash"), (nodes) => {
      const node = nodes.find((one) => one.id === "on_dash")!;
      const ink = inkContent(node.content);
      node.content = { ...ink, strokes: [{ ...ink.strokes[0]!, n: "00112233445566aa" }] };
    });
    const merged = mergeBoards(base, dash(base, 100, "dash"), theirs);
    expect(strokes(merged.content)).toHaveLength(2);
  });
});

describe("a copy that is out of date", () => {
  it("never undoes what the other side did", () => {
    const before = family([{ id: "K1", seed: 1, x: 40, y: 200 }], [{ id: "O1", text: "One" }, { id: "O2", text: "Two", y: 300 }]).opened.content;
    const now = family([{ id: "K1", seed: 1, x: 340, y: 200 }], [{ id: "O1", text: "One, with much more" }, { id: "O2", text: "Two", y: 300 }, { id: "O3", text: "Three", y: 400 }]).opened.content;
    // Spectra still shows `before`; one small edit is made there.
    const stale = edit(before, (nodes) => {
      const two = nodes.find((node) => whiteboardNodeText(node) === "Two")!;
      two.content = { ...(two.content as object), text: "Two, edited here" };
    });
    const merged = mergeBoards(before, stale, now).content;
    expect(texts(merged).sort()).toEqual(["One, with much more", "Three", "Two, edited here"]);
    expect(corners(merged)[0]).toBeGreaterThan(330);
  });

  it("lets the later move stand when both moved the same thing", () => {
    const before = family([{ id: "K1", seed: 1, x: 40, y: 200 }], []).opened.content;
    const theirs = family([{ id: "K1", seed: 1, x: 340, y: 200 }], []).opened.content;
    const ours = edit(before, (nodes) => { nodes[0]!.y += 300; });
    const first = mergeBoards(before, ours, theirs);
    expect(first.clashes).toBeGreaterThan(0);
    expect(corners(mergeBoards(before, ours, theirs, false, { later: () => "theirs" }).content)[0]).toBeGreaterThan(330);
    expect(corners(mergeBoards(before, ours, theirs, false, { later: () => "ours" }).content)[0]).toBeLessThan(60);
  });

  it("brings back a note whose words were changed while the other side deleted it", () => {
    const before = family([], [{ id: "O1", text: "One" }, { id: "O2", text: "Two", y: 300 }]).opened.content;
    const deleted = family([], [{ id: "O1", text: "One" }]).opened.content;
    const ours = edit(before, (nodes) => {
      const two = nodes.find((node) => whiteboardNodeText(node) === "Two")!;
      two.content = { ...(two.content as object), text: "Two and a half" };
    });
    expect(texts(mergeBoards(before, ours, deleted).content)).toContain("Two and a half");
    expect(texts(mergeBoards(before, before, deleted).content)).toEqual(["One"]);
  });
});
