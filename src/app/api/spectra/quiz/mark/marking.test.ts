import { describe, expect, it } from "vitest";
import { MARKER_AGENT_ID, builtinAgent } from "../../../../../../shared/agents/builtin";
import { markingMessages, parseMarks, type PendingQuestion } from "./marking";

const question = (number: number, points: number): PendingQuestion => ({
  questionId: `q${number}`,
  number,
  type: "short_answer",
  prompt: "Explain osmosis.",
  points,
  answer: "Movement of water across a partially permeable membrane.",
  response: "Water moves",
  responseKey: `r${number}`,
});

const GENERAL_MARKER = builtinAgent(MARKER_AGENT_ID)!;

describe("quiz marking", () => {
  it("keeps marks inside the points, in halves, and drops what it left out", () => {
    const questions = [question(1, 2), question(2, 3), question(3, 1)];
    const marks = parseMarks(
      `Here you go: {"marks":[{"question":1,"awarded":5,"feedback":"Full marks."},{"question":2,"awarded":1.3,"feedback":"Name the membrane."},{"question":3,"awarded":1}]}`,
      questions,
    );
    expect(marks.map((mark) => [mark.question.number, mark.awarded])).toEqual([
      [1, 2],
      [2, 1.5],
    ]);
    expect(parseMarks("not json", questions)).toEqual([]);
  });

  it("tells the Marker about the student only for how it words feedback", () => {
    const [withNotes] = markingMessages(GENERAL_MARKER, [question(1, 2)], "", "Osmosis", "Prefers short, direct feedback.");
    expect(withNotes!.content).toContain("Mark against the scheme whatever they say");
    expect(withNotes!.content).toContain("Prefers short, direct feedback.");
    const [without] = markingMessages(GENERAL_MARKER, [question(1, 2)], "", "Osmosis");
    expect(without!.content).not.toContain("notes about this student");
  });
});
