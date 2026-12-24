import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { authorNew } from "../ai/harness/authoring";
import { sequentialIdFactory } from "../ai/harness/authoring/shared";
import { exportDocxCopy } from "../lenses/docx-adapter";
import { docxLens } from "../lenses/docx-lens";
import { bindDocxProjectionSource, compactDocxProjectionForStorage, documentContentToProseMirrorJson } from "../lenses/document-projection";
import { docxStyleCatalogueSchema } from "../lenses/projection-contracts";
import { DOCUMENT_YJS_FRAGMENT } from "../work/models/yjs/document-adapter";
import { planNativeArtifactYjsMutation, readNativeArtifactYjsDocument, takeWordProjection } from "../work/models/yjs/native-artifact-model";

/*
 * A document made in Spectra reaches the disk as a Word file
 * (/api/spectra/native): its export opens as a Word projection that keeps its
 * words, tables, equations and styles, which the document then takes as its own.
 */
describe("a Spectra document becomes Word-backed", () => {
  it("opens its own export as a complete Word projection", async () => {
    const markdown = [
      "# Catalase {.center}",
      "",
      "The rate is $k = Ae^{-E_a/RT}$.^[Arrhenius.]",
      "",
      "| T (°C) | Time (s) |",
      "| --- | ---: |",
      "| 20 | 41.2 |",
      "{style=banded}",
      "",
      "Table 1: Mean times {.caption}",
    ].join("\n");
    const created = authorNew("document", { markdown, look: "essay" }, { timeZone: "UTC", ids: sequentialIdFactory() });
    const content = created.content as Record<string, unknown>;
    const styles = docxStyleCatalogueSchema.parse(content.styles);
    const copy = await exportDocxCopy(documentContentToProseMirrorJson(content), { styles });
    const opened = await docxLens.open(copy.bytes, "strict-native");
    const projection = bindDocxProjectionSource(opened.projection, "work", "a".repeat(64));
    const text = projection.blocks.map((block) => block.text).join("\n");
    expect(text).toContain("Catalase");
    expect(text).toContain("Table 1: Mean times");
    expect(projection.blocks.map((block) => block.type)).toEqual(["heading", "paragraph", "table", "paragraph"]);
    expect(projection.blocks.at(-1)!.attrs).toMatchObject({ styleId: "Caption" });
    expect(projection.nativeBinding.format).toBe("docx");
  });
});

describe("taking its Word file while someone has it open", () => {
  const actor = { kind: "human" as const, accountId: "a", clientId: "word" };
  const wordsOf = (document: Y.Doc) => (readNativeArtifactYjsDocument(document, "document")!.content as { blocks: Array<{ text: string }> }).blocks.flatMap((block) => block.text.split("\n"));

  it("keeps every paragraph once, and the words typed meanwhile", async () => {
    const created = authorNew("document", { markdown: "# Pendulum\n\nThe period depends on length.\n\n- First\n- Second\n\nA **bold** ending.", look: "essay" }, { timeZone: "UTC", ids: sequentialIdFactory() });
    const live = new Y.Doc();
    live.transact(planNativeArtifactYjsMutation(live, "document", { title: "Pendulum", tags: [], content: created.content }, actor).apply);
    const before = wordsOf(live);

    // The person's own copy, open in their editor.
    const editor = new Y.Doc();
    Y.applyUpdate(editor, Y.encodeStateAsUpdate(live));

    const content = readNativeArtifactYjsDocument(live, "document")!.content as Record<string, unknown>;
    const copy = await exportDocxCopy(documentContentToProseMirrorJson(content), {});
    const opened = await docxLens.open(copy.bytes, "strict-native");
    const vector = Y.encodeStateVector(live);
    takeWordProjection(live, compactDocxProjectionForStorage(bindDocxProjectionSource(opened.projection, "work", "a".repeat(64))), actor);
    const edit = Y.encodeStateAsUpdate(live, vector);

    const paragraph = editor.getXmlFragment(DOCUMENT_YJS_FRAGMENT).get(1) as Y.XmlElement;
    const text = paragraph.get(0) as Y.XmlText;
    text.insert(text.length, " Mass does not matter.");
    Y.applyUpdate(editor, edit);
    Y.applyUpdate(live, Y.encodeStateAsUpdate(editor));

    expect(wordsOf(live)).toEqual(before.map((words) => words === "The period depends on length." ? `${words} Mass does not matter.` : words));
    expect(wordsOf(editor)).toEqual(wordsOf(live));
    expect((readNativeArtifactYjsDocument(live, "document")!.content as { nativeBinding: { format: string } }).nativeBinding.format).toBe("docx");
    // The paragraph being written in is the same one, not a new one in its place.
    expect(editor.getXmlFragment(DOCUMENT_YJS_FRAGMENT).get(1)).toBe(paragraph);
  });
});
