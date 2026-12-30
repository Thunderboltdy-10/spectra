// @vitest-environment node
import { describe, expect, it } from "vitest";
import { codeOutline } from "@/features/spectra/ai/harness/authoring/code";
import { SlowExpressionError, testedWithin } from "@/lib/timed-regexp";

describe("an expression somebody else wrote", () => {
  it("answers as any other", () => {
    expect(testedWithin("^b(?<x>.)\\k<x>$", "gi", ["boo", "bar", "", "BEE"])).toEqual([true, false, false, true]);
    expect(testedWithin("a", "", [])).toEqual([]);
    expect(() => testedWithin("(", "", ["a"])).toThrow(SyntaxError);
  });

  it("is given up on when it takes too long, wherever it is used", () => {
    const started = performance.now();
    expect(() => testedWithin("(a+)+$", "", [`${"a".repeat(60)}b`])).toThrow(SlowExpressionError);
    const code = { runtime: "browser", files: [{ id: "f", path: "a.js", source: `// ${"a".repeat(60)}b`, language: "javascript" }], entryFileId: "f" };
    expect(() => codeOutline(code, { find: "/(a+)+$/" })).toThrow(/takes too long/);
    expect(codeOutline(code, { find: "/a{60}b/" })).toContain("a.js:1");
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
