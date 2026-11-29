import { describe, expect, it } from "vitest";
import {
  changedLineRange,
  planTextTransition,
  pointForOffset,
} from "../collaboration/text-transition";

function frames(before: string, after: string, code = false) {
  const plan = planTextTransition(before, after, code ? { code: true } : {});
  expect(plan).not.toBeNull();
  return plan!;
}

describe("planTextTransition", () => {
  it("returns null for a no-op so nothing animates without a change", () => {
    expect(planTextTransition("same", "same")).toBeNull();
  });

  it("ends on the exact target value", () => {
    const plan = frames("Old summary", "New summary text");
    expect(plan.frames[plan.frames.length - 1]!.value).toBe("New summary text");
  });

  it("never emits a partial word", () => {
    // The naive diff of colour -> color leaves "colr"; snapping to token
    // boundaries must replace the whole word instead.
    const plan = frames("The colour of the sky", "The color of the sky");
    for (const frame of plan.frames) {
      expect(frame.value).not.toContain("colr");
      expect(frame.value).not.toMatch(/\bcolo\b/);
    }
  });

  it("preserves the untouched prefix and suffix in every frame", () => {
    const before = "Intro sentence. The middle claim is wrong. Closing note.";
    const after =
      "Intro sentence. The middle claim is now correct. Closing note.";
    const plan = frames(before, after);
    for (const frame of plan.frames) {
      expect(frame.value.startsWith("Intro sentence.")).toBe(true);
      expect(frame.value.endsWith("Closing note.")).toBe(true);
    }
  });

  it("clears the old span before typing, so text never overlaps", () => {
    const plan = frames("alpha beta gamma", "alpha delta gamma");
    const select = plan.frames.find((frame) => frame.phase === "select");
    const remove = plan.frames.find((frame) => frame.phase === "delete");
    expect(select?.value).toBe("alpha beta gamma");
    expect(remove?.value).toContain("alpha");
    expect(remove?.value).toContain("gamma");
    expect(remove?.value).not.toContain("beta");
    expect(remove?.value).not.toContain("delta");
  });

  it("marks the selection span over the old content, not the new", () => {
    const plan = frames("alpha beta gamma", "alpha delta gamma");
    const select = plan.frames.find((frame) => frame.phase === "select")!;
    const span = select.span!;
    expect(select.value.slice(span.start, span.end)).toContain("beta");
  });

  it("skips selection and deletion for a pure insertion", () => {
    const plan = frames("alpha gamma", "alpha beta gamma");
    expect(plan.frames.some((frame) => frame.phase === "select")).toBe(false);
    expect(plan.frames.some((frame) => frame.phase === "insert")).toBe(true);
  });

  it("handles pure deletion without typing anything back", () => {
    const plan = frames("alpha beta gamma", "alpha gamma");
    expect(plan.frames[plan.frames.length - 1]!.value).toBe("alpha gamma");
    expect(plan.frames.some((frame) => frame.phase === "type")).toBe(false);
  });

  it("splits code on line boundaries so no frame shows a broken statement", () => {
    const before = "const a = 1;\nconst b = 2;\nreturn a + b;";
    const after =
      "const a = 1;\nconst b = 20;\nconst c = 3;\nreturn a + b + c;";
    const plan = frames(before, after, true);
    for (const frame of plan.frames) {
      // Every line in every frame is either empty or terminated.
      const lines = frame.value.split("\n").filter((line) => line.trim());
      for (const line of lines) {
        expect(line.trim().endsWith(";")).toBe(true);
      }
    }
  });

  it("bounds the frame count so long rewrites stay readable", () => {
    const before = "short";
    const after = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ");
    const plan = frames(before, after);
    // At most 14 typed chunks, plus the select, delete and settle beats.
    expect(plan.frames.length).toBeLessThanOrEqual(18);
  });

  it("keeps the total budget inside a human rhythm", () => {
    const small = frames("a", "b");
    expect(small.totalMs).toBeLessThan(900);
    const large = frames(
      "old",
      Array.from({ length: 400 }, (_, i) => `w${i}`).join(" "),
    );
    // Fast model output becomes readable, never a crawl.
    expect(large.totalMs).toBeLessThanOrEqual(1900);
  });

  it("reports the changed span in final-value coordinates", () => {
    const before = "alpha beta gamma";
    const after = "alpha delta gamma";
    const plan = frames(before, after);
    expect(after.slice(plan.changed.start, plan.changed.end)).toContain(
      "delta",
    );
  });

  it("survives replacing everything", () => {
    const plan = frames("completely different", "nothing alike here");
    expect(plan.frames[plan.frames.length - 1]!.value).toBe(
      "nothing alike here",
    );
  });

  it("survives an empty starting value", () => {
    const plan = frames("", "First words");
    expect(plan.frames[plan.frames.length - 1]!.value).toBe("First words");
  });

  it("survives clearing to empty", () => {
    const plan = frames("Some words", "");
    expect(plan.frames[plan.frames.length - 1]!.value).toBe("");
  });

  it("never leaves unbalanced quotes mid-transition in a quoted value", () => {
    const before = 'title: "Old Heading"';
    const after = 'title: "A New Heading"';
    const plan = frames(before, after, true);
    for (const frame of plan.frames) {
      const quotes = (frame.value.match(/"/g) ?? []).length;
      expect(quotes % 2).toBe(0);
    }
  });
});

describe("line helpers", () => {
  it("locates the changed line range", () => {
    expect(changedLineRange("a\nb\nc", "a\nB\nc")).toEqual({
      start: 1,
      end: 1,
    });
    expect(changedLineRange("a\nb", "a\nb")).toBeNull();
  });

  it("converts flat offsets into line and column", () => {
    expect(pointForOffset("abc\ndefgh", 6)).toEqual({ line: 1, offset: 2 });
    expect(pointForOffset("abc", 2)).toEqual({ line: 0, offset: 2 });
  });
});
