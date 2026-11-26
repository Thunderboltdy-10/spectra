import { describe, expect, it } from "vitest";
import { changeCount, countLineChanges } from "../changes";

describe("what an edit changed", () => {
  it("counts lines that came and went, not lines that moved", () => {
    expect(countLineChanges(["a", "b", "c"], ["c", "a", "x", "", "y"])).toEqual({ added: 2, removed: 1 });
  });

  it("counts a new file whole and says nothing when nothing changed", () => {
    const content = { runtime: "javascript", entryFileId: "f", files: [{ id: "f", path: "main.js", language: "javascript", source: "a\nb\n" }] };
    expect(changeCount("code", null, content)).toEqual({ added: 2, removed: 0 });
    expect(changeCount("code", content, content)).toBeUndefined();
  });
});
