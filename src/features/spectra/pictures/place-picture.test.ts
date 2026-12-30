import { describe, expect, it } from "vitest";
import { documentContentToProseMirrorJson } from "../lenses/document-projection";
import { normalizePresentationContent } from "../presentation/model";
import { normalizeWhiteboardContent } from "../whiteboard/model";
import { placePicture, type KeptPicture } from "./place-picture";

const picture: KeptPicture = { assetId: "a1", src: "/api/spectra/assets/content?assetId=a1", mediaType: "image/jpeg", sha256: "f".repeat(64), name: "etna.jpg", width: 1_200, height: 800, widthEmu: 5_000_000, heightEmu: 3_333_333 };
const credit = { title: "Mount Etna", url: "https://example.org/etna" };
const ids = () => {
  let next = 0;
  return () => `id-${(next += 1)}`;
};
const text = (value: string) => ({ type: "paragraph", content: [{ type: "text", text: value }] });
const document = { tiptap: { type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Volcanoes" }] }, text("They erupt."), { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Rivers" }] }, text("They flow.")] } };
const blocks = (content: unknown) => documentContentToProseMirrorJson(content as Record<string, unknown>).content!;

describe("a picture in a document", () => {
  it("stands at the end of the section named, with its caption and where it is from under it", () => {
    const { content } = placePicture("document", document, { ...picture, credit }, "Etna erupting", { after: "Volcanoes", caption: "Etna in 2021" }, ids());
    const [, , shown, under, next] = blocks(content);
    expect(shown!.content![0]).toMatchObject({ type: "image", attrs: { assetId: "a1", alt: "Etna erupting" } });
    expect(under!.content!.map((node) => node.text).join("")).toBe("Etna in 2021. Picture: Mount Etna");
    expect(under!.content!.at(-1)!.marks).toMatchObject([{ type: "link", attrs: { href: credit.url } }]);
    expect(next!.type).toBe("heading");
  });

  it("has nothing under it when it is the person's own, and takes the width and side asked for", () => {
    const { content } = placePicture("document", document, picture, "Etna", { after: "They erupt", beside: "right", width: 40 }, ids());
    const list = blocks(content);
    expect(list).toHaveLength(5);
    expect(list[2]!.content![0]!.attrs).toMatchObject({ wrap: "right", widthPercent: 40 });
    const { widthEmu, heightEmu } = list[2]!.content![0]!.attrs as { widthEmu: number; heightEmu: number };
    expect(widthEmu / heightEmu).toBeCloseTo(1.5, 2);
  });

  it("takes the blank line's place in an empty document, and says when the place isn't there", () => {
    expect(blocks(placePicture("document", { tiptap: { type: "doc", content: [{ type: "paragraph" }] } }, picture, "Etna").content)).toHaveLength(1);
    // Another assistant names a passage by the id it read.
    const first = blocks(placePicture("document", document, picture, "Etna").content)[1]!.attrs!.blockId as string;
    const beside = placePicture("document", { tiptap: { type: "doc", content: blocks(placePicture("document", document, picture, "Etna").content) } }, picture, "Again", { after: first });
    expect(beside.where).toBe("after that passage");
    expect(() => placePicture("document", document, picture, "Etna", { after: "Deserts" })).toThrow(/Volcanoes/);
  });
});

describe("a picture on a slide", () => {
  const deck = normalizePresentationContent({ slides: [{ id: "s1", title: "Etna", objects: [{ id: "t", type: "text", x: 60, y: 40, width: 880, height: 90, content: { text: "Etna" } }] }, { id: "s2", title: "Rivers", objects: [] }] });

  it("keeps its shape, covers nothing and carries its source under it", () => {
    const { content, where } = placePicture("presentation", deck, { ...picture, credit }, "Etna erupting", { slide: "1" }, ids());
    const [title, shown, line] = normalizePresentationContent(content).slides[0]!.objects;
    expect(shown).toMatchObject({ type: "image", altText: "Etna erupting", content: { assetId: "a1", sha256: picture.sha256 } });
    expect(shown!.width / shown!.height).toBeCloseTo(1.5, 1);
    expect(shown!.y).toBeGreaterThanOrEqual(title!.y + title!.height);
    expect(line!.y).toBeGreaterThanOrEqual(shown!.y + shown!.height);
    expect(line!.y + line!.height).toBeLessThanOrEqual(562.5);
    expect(JSON.stringify(line!.content)).toContain(credit.url);
    expect(where).toMatch(/^on slide 1,/);
  });

  it("goes where it is told, inside the slide", () => {
    const shown = normalizePresentationContent(placePicture("presentation", deck, picture, "Etna", { slide: "Rivers", x: 900, y: 500, width: 300 }, ids()).content).slides[1]!.objects[0]!;
    expect(shown).toMatchObject({ width: 300, height: 200, x: 700, y: 362.5 });
  });
});

describe("a picture on a board", () => {
  const board = normalizeWhiteboardContent({ pages: [{ id: "p1", name: "Canvas" }], layers: [{ id: "l1", pageId: "p1", name: "Layer", visible: true, locked: false }], nodes: [{ id: "n1", type: "note", pageId: "p1", layerId: "l1", x: 100, y: 100, width: 200, height: 120, content: { text: "Eruption of 2021" } }] });

  it("goes beside what it belongs to without covering anything", () => {
    const nodes = normalizeWhiteboardContent(placePicture("whiteboard", board, { ...picture, credit }, "Etna", { near: "eruption", width: 300 }, ids()).content).nodes;
    expect(nodes[1]).toMatchObject({ type: "image", width: 300, height: 200, content: { assetId: "a1" } });
    expect(nodes[1]!.x).toBeGreaterThanOrEqual(300);
    expect(nodes[2]).toMatchObject({ type: "text", content: { text: `Picture: [Mount Etna](${credit.url})` } });
  });

  it("says so when nothing there reads what it should go next to", () => {
    expect(() => placePicture("whiteboard", board, picture, "Etna", { near: "glacier" })).toThrow(/glacier/);
  });
});

it("goes into nothing else", () => {
  expect(() => placePicture("quiz", {}, picture, "Etna")).toThrow(/documents, presentations and whiteboards/);
});
