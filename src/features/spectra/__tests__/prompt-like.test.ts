import { describe, expect, it } from "vitest";
import { looksLikePrompt } from "../find/prompt-like";

describe("looksLikePrompt", () => {
  it("keeps names and short searches as finds", () => {
    expect(looksLikePrompt("")).toBe(false);
    expect(looksLikePrompt("Enzymes.docx")).toBe(false);
    expect(looksLikePrompt("Germany Fiscal Expansion")).toBe(false);
    expect(looksLikePrompt("what is photosynthesis?")).toBe(false);
    expect(looksLikePrompt("Why the Weimar Republic failed")).toBe(false);
  });

  it("reads longer typing as a request, whatever its punctuation", () => {
    expect(looksLikePrompt("make me a quiz on cell biology")).toBe(true);
    expect(looksLikePrompt("summarise my notes from this week for the exam")).toBe(true);
    expect(looksLikePrompt("photosynthesis lightdependent reactions explanation")).toBe(true);
    expect(looksLikePrompt("first line\nsecond")).toBe(true);
  });
});
