import { describe, expect, it } from "vitest";
import { handoverTokens, runsByOthers, withinHandover, withThoughts, type Said } from "../handover";

const text = (length: number, letter = "x") => letter.repeat(length);
const turn = (n: number, length: number, by = "claude"): Said[] => [
  { role: "user", content: `Question ${n} ${text(length)}`, id: `q${n}`, runId: `r${n}` },
  { role: "assistant", content: `Answer ${n} ${text(length)}`, id: `a${n}`, runId: `r${n}`, by },
];
const all = (said: ReadonlyArray<Said>) => said.map(({ content }) => String(content)).join("\n");

describe("what an AI is told of a chat it wasn't in", () => {
  it("is all of it when it fits", () => {
    const said = [...turn(1, 100), ...turn(2, 100)];
    expect(withinHandover(said, 60_000)).toEqual(said);
    expect(withinHandover([], 60_000)).toEqual([]);
  });
  it("is the first request and the newest turns whole, with what is left out named by id", () => {
    const said = Array.from({ length: 40 }, (_, n) => turn(n + 1, 2_000)).flat();
    const told = withinHandover(said, 10_000);
    const [note, ...rest] = told;
    expect(rest[0]!.role).toBe("user");
    expect(rest.slice(1)).toEqual(said.slice(-(rest.length - 1)));
    expect(String(note!.content)).toContain("It began with this request:\nQuestion 1 ");
    expect(String(note!.content)).toContain("read_thread");
    const firstKept = Number(/Question (\d+)/.exec(String(rest[0]!.content))![1]);
    expect(String(note!.content)).toContain(`[a${firstKept - 1}] Reply: Answer ${firstKept - 1}`);
    expect(String(note!.content).match(/^\[[qa]\d+\]/gm)).toHaveLength(20);
    // Everything stays inside the budget, the list too.
    expect(all(told).length).toBeLessThanOrEqual(10_000 * 3.5);
  });
  it("keeps the beginning and the end of one message that is too long by itself", () => {
    const [told] = withinHandover([{ role: "user", content: `START${text(90_000)}END`, id: "m1" }], 5_000);
    expect(String(told!.content)).toMatch(/^START/);
    expect(String(told!.content)).toMatch(/END$/);
    expect(String(told!.content)).toContain('read_thread {messageId: "m1"}');
    expect(String(told!.content).length).toBeLessThan(5_000 * 3.5);
  });
  it("is a third of the room, and never more than 60k tokens", () => {
    expect(handoverTokens(120_000)).toBe(40_000);
    expect(handoverTokens(1_000_000)).toBe(60_000);
  });
});

describe("what another one thought", () => {
  it("is asked for the newest replies of others only", () => {
    const said = [...turn(1, 1, "codex"), ...turn(2, 1, "claude"), ...turn(3, 1, "spectra"), ...turn(4, 1, "claude")];
    expect(runsByOthers(said, "claude")).toEqual(["r3"]);
    expect(runsByOthers(said, "spectra")).toEqual(["r2", "r4"]);
  });
  it("stands with the reply it led to, as a note", () => {
    const [question, answer] = withThoughts(turn(1, 1), new Map([["r1", "The cell matters."]]));
    expect(question).toEqual(turn(1, 1)[0]);
    expect(String(answer!.content)).toMatch(/^\(Thought on the way[^\n]*\)\nThe cell matters\.\n\nAnswer 1/);
  });
});
