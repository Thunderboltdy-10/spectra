import { describe, expect, it } from "vitest";
import { applyHarnessEvent, replyBlocks, type HarnessExchangeFields } from "../harness-exchange";
import { replyWorks } from "../../../../../shared/artifact-embed";

const step = (id: string, textAt?: number) => ({ id, textAt });

describe("a reply in the order it happened", () => {
  it("keeps a run with no writing between steps in one block, then the words", () => {
    const blocks = replyBlocks("All done.", [step("a", 0), step("b", 0)]);
    expect(blocks).toEqual([{ kind: "work", steps: [step("a", 0), step("b", 0)] }, { kind: "text", text: "All done." }]);
  });

  it("always starts with a work block, where the time is shown", () => {
    expect(replyBlocks("Just words.", [])).toEqual([{ kind: "work", steps: [] }, { kind: "text", text: "Just words." }]);
  });

  it("puts work done after words below those words", () => {
    const first = "Let me look.";
    const blocks = replyBlocks(`${first}\n\nFound it.`, [step("think", 0), step("read", first.length), step("edit", first.length)]);
    expect(blocks).toEqual([
      { kind: "work", steps: [step("think", 0)] },
      { kind: "text", text: first },
      { kind: "work", steps: [step("read", first.length), step("edit", first.length)] },
      { kind: "text", text: "Found it." },
    ]);
  });

  it("keeps work after the last words at the end", () => {
    const blocks = replyBlocks("Working on it.", [step("edit", 14)]);
    expect(blocks.map((block) => block.kind)).toEqual(["work", "text", "work"]);
  });

  it("never splits a sentence when the saved reply was tidied", () => {
    const blocks = replyBlocks("One two three.\n\nFour.", [step("edit", 5)]);
    expect(blocks[1]).toEqual({ kind: "text", text: "One two three." });
    expect(blocks[3]).toEqual({ kind: "text", text: "Four." });
  });

  it("copes with a position past a shortened reply", () => {
    expect(replyBlocks("Short.", [step("a", 500)]).map((block) => block.kind)).toEqual(["work", "text", "work"]);
  });

  it("records how much was written when each step began", () => {
    let fields: HarnessExchangeFields & { content: string } = { steps: [], content: "" };
    fields = applyHarnessEvent(fields, { type: "step", runId: "r", id: "a", label: "Read", status: "running" } as never);
    fields = { ...fields, content: "Some words." };
    fields = applyHarnessEvent(fields, { type: "reasoning_delta", runId: "r", id: "t", content: "hm" } as never);
    fields = applyHarnessEvent(fields, { type: "step", runId: "r", id: "b", label: "Edit", status: "running" } as never);
    expect(fields.steps.map((entry) => entry.textAt)).toEqual([0, 11, 11]);
  });

  it("shows an answer once, between what was said before and after it", () => {
    const before = "Two drafts match.";
    const answer = { toolCallId: "q", kind: "question" as const, question: "Which?", label: "The second", textAt: before.length, createdAt: 20 };
    const blocks = replyBlocks(`${before}\n\nUpdated it.`, [{ id: "ask", textAt: before.length, createdAt: 10 }, { id: "edit", textAt: before.length, createdAt: 30 }], [answer]);
    expect(blocks.map((block) => block.kind)).toEqual(["work", "text", "work", "answers", "work", "text"]);
  });
});

describe("artifacts shown live in a reply", () => {
  it("stand between the paragraphs the reply put them between", () => {
    const first = "Here are the cards.";
    const blocks = replyBlocks(`${first}\n\nStart with the third.`, [{ id: "show", textAt: first.length }], [], [], [], [{ embedId: "e1", textAt: first.length }]);
    expect(blocks.map((block) => block.kind)).toEqual(["work", "text", "work", "works", "text"]);
    expect(blocks[3]).toEqual({ kind: "works", embedIds: ["e1"] });
  });

  it("never cut a sentence, and share a place when they were shown together", () => {
    const blocks = replyBlocks("One two three.\n\nFour.", [], [], [], [], [{ embedId: "a", textAt: 5 }, { embedId: "b", textAt: 5 }]);
    expect(blocks.slice(1)).toEqual([{ kind: "text", text: "One two three." }, { kind: "works", embedIds: ["a", "b"] }, { kind: "text", text: "Four." }]);
  });

  it("show each artifact once, where it first stood, and only their own reply's", () => {
    const embed = (embedId: string, run: string, source: string, textAt?: number) => ({
      embedId, containerRegionId: `reply:${run}`, sourceArtifactId: source, ...(textAt === undefined ? {} : { displayPreferences: { textAt } }),
    });
    const found = replyWorks([embed("a", "r1", "s1", 10), embed("b", "r1", "s1", 40), embed("c", "r1", "s2"), embed("d", "r2", "s3", 1)], "r1");
    expect(found.map(({ embed: one, textAt }) => [one.embedId, textAt])).toEqual([["a", 10], ["c", undefined]]);
  });

  it("never cut a drawing or a piece of code in two", () => {
    const drawing = "```svg A drop\n<svg><text>One\n\nTwo</text></svg>\n```";
    const content = `Look.\n\n${drawing}\n\nAfter it.`;
    const opus = { maker: "claude" as const, name: "Opus 5.6" };
    const move = { from: opus, to: { maker: "spectra" as const, name: "Spectra AI" }, why: "chosen" as const, at: content.indexOf("One") + 3 };
    expect(replyBlocks(content, [], [], [], [], [], [move]).slice(1)).toEqual([{ kind: "text", text: `Look.\n\n${drawing}` }, { kind: "move", move }, { kind: "text", text: "After it." }]);
    // Still being written: the line waits under what is there.
    const open = content.slice(0, content.indexOf("Two") + 2);
    expect(replyBlocks(open, [], [], [], [], [], [move]).slice(1)).toEqual([{ kind: "text", text: open }, { kind: "move", move }]);
  });
});
