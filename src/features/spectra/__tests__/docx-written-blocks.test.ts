import { expect, it } from "vitest";
import * as Y from "yjs";
import { Document } from "@ariadng/office/docx";
import { docxLens, type DocxProjection } from "../lenses/docx-lens";
import { writeDocx } from "../lenses/docx-save";
import { bindDocxProjectionSource, compactDocxProjectionForStorage, documentBlocksFromJson, docxProjectionFromContent } from "../lenses/document-projection";
import { mergeThreeWay } from "../lenses/three-way-merge";
import { mergeDocxBlock } from "../lenses/docx-block-merge";
import { DOCUMENT_YJS_FRAGMENT } from "../work/models/yjs/document-adapter";
import { planNativeArtifactYjsMutation, readNativeArtifactYjsDocument } from "../work/models/yjs/native-artifact-model";

/*
 * What a student writes in Spectra becomes paragraphs of their Word file, and
 * stays those paragraphs: a later save changes them where they are, and a
 * touch-up made only in Word is taken instead of being called a clash.
 */
type Block = DocxProjection["blocks"][number];
type Node = Record<string, unknown>;
const text = (value: string, ...marks: string[]) => ({ type: "text", text: value, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) });
const para = (id: string, value: string, ...marks: string[]) => ({ type: "paragraph", attrs: { blockId: id }, content: [text(value, ...marks)] });
const heading = (id: string, value: string) => ({ ...para(id, value), type: "heading", attrs: { blockId: id, level: 1 } });
const item = (value: string) => ({ type: "listItem", content: [{ type: "paragraph", content: [text(value)] }] });
const list = (id: string, type: "bulletList" | "orderedList", ...items: string[]) => ({ type, attrs: { blockId: id }, content: items.map(item) });
const table = (id: string, ...cells: string[]) => ({ type: "table", attrs: { blockId: id }, content: [{ type: "tableRow", content: cells.map((cell) => ({ type: "tableCell", content: [{ type: "paragraph", content: [text(cell)] }] })) }] });
const contentOf = (nodes: Node[]) => {
  const tiptap = { type: "doc", content: nodes };
  return { nativeProjectionComplete: true, blocks: documentBlocksFromJson(tiptap as never), tiptap };
};
type File = { bytes: Uint8Array; opened: Awaited<ReturnType<typeof docxLens.open>> };
const open = async (bytes: Uint8Array): Promise<File> => ({ bytes, opened: await docxLens.open(bytes, "strict-native") });
async function newFile() {
  const source = Document.create();
  source.addParagraph("First.");
  const file = await open(await source.save());
  return { file, first: para(file.opened.projection.blocks[0]!.id, "First.") };
}
async function save(file: File, nodes: Node[]) {
  const update = docxProjectionFromContent(contentOf(nodes), file.opened.projection);
  const { output } = await writeDocx({ payload: file.bytes, opened: file.opened, ...update });
  return { ...await open(output), operations: update.operations };
}
const shown = (file: File) => file.opened.projection.blocks.map((block) => [block.id, block.text]);
const merge = (base: File, nodes: Node[], theirs: File) => mergeThreeWay<Block>({
  base: base.opened.projection.blocks, ours: docxProjectionFromContent(contentOf(nodes), base.opened.projection).projection.blocks,
  theirs: theirs.opened.projection.blocks, id: (block) => block.id, mergeRegion: mergeDocxBlock,
});

it("changes the paragraphs a save wrote before, where they are", async () => {
  const { file, first } = await newFile();
  const nodes = (words: string) => [first, para("block_a", words), heading("block_h", "Method"),
    list("block_l", "bulletList", "One", "Two"), table("block_t", "Length", "Period"), para("block_z", "End.")];
  const one = await save(file, nodes("Light bobs stop sooner."));
  const same = docxProjectionFromContent(contentOf(nodes("Light bobs stop sooner.")), one.opened.projection);
  expect(same.operations).toEqual([]);
  expect(same.projection.blocks).toEqual(one.opened.projection.blocks);

  const two = await save(one, nodes("Heavy bobs stop later."));
  expect(two.operations.map((operation) => operation.kind)).toEqual(["replace-paragraph"]);
  expect(shown(two).map(([id]) => id)).toEqual(shown(one).map(([id]) => id));
  expect(shown(two)[1]![1]).toBe("Heavy bobs stop later.");
});

it("takes words changed only in Word, and keeps both sides' edits to one paragraph", async () => {
  const { file, first } = await newFile();
  const nodes = [first, para("block_a", "Light bobs stop sooner than heavy ones do.")];
  const written = await save(file, nodes);
  const id = shown(written)[1]![0]!;
  const word = await docxLens.mutate(written.opened.preservedCarry, { kind: "replace-paragraph", regionId: id, text: "Light balls stop sooner than heavy ones do." });
  const taken = merge(written, nodes, await open(word));
  expect(taken.conflicts).toEqual([]);
  expect(taken.value.map((block) => block.text)).toEqual(["First.", "Light balls stop sooner than heavy ones do."]);
  const both = merge(written, [first, para("block_a", "Light bobs stop sooner than heavy ones always do.")], await open(word));
  expect(both.conflicts).toEqual([]);
  expect(both.value[1]!.text).toBe("Light balls stop sooner than heavy ones always do.");
});

it("adds an item to the list it wrote, in the same numbering", async () => {
  const { file, first } = await newFile();
  const one = await save(file, [first, list("block_l", "orderedList", "One", "Two")]);
  const two = await save(one, [first, list("block_l", "orderedList", "One", "Two", "Three")]);
  const items = two.opened.projection.blocks.filter((block) => block.type === "list");
  expect(items.map((block) => block.text)).toEqual(["One", "Two", "Three"]);
  expect(new Set(items.map((block) => (block.attrs!.list as { numId: string }).numId)).size).toBe(1);
  const bulleted = await save(two, [first, list("block_l", "bulletList", "One", "Two", "Three")]);
  expect(bulleted.opened.projection.blocks.slice(1).map((block) => [block.text, (block.attrs!.list as { format: string }).format]))
    .toEqual([["One", "bullet"], ["Two", "bullet"], ["Three", "bullet"]]);
});

it("does not add a paragraph again when another block already stands for the one it wrote", async () => {
  const { file, first } = await newFile();
  const one = await save(file, [first, para("block_a", "Said once.")]);
  const taken = para(shown(one)[1]![0]!, "Said once.");
  const two = await save(one, [first, taken, para("block_a", "Said once.")]);
  const three = await save(two, [first, taken, para("block_a", "Said once.")]);
  expect(shown(two)).toHaveLength(3);
  expect(three.operations).toEqual([]);
});

it("takes the look off words it wrote bold", async () => {
  const { file, first } = await newFile();
  const one = await save(file, [first, para("block_a", "Loud.", "bold")]);
  const bound = await save(one, [first, para(shown(one)[1]![0]!, "Loud.")]);
  expect(JSON.stringify(bound.opened.projection.blocks[1]!)).not.toContain("\"bold\":true");
  const two = await save(one, [first, para("block_a", "Loud.")]);
  expect(JSON.stringify(two.opened.projection.blocks[1]!.inlineContent)).not.toContain("\"bold\":true");
});

it("comes back into the open document as the same paragraphs", async () => {
  const actor = { kind: "human" as const, accountId: "a", clientId: "word" };
  const { file, first } = await newFile();
  const nodes = [first, para("block_a", "Light bobs stop sooner."), table("block_t", "Length", "Period"), para("block_z", "End.")];
  const written = await save(file, nodes);
  const live = new Y.Doc();
  const put = (content: unknown) => live.transact(planNativeArtifactYjsMutation(live, "document", { title: "Bobs", tags: [], content }, actor).apply);
  put(contentOf(nodes));
  const blocks = () => live.getXmlFragment(DOCUMENT_YJS_FRAGMENT).toArray();
  const before = blocks();
  const word = await docxLens.mutate(written.opened.preservedCarry, { kind: "replace-paragraph", regionId: shown(written)[1]![0]!, text: "Light balls stop sooner." });
  put(compactDocxProjectionForStorage(bindDocxProjectionSource((await docxLens.open(word, "strict-native")).projection, "work", "a".repeat(64))));
  expect(blocks()).toHaveLength(4);
  blocks().forEach((block, index) => expect(block).toBe(before[index]));
  const content = readNativeArtifactYjsDocument(live, "document")!.content as { blocks: Array<{ id: string; text: string }> };
  expect(content.blocks.map((block) => block.id)).toEqual(shown(written).map(([id]) => id));
  expect(content.blocks[1]!.text).toBe("Light balls stop sooner.");
});
