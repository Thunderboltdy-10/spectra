import { describe, expect, it } from "vitest";
import { changedRanges, foldUnchanged, wordDiff } from "../collaboration/word-diff";
import { humanizeNativeError, humanizePublicFailure } from "../bridge/humanize";

describe("word diff", () => {
  it("marks the words that changed and keeps the rest in order", () => {
    const segments = wordDiff("The mitochondria makes energy.", "The mitochondrion makes ATP.");
    expect(segments.filter((segment) => segment.kind === "removed").map((segment) => segment.text)).toEqual(["mitochondria", "energy"]);
    expect(segments.filter((segment) => segment.kind === "added").map((segment) => segment.text)).toEqual(["mitochondrion", "ATP"]);
    const rebuilt = (kind: "removed" | "added") =>
      segments.filter((segment) => segment.kind !== kind).map((segment) => segment.text).join("");
    expect(rebuilt("added")).toBe("The mitochondria makes energy.");
    expect(rebuilt("removed")).toBe("The mitochondrion makes ATP.");
  });

  it("folds long untouched text", () => {
    const long = "word ".repeat(200);
    const folded = foldUnchanged(wordDiff(`${long}old`, `${long}new`));
    expect(folded[0]!.text.length).toBeLessThan(100);
    expect(folded.some((segment) => segment.kind === "added" && segment.text === "new")).toBe(true);
  });

  it("places the changes in each text so both versions can be tinted where they differ", () => {
    const before = "The cell makes energy quickly.";
    const after = "The cell makes ATP quickly, every second.";
    const ranges = changedRanges(wordDiff(before, after));
    expect(ranges.before.map((span) => before.slice(span.start, span.end))).toEqual(["energy"]);
    expect(ranges.after.map((span) => after.slice(span.start, span.end)).join(" ")).toContain("ATP");
    for (const span of [...ranges.before, ...ranges.after]) expect(span.end).toBeGreaterThan(span.start);
    expect(changedRanges(wordDiff("same", "same"))).toEqual({ before: [], after: [] });
  });

  it("never shows a hidden server failure as it is", () => {
    for (const raw of ["Server Error", "[Request ID: 1a2b] Server Error", "[CONVEX M(x:y)] [Request ID: 9] Server Error Called by client"]) {
      expect(humanizePublicFailure(new Error(raw), "Word")).not.toMatch(/server error/i);
      expect(humanizeNativeError(new Error(raw), "Word")).not.toMatch(/server error/i);
    }
  });
});
