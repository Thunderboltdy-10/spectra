import { describe, expect, it } from "vitest";
import { count, pickedSummary } from "../organization/add-sheet";

describe("The Add sheet's footer", () => {
  it("says what is ticked in plain counts, leaving out what there is none of", () => {
    expect(pickedSummary([[3, "file"], [1, "folder"]])).toBe("3 files, 1 folder");
    expect(pickedSummary([[1, "file"], [0, "folder"]])).toBe("1 file");
    expect(pickedSummary([[0, "file"], [2, "folder"]])).toBe("2 folders");
    expect(pickedSummary([[0, "file"]])).toBe("");
  });

  it("counts with the right word", () => {
    expect(count(1, "page")).toBe("1 page");
    expect(count(4, "page")).toBe("4 pages");
  });
});
