import { describe, expect, it } from "vitest";
import { documentFromMarkdown, documentToMarkdown } from "../ai/harness/authoring/document";
import { documentRegions, editRegion } from "../assistants/regions";
import { canonicalArtifactWriteContent, resolveArtifactWriteInput } from "./artifact-write-content";
import { applyPassageEdit, PASSAGE_CHANGED } from "./passage-edit";

const stored = (markdown: string, previous?: unknown) => canonicalArtifactWriteContent("document", documentFromMarkdown(markdown, previous));
const passageFor = (content: unknown, at: number, how: "replace" | "insert_after", text: string) => {
  const { region, base } = documentRegions(content)[at]!;
  const edit = editRegion(content, { region, base, how, text });
  if (!edit.ok) throw new Error(edit.reason);
  return edit.passage;
};

describe("a change to one passage", () => {
  const read = stored("# Tax\n\nBuyers pay more.\n\nSellers pay less.");

  it("keeps what others wrote elsewhere while it was on its way", () => {
    const passage = passageFor(read, 1, "replace", "Buyers pay **most** of it.\n\nBecause demand is inelastic.");
    const meanwhile = stored("# Tax\n\nA new line above.\n\nBuyers pay more.\n\nSellers pay less, and typed this.", read);
    expect(documentToMarkdown(applyPassageEdit(meanwhile, passage))).toBe(
      "# Tax\n\nA new line above.\n\nBuyers pay **most** of it.\n\nBecause demand is inelastic.\n\nSellers pay less, and typed this.",
    );
  });

  it("gives the same document wherever it is worked out, so the save can be checked", () => {
    const input = { content: null, passageEdit: passageFor(read, 1, "insert_after", "| a | b |\n| --- | --- |\n| 1 | 2 |") };
    const here = resolveArtifactWriteInput("document", read, input, "");
    expect(resolveArtifactWriteInput("document", structuredClone(read), JSON.parse(JSON.stringify(input)), "")).toEqual(here);
    expect(documentRegions(here.content).map(({ region }) => region).slice(0, 2)).toEqual(documentRegions(read).map(({ region }) => region).slice(0, 2));
  });

  it("writes nothing when the passage itself moved on or is gone", () => {
    const passage = passageFor(read, 1, "replace", "Mine.");
    const first = applyPassageEdit(read, passageFor(read, 1, "replace", "Theirs."));
    expect(() => applyPassageEdit(first, passage)).toThrow(PASSAGE_CHANGED);
    expect(() => applyPassageEdit(stored("# Tax\n\nSellers pay less.", read), { ...passage, block: "gone" })).toThrow(PASSAGE_CHANGED);
  });
});
