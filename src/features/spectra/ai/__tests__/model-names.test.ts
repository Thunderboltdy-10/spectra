import { describe, expect, it } from "vitest";
import { SHIPPED_FAMILIES } from "../../../../../shared/model-families";
import { modelFor, readChoice } from "../../../../../shared/models";
import { choiceWords } from "../model-names";

const offers = { claude: [{ id: "opus", label: "Opus 5.6" }, { id: "nova", label: "Nova 1" }], codex: [{ id: "gpt-6.2-sol", label: "GPT-6.2 Sol" }] };
const words = (text: string) => {
  const choice = readChoice(text)!;
  return choiceWords(choice, modelFor(choice, offers, SHIPPED_FAMILIES), SHIPPED_FAMILIES);
};

describe("a choice in words", () => {
  it("is a family, with the version it is today beside it", () => {
    expect(words("claude:opus")).toEqual({ maker: "claude", name: "Opus", now: "now 5.6" });
    expect(words("codex:sol")).toEqual({ maker: "codex", name: "Sol", now: "now GPT-6.2" });
    expect(words("claude:nova")).toEqual({ maker: "claude", name: "Nova", now: "now 1" });
    expect(words("claude:haiku")).toEqual({ maker: "claude", name: "Haiku", now: "not in your plan" });
  });
  it("is the version where that was named, and Spectra AI never has one", () => {
    expect(words("claude/claude-opus-5-5")).toEqual({ maker: "claude", name: "Opus 5.5", now: "only this version" });
    expect(words("spectra")).toEqual({ maker: "spectra", name: "Spectra AI" });
  });
});
