import { describe, expect, it } from "vitest";
import { buildAiArtifactContentEvidence } from "./spectraArtifactWriteScope";
import { canonicalArtifactWriteContent, normalizeAiArtifactWriteContent } from "../src/features/spectra/operations/artifact-write-content";
import { normalizePlanContent } from "../src/features/spectra/plan/model";
import { normalizeWhiteboardContent } from "../src/features/spectra/whiteboard/model";

const identity = { operationDigest: "server-operation-digest", sourceContentIdentity: "server-physical-source", prompt: "Update this artifact" };
const body = (text: string) => ({ blocks: [{ id: "p", type: "paragraph", text }] });

describe("shared signed AI content evidence", () => {
  it("binds exactly the resolved edit and classifies a real wipe", async () => {
    const evidence = await buildAiArtifactContentEvidence({ ...identity, blueprintKey: "document", input: { content: body("") }, beforeContent: body("Authored explanation"), afterContent: body("") });
    expect(evidence).toMatchObject({ version: 1, operationDigest: identity.operationDigest, sourceContentIdentity: identity.sourceContentIdentity, fullContentDeletion: true });
    expect(evidence.baseContentDigest).not.toEqual(evidence.resultContentDigest);
    await expect(buildAiArtifactContentEvidence({ ...identity, blueprintKey: "document", input: { content: body("") }, beforeContent: body("Authored explanation"), afterContent: body("Different result") })).rejects.toThrow("RESULT_SCOPE_MISMATCH");
  });

  it("reports a live page removal even when the rest of the board remains", async () => {
    const main = { id: "main", name: "Forces" };
    const scratch = { id: "draft", name: "Scratch" };
    const nodes = [{ id: "note", type: "text", pageId: main.id, content: { text: "Net force" } }];
    const before = normalizeWhiteboardContent({ pages: [main, scratch], nodes });
    const after = normalizeWhiteboardContent({ pages: [main], nodes });
    const evidence = await buildAiArtifactContentEvidence({
      ...identity, blueprintKey: "whiteboard", input: { content: after }, beforeContent: before, afterContent: after,
    });
    expect(evidence).toMatchObject({ removesPages: true, fullContentDeletion: false });
  });

  it.each(["beforeContent", "afterContent"] as const)("rejects a durable wrapper in %s instead of treating it as empty content", async field => {
    const ref = { spectraContentRef: { version: 1, artifactId: "artifact", payloadRef: "payload", digest: "a".repeat(64), byteLength: 128, path: "content" } };
    await expect(buildAiArtifactContentEvidence({ ...identity, blueprintKey: "document", input: { content: body("") }, beforeContent: body("Old"), afterContent: body(""), [field]: ref })).rejects.toThrow("CONTENT_NOT_HYDRATED");
  });

  it("does not repair an observed empty presentation into the expected policy-generated content", async () => {
    const raw = { slides: [], theme: { id: "default" } };
    const expected = canonicalArtifactWriteContent("presentation", normalizeAiArtifactWriteContent("presentation", raw, "Explain photosynthesis"));
    await expect(buildAiArtifactContentEvidence({ ...identity, prompt: "Explain photosynthesis", blueprintKey: "presentation", input: { content: raw }, beforeContent: expected, afterContent: raw })).rejects.toThrow("RESULT_SCOPE_MISMATCH");
  });

  it("permits personal planner edits but rejects actual official date or source changes", async () => {
    const before = normalizePlanContent({ taskTitle: "Official essay", status: "todo", dueAt: 1_800_000_000_000,
      source: { provider: "managebac", externalId: "assignment-1", hash: "v1", status: "active", lockedFields: ["taskTitle", "description", "dueAt", "source"] }, sourceRefs: ["managebac:assignment-1"] });
    const personal = structuredClone(before);
    personal.tasks[0].title = "My personal outline";
    expect(await buildAiArtifactContentEvidence({ ...identity, blueprintKey: "planner_task", input: { content: personal }, beforeContent: before, afterContent: personal })).toMatchObject({ fullContentDeletion: false });
    const changedDate = { ...personal, dueAt: before.dueAt! + 1 };
    await expect(buildAiArtifactContentEvidence({ ...identity, blueprintKey: "planner_task", input: { content: changedDate }, beforeContent: before, afterContent: changedDate })).rejects.toThrow("PLANNER_OFFICIAL_DEADLINE_LOCKED");
    const changedSource = { ...personal, source: { ...personal.source, hash: "forged" } };
    await expect(buildAiArtifactContentEvidence({ ...identity, blueprintKey: "planner_task", input: { content: changedSource }, beforeContent: before, afterContent: changedSource })).rejects.toThrow("PLANNER_SOURCE_METADATA_LOCKED");
  });

  describe("a Word file's own lists", () => {
    const page = { width: 11906, height: 16838, top: 1440, right: 1440, bottom: 1440, left: 1440, header: 708, footer: 708 };
    const binding = { version: 1, format: "docx", profile: "strict-native", macroEnabled: false, semanticDigest: "a".repeat(64), nativePlaceholders: [], sourceArtifactId: "file-1", sourcePayloadHash: "b".repeat(64) };
    const word = (text: string, nativeBinding: Record<string, unknown> = binding, setup: Record<string, number> = page) =>
      ({ blocks: [{ id: "p", type: "paragraph", text }], pageSetup: { size: "a4", page: setup }, nativeBinding });
    const save = (after: unknown) => buildAiArtifactContentEvidence({ ...identity, blueprintKey: "document", input: { content: word("Results and a graph") }, beforeContent: word("Results"), afterContent: after });

    it("may grow by what was just written: a chart, a footnote, a comment, a source", async () => {
      const grown = { ...binding, semanticDigest: "c".repeat(64),
        nativePlaceholders: [{ id: "chart-1", label: "Chart", detail: "A chart", feature: "charts" }],
        wordNotes: [{ id: "note-1", kind: "footnote", text: "Mean of three trials" }], wordComments: [{ id: "0", text: "Check" }], wordSources: [{ tag: "Smi20" }] };
      await expect(save(word("Results and a graph", grown, Object.fromEntries(Object.entries(page).reverse())))).resolves.toMatchObject({ fullContentDeletion: false });
    });

    it("still answer for the words, the page and which file it is, and say where they differ", async () => {
      await expect(save(word("Results and a table"))).rejects.toThrow(/RESULT_SCOPE_MISMATCH: \/words: wanted/);
      await expect(save(word("Results and a graph", binding, { ...page, left: 720 }))).rejects.toThrow("/pageSetup/page/left: wanted 1440, got 720");
      await expect(save(word("Results and a graph", { ...binding, sourceArtifactId: "file-2" }))).rejects.toThrow("/nativeBinding/sourceArtifactId");
    });
  });
});
