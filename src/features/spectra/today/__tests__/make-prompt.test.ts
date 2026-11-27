import { describe, expect, it } from "vitest";
import { makePrompt } from "../daily-brief";

describe("makePrompt", () => {
  it("drops an answer key from a quiz prompt, since the quiz keeps its answers", () => {
    expect(
      makePrompt(
        "Make a 10-question quiz on cell biology for Biology HL, covering membranes and transport, then put the answers with brief explanations in a separate answer key.",
        "quiz",
      ),
    ).toBe("Make a 10-question quiz on cell biology for Biology HL, covering membranes and transport.");
    expect(makePrompt("Make a quiz on vectors. Put the answers with brief explanations in a separate answer key. Mix levels.", "quiz")).toBe(
      "Make a quiz on vectors. Mix levels.",
    );
  });

  it("names the kind of work when the prompt does not", () => {
    expect(makePrompt("Twelve questions on the French Revolution", "quiz")).toBe("Make a quiz: Twelve questions on the French Revolution");
    expect(makePrompt("Make 20 flashcards on enzymes", "flashcard_deck")).toBe("Make 20 flashcards on enzymes");
  });

  it("leaves a document's answers alone", () => {
    expect(makePrompt("Make a document with worked answers in a separate answer key.", "document")).toBe(
      "Make a document with worked answers in a separate answer key.",
    );
  });
});
