import { describe, expect, it } from "vitest";
import { applyHarnessEvent, replyBlocks, wordsReplaced, type HarnessExchangeFields } from "../harness-exchange";
import { moveLines, movesWithin, replyBy } from "../reply-moves";
import type { Answerer, Move } from "../../../../../shared/model-switch";

const opus: Answerer = { maker: "claude", model: "opus", name: "Opus 5.6", level: "medium" };
const sonnet: Answerer = { maker: "claude", model: "sonnet", name: "Sonnet 5.6", level: "medium" };
const spectra: Answerer = { maker: "spectra", name: "Spectra AI", level: "medium" };
const move = (from: Answerer, to: Answerer, why: Move["why"] = "chosen", at = 0): Move => ({ from, to, why, at });

const ask = (id: string) => ({ _id: id, role: "user" });
const reply = (id: string, by: Answerer, ...moves: Move[]) => ({ _id: id, role: "assistant", metadata: { answeredBy: by, ...(moves.length ? { moves } : {}) } });
const titles = (lines: ReturnType<typeof moveLines>) => [...lines.above].map(([id, moves]) => [id, moves.map((each) => `${each.from.name} to ${each.to.name}`)]);

describe("the quiet lines where another AI took over", () => {
  it("stands above the message a change was made for, and above the reply when it wasn't the person's", () => {
    const messages = [ask("u1"), reply("a1", opus), ask("u2"), reply("a2", sonnet, move(opus, sonnet)), ask("u3"), reply("a3", spectra, move(sonnet, spectra, "limit"))];
    expect(titles(moveLines(messages, null))).toEqual([["u2", ["Opus 5.6 to Sonnet 5.6"]], ["a3", ["Sonnet 5.6 to Spectra AI"]]]);
  });

  it("shows a change at once, and keeps its place as the message is sent and answered", () => {
    const messages = [ask("u1"), reply("a1", opus)];
    expect(moveLines(messages, sonnet).coming).toEqual([move(opus, sonnet)]);
    expect(moveLines(messages, opus).coming).toEqual([]);
    const sent = moveLines([...messages, ask("u2")], sonnet);
    expect(sent.coming).toEqual([]);
    expect(titles(sent)).toEqual([["u2", ["Opus 5.6 to Sonnet 5.6"]]]);
    // While it answers, the run says it; one picked meanwhile waits for the next message.
    const live = moveLines([...messages, ask("u2")], spectra, { answeredBy: sonnet, moves: [move(opus, sonnet)] });
    expect(titles(live)).toEqual([["u2", ["Opus 5.6 to Sonnet 5.6"]]]);
    expect(moveLines([...messages, ask("u2")], spectra, { answeredBy: opus }).above.size).toBe(0);
  });

  it("says nothing before the first reply, nor while it isn't sure who is next", () => {
    expect(moveLines([ask("u1")], sonnet)).toEqual({ above: new Map(), coming: [] });
    expect(moveLines([ask("u1"), reply("a1", opus)], null).coming).toEqual([]);
  });

  it("reads replies from before models were kept by whose they were", () => {
    const old = (id: string, answeredWith?: string) => ({ _id: id, role: "assistant", metadata: answeredWith ? { answeredWith } : {} });
    expect(replyBy({ answeredWith: "codex" })).toEqual({ maker: "codex", name: "ChatGPT" });
    expect(titles(moveLines([ask("u1"), old("a1", "spectra"), ask("u2"), old("a2", "claude"), ask("u3"), reply("a3", opus)], opus))).toEqual([["u2", ["Spectra AI to Claude"]]]);
    expect(moveLines([ask("u1"), old("a1"), ask("u2"), old("a2", "claude")], opus)).toEqual({ above: new Map(), coming: [] });
  });
});

describe("a reply another AI went on with", () => {
  it("has the line where it came, live and once it is saved", () => {
    const first = "Here is the first part.";
    const over = move(opus, spectra, "limit", first.length);
    let live: HarnessExchangeFields = { steps: [] };
    live = applyHarnessEvent(live, { type: "answering", runId: "r", by: opus });
    live = applyHarnessEvent(live, { type: "answering", runId: "r", by: spectra, move: over });
    // Read again after a reload, the same event draws no second line.
    live = applyHarnessEvent(live, { type: "answering", runId: "r", by: spectra, move: over });
    expect(live).toMatchObject({ answeredBy: spectra, moves: [over] });
    const blocks = replyBlocks(`${first}\n\nAnd the rest.`, [], [], [], [], [], movesWithin(live.moves));
    expect(blocks.map((block) => block.kind)).toEqual(["work", "text", "move", "text"]);
  });

  const drawn = (content: string, ...at: number[]) =>
    replyBlocks(content, [], [], [], [], [], at.map((each) => move(opus, spectra, "limit", each))).slice(1).map((block) => (block.kind === "text" ? block.text : "|"));

  it("stands after the sentence it came in, wherever in it that was", () => {
    const said = "Rivers carry salt to the sea. The water rises again, and the salt stays. It adds up.";
    for (const word of ["carry", "rry salt", " to the"]) expect(drawn(said, said.indexOf(word))).toEqual(["Rivers carry salt to the sea.", "|", "The water rises again, and the salt stays. It adds up."]);
    for (const at of [said.indexOf(" The water"), said.indexOf("The water")]) expect(drawn(said, at)[0]).toBe("Rivers carry salt to the sea.");
    expect(drawn(said, 5, said.indexOf("rises"))).toEqual(["Rivers carry salt to the sea.", "|", "The water rises again, and the salt stays.", "|", "It adds up."]);
    // Nobody could go on: the half sentence stands, and then the line.
    expect(drawn("The salt has made the\n\nOpus is used up.", 12)).toEqual(["The salt has made the", "|", "Opus is used up."]);
  });

  it("never stands within a list or a table", () => {
    const list = "Three things:\n\n1. Rain. It falls.\n2. Rivers. They run.\n\nThat is all.";
    expect(drawn(list, list.indexOf("falls"))).toEqual(["Three things:\n\n1. Rain. It falls.\n2. Rivers. They run.", "|", "That is all."]);
  });

  it("stands where the words end when those it came in were taken out", () => {
    expect(wordsReplaced({ steps: [], moves: [move(opus, spectra, "limit", 500)] }, "Here it is:").moves).toEqual([move(opus, spectra, "limit", 11)]);
  });
});
