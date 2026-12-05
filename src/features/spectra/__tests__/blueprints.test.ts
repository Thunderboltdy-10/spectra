import { describe, expect, it } from "vitest";
import { WORK_TYPE_KEYS } from "@/features/spectra/artifacts/types";
import {
  listBlueprints,
  requireBlueprint,
  validateBlueprintContent,
} from "@/features/spectra/artifacts/blueprint-catalog";
import { blueprintChoices } from "@/features/spectra/components/artifact-blueprint-sheet";

describe("Spectra blueprint registry", () => {
  it("registers only creatable first-class work blueprints", () => {
    expect(listBlueprints().map((blueprint) => blueprint.key)).toEqual([
      ...WORK_TYPE_KEYS,
    ]);
  });

  it("offers every creatable type except agents from Library New, most made first", () => {
    const keys = blueprintChoices.map((choice) => choice.key);
    // Agents are made in Agents.
    expect([...keys].sort()).toEqual(WORK_TYPE_KEYS.filter((key) => key !== "agent").sort());
    expect(keys.slice(0, 3)).toEqual(["document", "presentation", "whiteboard"]);
  });

  it("rejects unknown blueprint keys", () => {
    expect(() => requireBlueprint("diagram")).toThrow("Unknown artifact blueprint");
  });

  it("validates flashcard decks as one artifact payload", () => {
    const result = validateBlueprintContent("flashcard_deck", {
      cards: Array.from({ length: 30 }, (_, index) => ({
        id: `card-${index}`,
        front: `Front ${index}`,
        back: `Back ${index}`,
      })),
      settings: { shuffle: true, revealMode: "click" },
    });

    expect(result.success).toBe(true);
  });
});
