import { describe, expect, it } from "vitest";
import { exportFileNames, exportPlan, skippedWords } from "../export-plan";

const work = (title: string, kind: string) => ({ artifactId: title, title, kind });

describe("exportPlan", () => {
  it("leaves out what can't be exported and says so", () => {
    const plan = exportPlan([work("Essay", "document"), work("Quiz", "quiz")], "pdf");
    expect(plan.ready.map((item) => item.title)).toEqual(["Essay"]);
    expect(skippedWords(plan.skipped)).toBe("“Quiz” can’t be exported yet, so it’s left out.");
  });

  it("joins anything into one PDF", () => {
    expect(exportPlan([work("Essay", "document"), work("Deck", "presentation"), work("Marks", "sheets")], "pdf").canBeOne).toBe(true);
  });

  it("joins only documents into one Office file", () => {
    expect(exportPlan([work("A", "document"), work("B", "document")], "office").canBeOne).toBe(true);
    const mixed = exportPlan([work("A", "document"), work("Deck", "presentation")], "office");
    expect(mixed.canBeOne).toBe(false);
    expect(mixed.officeNames).toEqual(["Word", "PowerPoint"]);
  });
});

describe("exportFileNames", () => {
  it("makes safe names that never repeat", () => {
    expect(exportFileNames(["Essay", "essay", "A/B: notes", ""], "pdf")).toEqual(["Essay.pdf", "essay (2).pdf", "A-B- notes.pdf", "Untitled.pdf"]);
    expect(exportFileNames(["Marks.xlsx", "Talk.PPTX"], "pdf")).toEqual(["Marks.pdf", "Talk.pdf"]);
  });
});
