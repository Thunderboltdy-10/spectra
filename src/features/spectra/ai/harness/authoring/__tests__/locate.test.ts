import { describe, expect, it } from "vitest";
import { applyDocumentEdits } from "../document";
import { authorEdit } from "..";
import { healLatexEscapes } from "../locate";
import { documentFromMarkdown } from "../document";

const documentToEdit = (markdown: string) => ({ content: documentFromMarkdown(markdown) });

describe("finding where a document edit lands", () => {
  const base = "# Title\n\nThe **quick** brown fox\njumps over.\n\nA second paragraph that goes on for a while and then ends here.\n\n- one\n- two";

  it("replaces a passage from its first words to its last", () => {
    const text = applyDocumentEdits(base, [{ op: "replace", from: "A second", to: "ends here.", replace: "Shorter." }]);
    expect(text).toContain("Shorter.");
    expect(text).not.toContain("goes on");
  });

  it("replaces as far as a heading it is told to stop at, and never takes the heading of the next section with it", () => {
    const report = "# Report\n\n## Results\n\nThe mean was 410 s.\n\n## Conclusion\n\nFastest at 40 °C.";
    const text = applyDocumentEdits(report, [{ op: "replace", from: "The mean was", to: "Conclusion", replace: "It fell to 122 s." }]);
    expect(text).toBe("# Report\n\n## Results\n\nIt fell to 122 s.\n\n## Conclusion\n\nFastest at 40 °C.");
    // Written again in the new text, it is the new one that stays.
    expect(applyDocumentEdits(report, [{ op: "replace", from: "The mean was", to: "## Conclusion", replace: "It fell.\n\n## Conclusion" }]))
      .toBe("# Report\n\n## Results\n\nIt fell.\n\n## Conclusion\n\nFastest at 40 °C.");
    // A heading named on its own is what goes.
    expect(applyDocumentEdits(report, [{ op: "replace", from: "Conclusion", to: "Conclusion", replace: "What it shows" }])).toContain("What it shows\n\nFastest");
  });

  it("asks again when the end of a passage only stands in a later section", () => {
    const report = "## Results\n\nThe mean was 540 s at 60 °C.\n\n## Conclusion\n\nIt took 540 s. More tests would help.";
    const edit = (replace: string, from = "The mean was") => applyDocumentEdits(report, [{ op: "replace", from, to: "540 s.", replace }]);
    expect(() => edit("It was 402 s.")).toThrow(/first found under "Conclusion".*take out the heading "Conclusion".*This edit was left out/u);
    expect(() => edit("## Results\n\nIt was 402 s.", "## Results")).toThrow(/take out the heading "Conclusion"/u);
    // Both sections written anew, or a stretch taken out on purpose, is as asked.
    expect(edit("It was 402 s.\n\n## What it shows\n\nIt took 402 s.")).toContain("## What it shows\n\nIt took 402 s. More tests");
    expect(edit("")).not.toContain("Conclusion");
  });

  it("says which headings an edit took out", () => {
    const { content } = documentToEdit("# Report\n\n## Results\n\nThe mean was 410 s.\n\n## Conclusion\n\nFastest at 40 °C.");
    const renamed = authorEdit("document", content, [{ op: "replace", find: "Conclusion", replace: "Conclusions" }], { timeZone: "Europe/Madrid" });
    expect(renamed.readback).not.toContain("Headings taken out");
    const gone = authorEdit("document", content, [{ op: "delete_section", heading: "Conclusion" }], { timeZone: "Europe/Madrid" });
    expect(gone.readback).toContain('Headings taken out: "Conclusion".');
  });

  it("deletes when no replacement is given", () => {
    const text = applyDocumentEdits(base, [{ op: "replace", from: "A second", to: "ends here." }]);
    expect(text).not.toContain("second");
    expect(text).not.toContain("undefined");
  });

  it("finds a quote that dropped marks or joined lines, and leaves no mark dangling", () => {
    const text = applyDocumentEdits(base, [{ op: "replace", find: "The quick brown fox jumps over.", replace: "New line." }]);
    expect(text).toContain("New line.");
    expect(text).not.toContain("**");
  });

  it("takes whole marks when a range cuts through them", () => {
    const text = applyDocumentEdits("**Start** middle **end** tail", [{ op: "replace", from: "Start", to: "end", replace: "X" }]);
    expect(text).toBe("X tail");
  });

  it("finds typographic quotes and dashes", () => {
    const text = applyDocumentEdits("It\u2019s \u201Cfine\u201D \u2014 really", [{ op: "replace", find: `It's "fine" - really`, replace: "Yes" }]);
    expect(text).toBe("Yes");
  });

  it("finds list items quoted with the wrong numbers, and keeps the list's own", () => {
    const list = "## Method\n\n1. Set up the baths.\n2. Mix.\n3. Every 30 seconds, move one drop.\n4. Stop when it stays yellow.\n\nResults follow.";
    const placed = applyDocumentEdits(list, [{ op: "insert", after: "5. Every 30 seconds, move one drop.\n6. Stop when it stays yellow.", markdown: "The set-up is shown here." }]);
    expect(placed).toContain("4. Stop when it stays yellow.\n\nThe set-up is shown here.\n\nResults follow.");
    expect(applyDocumentEdits(list, [{ op: "replace", find: "5. Every 30 seconds, move one drop.", replace: "3. Every 20 seconds, move one drop." }]))
      .toContain("2. Mix.\n3. Every 20 seconds, move one drop.\n4. Stop");
    expect(applyDocumentEdits("- one\n- two\n- three", [{ op: "replace", find: "* two", replace: "- second" }])).toBe("- one\n- second\n- three");
    // Words that aren't there are still not found.
    expect(() => applyDocumentEdits(list, [{ op: "replace", find: "5. Boil it.", replace: "x" }])).toThrow(/is not in/);
  });

  it("says what is closest when the text is not there", () => {
    expect(() => applyDocumentEdits(base, [{ op: "replace", find: "A second paragraph that went on", replace: "x" }])).toThrow(
      /The closest text is: "A second paragraph/,
    );
  });

  it("shows each place an ambiguous quote matches", () => {
    expect(() => applyDocumentEdits("alpha one\n\nalpha two", [{ op: "replace", find: "alpha", replace: "x" }])).toThrow(
      /appears 2 times \("alpha one/,
    );
  });

  it("inserts after any unique text, not only a heading", () => {
    const text = applyDocumentEdits(base, [{ op: "insert", after: "goes on for a while", markdown: "Inserted." }]);
    expect(text.indexOf("Inserted.")).toBeGreaterThan(text.indexOf("ends here."));
    expect(text.indexOf("Inserted.")).toBeLessThan(text.indexOf("- one"));
  });

  it("names an unknown anchor with the headings there are", () => {
    expect(() => applyDocumentEdits(base, [{ op: "insert", after: "Nowhere at all", markdown: "x" }])).toThrow(/Headings: "Title"/);
  });
});

describe("applying edits one at a time", () => {
  const before = documentFromMarkdown("# A\n\nfirst paragraph\n\nsecond paragraph");

  it("keeps the edits that work and names the one that did not", () => {
    const result = authorEdit("document", before, [
      { op: "replace", find: "first", replace: "1st" },
      { op: "replace", find: "absent", replace: "x" },
      { op: "replace", find: "second", replace: "2nd" },
    ], { timeZone: "UTC" });
    expect(JSON.stringify(result.content)).toContain("1st");
    expect(JSON.stringify(result.content)).toContain("2nd");
    expect(result.failures).toHaveLength(1);
    expect(result.failures![0]).toMatch(/^Edit 2 \(replace\)/);
  });

  it("throws when none of them work", () => {
    expect(() => authorEdit("document", before, [{ op: "replace", find: "absent", replace: "x" }], { timeZone: "UTC" })).toThrow(/Edit 1 \(replace\)/);
  });
});

describe("putting LaTeX back after JSON ate a backslash", () => {
  it("restores commands that became control characters", () => {
    expect(healLatexEscapes("$\frac{1}{2}$ and $\beta$")).toBe("$\\frac{1}{2}$ and $\\beta$");
    expect(healLatexEscapes("$a \times b$, $\rho$, $x \neq y$")).toBe("$a \\times b$, $\\rho$, $x \\neq y$");
  });
  it("leaves real line breaks alone", () => {
    const text = "Costs $5\nother things\tcost $6\nnext";
    expect(healLatexEscapes(text)).toBe(text);
  });
});
