import { describe, expect, it } from "vitest";
import { freshSteps, nextStepsOf, readNextStep, splitNextSteps, withoutNextSteps } from "../ai/next-steps";

describe("next steps after a reply", () => {
  it("takes the line off the reply and keeps up to three steps", () => {
    const { content, steps } = splitNextSteps("Photosynthesis makes glucose.\n\n⟦next: Quiz me on it | Make flashcards | Explain the light reactions | One more⟧");
    expect(content).toBe("Photosynthesis makes glucose.");
    expect(steps).toEqual(["Quiz me on it", "Make flashcards", "Explain the light reactions"]);
  });

  it("leaves a reply without the line as it is", () => {
    expect(splitNextSteps("Just an answer.")).toEqual({ content: "Just an answer.", steps: [] });
  });

  it("copes with a line that never closed", () => {
    expect(splitNextSteps("Done.\n⟦next: Try a harder one")).toEqual({ content: "Done.", steps: ["Try a harder one"] });
  });

  it("hides the line while it streams, even half written", () => {
    expect(withoutNextSteps("Answer.\n⟦ne")).toBe("Answer.");
    expect(withoutNextSteps("Answer.\n⟦next: Quiz")).toBe("Answer.");
    expect(withoutNextSteps("Answer with ⟦ inside")).toBe("Answer with ⟦ inside");
  });

  it("reads only strings from saved metadata", () => {
    expect(nextStepsOf({ nextSteps: ["A", 3, " ", "B"] })).toEqual([
      { text: "A", kind: "ask" },
      { text: "B", kind: "ask" },
    ]);
    expect(nextStepsOf(undefined)).toEqual([]);
  });

  it("reads what a step makes off its front, and leaves other colons alone", () => {
    expect(readNextStep("quiz: Quiz me on cell division")).toEqual({ text: "Quiz me on cell division", kind: "quiz" });
    expect(readNextStep("Flashcards:  Make cards on mitosis")).toEqual({ text: "Make cards on mitosis", kind: "flashcard_deck" });
    expect(readNextStep("email: Draft a reply to Ms Okafor")).toEqual({ text: "Draft a reply to Ms Okafor", kind: "mail" });
    expect(readNextStep("Why: is it so?")).toEqual({ text: "Why: is it so?", kind: "ask" });
    expect(readNextStep("Explain crossing over")).toEqual({ text: "Explain crossing over", kind: "ask" });
  });
});

describe("doing it again at a set time", () => {
  const offered = (...steps: string[]) => ({ metadata: { nextSteps: steps } });
  it("is a step of its own kind", () => {
    expect(readNextStep("schedule: Do this every Monday")).toEqual({ text: "Do this every Monday", kind: "schedule" });
  });
  it("is offered once in a thread, and leaves the other steps alone", () => {
    const steps = nextStepsOf(offered("schedule: Do this every Monday", "Explain the second one").metadata);
    expect(freshSteps(steps, [{}, offered("quiz: Quiz me")])).toHaveLength(2);
    expect(freshSteps(steps, [offered("schedule: Do this every day")])).toEqual([{ text: "Explain the second one", kind: "ask" }]);
  });
});
