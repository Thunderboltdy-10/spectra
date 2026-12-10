import { describe, expect, it } from "vitest";
import { pastTenseProgressTitle } from "../components/progress-title";

describe("pastTenseProgressTitle", () => {
  it("leaves running titles unchanged", () => {
    expect(pastTenseProgressTitle("Preparing response", false)).toBe(
      "Preparing response",
    );
  });

  it("turns a leading -ing verb into -ed when completed", () => {
    expect(pastTenseProgressTitle("Preparing response", true)).toBe(
      "Prepared response",
    );
    expect(pastTenseProgressTitle("Mapping Spectra Launch Studio", true)).toBe(
      "Mapped Spectra Launch Studio",
    );
    expect(pastTenseProgressTitle("Building 10-question quiz", true)).toBe(
      "Built 10-question quiz",
    );
    expect(
      pastTenseProgressTitle("Loading the current artifact", true),
    ).toBe("Loaded the current artifact");
    expect(pastTenseProgressTitle("Reading source material", true)).toBe(
      "Read source material",
    );
    expect(pastTenseProgressTitle("Finding Library items", true)).toBe(
      "Found Library items",
    );
    expect(pastTenseProgressTitle("Keeping your request in focus", true)).toBe(
      "Kept your request in focus",
    );
    expect(pastTenseProgressTitle("Rewriting the overview", true)).toBe(
      "Rewrote the overview",
    );
    expect(pastTenseProgressTitle("Mapping the workspace", true)).toBe(
      "Mapped the workspace",
    );
  });

  it("knows the verbs Spectra's thinking and steps use", () => {
    expect(pastTenseProgressTitle("Drawing *Cell cycle*", true)).toBe("Drew Cell cycle");
    expect(pastTenseProgressTitle("Thinking it through", true)).toBe("Thought it through");
    expect(pastTenseProgressTitle("Applying the changes", true)).toBe("Applied the changes");
    expect(pastTenseProgressTitle("Displaying the result", true)).toBe("Displayed the result");
    expect(pastTenseProgressTitle("Considering options", true)).toBe("Considered options");
  });

  it("leaves words alone that only look like one", () => {
    for (const title of ["String theory notes", "Morning plan", "Something to check", "Pending tasks", "During the lab", "Meaning of entropy"])
      expect(pastTenseProgressTitle(title, true)).toBe(title);
  });

  it("leaves completed titles alone when the first word is not -ing", () => {
    expect(pastTenseProgressTitle("Ready to continue", true)).toBe(
      "Ready to continue",
    );
    expect(pastTenseProgressTitle("Changes approved", true)).toBe(
      "Changes approved",
    );
  });
});

describe("progressGlyph", () => {
  it("reads the kind of step from its title", async () => {
    const { progressGlyph } = await import("../components/progress-title");
    expect(progressGlyph('Searching the web for "IB deadlines"')).toBe("globe");
    expect(progressGlyph("Checking your email")).toBe("mail");
    expect(progressGlyph('Found 12 results for "cache"')).toBe("search");
    expect(progressGlyph("Looked through your library")).toBe("search");
    expect(progressGlyph("Editing your essay")).toBe("edit");
    expect(progressGlyph("Continued with Spectra")).toBe("arrowRight");
    expect(progressGlyph("Something new")).toBe("tool");
  });
});
