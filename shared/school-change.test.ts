import { describe, expect, it } from "vitest";
import { condenseDiff, diffSize, diffWords, mergeSchoolChange } from "./school-change";

describe("school changes", () => {
  it("joins two unread updates and drops one that was undone", () => {
    const first = mergeSchoolChange(undefined, [{ field: "due", before: 1, after: 2 }], 10);
    expect(mergeSchoolChange(first, [{ field: "due", before: 2, after: 3 }], 20)).toEqual({ at: 20, kind: "changed", fields: [{ field: "due", before: 1, after: 3 }] });
    expect(mergeSchoolChange(first, [{ field: "due", before: 2, after: 1 }], 20)).toBeUndefined();
    expect(mergeSchoolChange({ at: 1, kind: "removed" }, [], 20)).toBeUndefined();
  });

  it("compares by word and folds what stayed", () => {
    const parts = diffWords("Read chapters one and two", "Read chapters one to four");
    expect(parts.map((part) => `${part.kind}:${part.text}`)).toEqual(["same:Read chapters one ", "removed:and", "added:to", "same: ", "removed:two", "added:four"]);
    expect(diffSize(parts)).toEqual({ added: 2, removed: 2 });
    const long = "word ".repeat(80);
    const folded = condenseDiff(diffWords(`${long}end`, `${long}finish`));
    expect(folded[0]!.text.length).toBeLessThan(60);
  });
});
