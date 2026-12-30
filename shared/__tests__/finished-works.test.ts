import { describe, expect, it } from "vitest";
import { WORDS_MAX, finishedWorksPrompt, readFinishedWorks } from "../finished-works";

const asked = [{ id: "a" }, { id: "b" }];

describe("what was done in finished works", () => {
  it("gives the model only what there is", () => {
    const [, user] = finishedWorksPrompt([{ id: "a", title: "Sugar tax", goal: "", decisions: [], lastState: "", made: [{ title: "Price data", type: "data_table", role: "evidence" }], said: [{ by: "them", text: "Done" }] }]);
    expect(JSON.parse(user!.content)).toEqual({ works: [{ id: "a", title: "Sugar tax", made: ["Price data (data table, evidence)"], endOfItsChat: ["They: Done"] }] });
  });

  it("keeps one answer for each work that was asked about", () => {
    const answer = 'Here: {"works":[{"id":"a","words":" You wrote it —  with two graphs. "},{"id":"a","words":"Again."},{"id":"z","words":"Not theirs."},{"id":"b","words":""},null]}';
    expect(readFinishedWorks(answer, asked)).toEqual([{ workUnitId: "a", words: "You wrote it, with two graphs." }]);
  });

  it("is nothing when the answer can't be read", () => {
    expect(readFinishedWorks("I can't do that.", asked)).toEqual([]);
    expect(readFinishedWorks('{"works":"none"}', asked)).toEqual([]);
  });

  it("ends on a whole sentence when it runs too long", () => {
    const [told] = readFinishedWorks(JSON.stringify({ works: [{ id: "a", words: `${"You wrote a part of it. ".repeat(40)}` }] }), asked);
    expect(told!.words.length).toBeLessThanOrEqual(WORDS_MAX);
    expect(told!.words.endsWith("it.")).toBe(true);
  });
});
