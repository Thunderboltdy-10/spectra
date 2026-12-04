import { describe, expect, it } from "vitest";
import {
  createEmptyExtraction,
  createEmptyFoundryContent,
  establishedFacets,
  evidenceBrief,
  nextFacetPlan,
  projectFoundryToLegacy,
  type EvidenceBinding,
} from "..";

function rubric(): EvidenceBinding {
  const extraction = createEmptyExtraction("src-1", "rubric", 1);
  extraction.criteria = [
    {
      id: "d",
      name: "Criterion D: Key concept",
      description: "Links a key concept to the article.",
      levels: [
        { label: "1", value: 1, descriptor: "A key concept is identified and there has been an attempt to link it." },
        { label: "3", value: 3, descriptor: "The link to the article is fully explained." },
      ],
      evidenceSpanIds: [],
    },
  ];
  extraction.rules = [
    { id: "r1", statement: "Record whole-number marks only.", strength: "must", evidenceSpanIds: [] },
    { id: "r2", statement: "Mention optional extras.", strength: "may", evidenceSpanIds: [] },
  ];
  extraction.edgeCases = [
    { id: "e1", situation: "Only one commentary is supplied.", expectedHandling: "Do not score Criterion F.", evidenceSpanIds: [] },
  ];
  return { id: "b1", sourceId: "src-1", kind: "rubric", label: "Economics SL assessment and IA", confirmed: true, extraction };
}

describe("evidenceBrief", () => {
  it("gives each criterion its levels, the binding rules and the named cases", () => {
    const brief = evidenceBrief([rubric()]);
    expect(brief).toContain('From "Economics SL assessment and IA":');
    expect(brief).toContain("Criterion D: Key concept (out of 3)");
    expect(brief).toContain("1: A key concept is identified");
    expect(brief).toContain("3: The link to the article is fully explained.");
    expect(brief).toContain("Must: Record whole-number marks only.");
    expect(brief).not.toContain("optional extras");
    expect(brief).toContain("When Only one commentary is supplied: Do not score Criterion F.");
  });

  it("is empty with no read sources and stays inside its limit", () => {
    expect(evidenceBrief([])).toBe("");
    expect(evidenceBrief([rubric()], 80).length).toBeLessThanOrEqual(80);
  });

  it("reaches a published agent's instructions", () => {
    const content = createEmptyFoundryContent();
    content.foundry.evidenceBindings = [rubric()];
    const projected = projectFoundryToLegacy(content) as unknown as { instructions: { text: string } };
    expect(projected.instructions.text).toContain("Work from these sources");
    expect(projected.instructions.text).toContain("Criterion D: Key concept");
  });
});

describe("establishedFacets", () => {
  it("counts the foundation answers, so the interview never asks them again", () => {
    const content = createEmptyFoundryContent();
    const mission = {
      ...content.foundry.mission,
      objective: "Assess IB Economics IA commentaries against the official criteria.",
      interactionStyle: { ...content.foundry.mission.interactionStyle, voiceCharacteristics: ["direct"] },
    };
    const covered = establishedFacets(mission, content.foundry.state);
    expect(covered.has("objective")).toBe(true);
    expect(covered.has("interaction")).toBe(true);
    const plan = nextFacetPlan(mission, content.foundry.state);
    expect(plan?.facet).not.toBe("objective");
    expect(plan?.facet).not.toBe("interaction");
  });

  it("leaves a thin objective open", () => {
    const content = createEmptyFoundryContent();
    const mission = { ...content.foundry.mission, objective: "Marks IAs." };
    expect(establishedFacets(mission, content.foundry.state).has("objective")).toBe(false);
  });
});
