import { describe, expect, it } from "vitest";
import { EXPORT_KINDS, exportFileNames, exportFormats, exportPlan, formatFor, formatsOf, skippedWords } from "../export-plan";

const work = (title: string, kind: string) => ({ artifactId: title, title, kind });

describe("what a work can become", () => {
  it("offers a quiz the formats other quiz tools take", () => {
    expect(formatsOf("quiz")).toEqual(expect.arrayContaining(["pdf", "print", "moodle", "qti", "kahoot", "csv", "json"]));
    expect(formatsOf("flashcard_deck").slice(0, 2)).toEqual(["anki", "quizlet"]);
  });

  it("can print every type", () => {
    for (const kind of EXPORT_KINDS) expect(formatsOf(kind)).toContain("print");
  });

  it("offers a mixture what makes sense for all of it", () => {
    expect(exportFormats([work("Essay", "document"), work("Cards", "flashcard_deck")])).toEqual(["pdf", "print", "office", "google", "onedrive", "png"]);
    expect(formatFor("flashcard_deck", "office")).toBe("pdf");
    expect(formatFor("sheets", "png")).toBe("pdf");
  });
});

describe("exportPlan", () => {
  it("leaves out what can't be exported and says so", () => {
    const plan = exportPlan([work("Essay", "document"), work("Tasks", "planner_task")], "pdf");
    expect(plan.ready.map((item) => item.title)).toEqual(["Essay"]);
    expect(skippedWords(plan.skipped)).toBe("“Tasks” has nothing to export, so it was left out.");
  });

  it("joins anything into one PDF, and only documents into one Word file", () => {
    expect(exportPlan([work("Essay", "document"), work("Deck", "presentation"), work("Marks", "sheets"), work("Quiz", "quiz")], "pdf").canBeOne).toBe(true);
    expect(exportPlan([work("A", "document"), work("B", "document")], "word").canBeOne).toBe(true);
    expect(exportPlan([work("A", "document"), work("Quiz", "quiz")], "word").canBeOne).toBe(false);
    expect(exportPlan([work("A", "document"), work("Deck", "presentation")], "office").canBeOne).toBe(false);
  });
});

describe("exportFileNames", () => {
  it("makes safe names that never repeat", () => {
    expect(exportFileNames(["Essay", "essay", "A/B: notes", ""], "pdf")).toEqual(["Essay.pdf", "essay (2).pdf", "A-B- notes.pdf", "Untitled.pdf"]);
    expect(exportFileNames(["Marks.xlsx", "Talk.PPTX"], "pdf")).toEqual(["Marks.pdf", "Talk.pdf"]);
  });
});
