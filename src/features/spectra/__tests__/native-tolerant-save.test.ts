import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { docxOperationsBetween } from "../lenses/document-projection";
import { DocxLensError, docxLens } from "../lenses/docx-lens";
import { withUnwritten, writeDocx } from "../lenses/docx-save";
import { writeWithoutUnwritable } from "../lenses/office-save";

describe("a Word save with a part Word can't hold", () => {
  it("writes every other block and names the one it left out", async () => {
    const payload = new Uint8Array(await readFile(path.join(process.cwd(), "fixtures", "office", "docx", "complex-structure.docx")));
    const opened = await docxLens.open(payload, "strict-native");
    const [bad, good] = opened.projection.blocks.filter((block) => block.type === "paragraph" && block.text.trim() && block.attrs?.nativeReadOnly !== true);
    const projection = { ...opened.projection, blocks: opened.projection.blocks.map((block) =>
      block.id === bad!.id || block.id === good!.id ? { ...block, text: `${block.text} changed`, inlineContent: undefined } : block) };
    const mutate = docxLens.mutate.bind(docxLens);
    const spy = vi.spyOn(docxLens, "mutate").mockImplementation(async (carry, delta, options) => {
      if (delta.kind === "ai-edit" && delta.operations.some((operation) => "regionId" in operation && operation.regionId === bad!.id))
        throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "no");
      return mutate(carry, delta, options);
    });
    const { next, unwritten } = await writeDocx({ payload, opened, projection, operations: docxOperationsBetween(opened.projection, projection) });
    spy.mockRestore();
    const read = new Map(next.projection.blocks.map((block) => [block.id, block.text]));
    expect(read.get(good!.id)).toBe(`${good!.text} changed`);
    expect(read.get(bad!.id)).toBe(bad!.text);
    expect(unwritten.map((region) => region.regionId)).toEqual([bad!.id]);
    expect(withUnwritten(next.projection, projection, unwritten).blocks.find((block) => block.id === bad!.id)?.text).toBe(`${bad!.text} changed`);
  });
});

describe("an Office save with a change the file can't hold", () => {
  it("leaves out only what fails", async () => {
    const { result, unwritten } = await writeWithoutUnwritable([1, 2, 3, 4, 5], async (operations) => {
      if (operations.includes(2) || operations.includes(5)) throw new Error("no");
      return operations;
    }, (operation) => ({ regionId: String(operation), text: "" }));
    expect(result).toEqual([1, 3, 4]);
    expect(unwritten.map((change) => change.regionId)).toEqual(["2", "5"]);
  });
  it("fails when the file can't be written at all", async () => {
    await expect(writeWithoutUnwritable([1], async () => { throw new Error("gone"); }, () => ({ regionId: "a", text: "" }))).rejects.toThrow("gone");
  });
});
