import { describe, expect, it } from "vitest";
import { suggestFolderName } from "./folder-name";

describe("the name suggested for a new folder", () => {
  it("is what the names share, wherever it stands in them", () => {
    expect(suggestFolderName(["Market failure essay", "Notes on market failure"])).toBe("Market failure");
    expect(suggestFolderName(["Germany Fiscal Expansion: draft.docx", "Germany Fiscal Expansion slides"])).toBe("Germany Fiscal Expansion");
  });
  it("never offers a joining word or a number alone", () => {
    expect(suggestFolderName(["Notes on the tax", "Notes on the cell"])).toBe("Notes on the tax");
    expect(suggestFolderName(["Lab 3", "Quiz 3"])).toBe("Lab 3");
  });
  it("falls back to the first name, cut to a few words", () => {
    expect(suggestFolderName(["Who pays for a sugar tax in the short run", "Enzymes"])).toBe("Who pays for a");
    expect(suggestFolderName(["", "…"])).toBe("New folder");
  });
});
