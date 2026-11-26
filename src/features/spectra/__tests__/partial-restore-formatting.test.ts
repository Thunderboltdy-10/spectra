import { expect, it } from "vitest";
import * as Y from "yjs";
import { initializeNativeArtifactDocument } from "../../../../scripts/collaboration-native-projection.mjs";
import { planNativeArtifactYjsRestore, readNativeArtifactYjsDocument } from "../work/models/yjs/native-artifact-model";

const actor = { clientId: "c", kind: "human" } as never;
const content = (text: string, bold: boolean) => ({ tiptap: { type: "doc", content: [
  { type: "paragraph", attrs: { blockId: "a" }, content: [{ type: "text", text, ...(bold ? { marks: [{ type: "bold" }] } : {}) }] },
  { type: "paragraph", attrs: { blockId: "b" }, content: [{ type: "text", text: "Untouched" }] }] }, blocks: [] });

it("brings one paragraph back with its words and its formatting, and leaves the rest", () => {
  const live = new Y.Doc(), old = new Y.Doc();
  const value = (text: string, bold: boolean) => ({ title: "T", typeKey: "document", schemaVersion: 4, tags: [], content: content(text, bold) });
  initializeNativeArtifactDocument(live, value("From Word", false));
  initializeNativeArtifactDocument(old, value("Written here", true));
  const historical = readNativeArtifactYjsDocument(old, "document")!;
  planNativeArtifactYjsRestore(live, "document", historical, actor, ["a"]).apply();
  const nodes = (readNativeArtifactYjsDocument(live, "document")!.content as { tiptap: { content: Array<{ content: unknown }> } }).tiptap.content;
  expect(nodes[0]!.content).toEqual([expect.objectContaining({ text: "Written here", marks: [expect.objectContaining({ type: "bold" })] })]);
  expect(nodes[1]!.content).toEqual([expect.objectContaining({ text: "Untouched" })]);
});
