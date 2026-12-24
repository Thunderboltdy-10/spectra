import { describe, expect, it } from "vitest";
import { filenameFromRelativePath, openTitleOf } from "../../../../shared/native-filename";

describe("native Library identity", () => {
  it("uses the path basename, not a heading buried in the document", () => {
    expect(
      filenameFromRelativePath("IBDP1/Exercises/P5V1-Exercises-card6.docx"),
    ).toBe("P5V1-Exercises-card6.docx");
    expect(filenameFromRelativePath("P5V1-Exercises-control.docx")).toBe(
      "P5V1-Exercises-control.docx",
    );
    expect(
      filenameFromRelativePath("folder\\nested\\P5V1-Exercises-control.docx"),
    ).toBe("P5V1-Exercises-control.docx");
  });

  it("shows the person's own title until the file is renamed elsewhere", () => {
    expect(openTitleOf("Essay", "Essay.docx", "docx")).toBe("Essay");
    expect(openTitleOf("Essay", "Essay (2).docx", "docx")).toBe("Essay");
    expect(openTitleOf("Energy: what is ATP?", "Energy - what is ATP", "docx")).toBe("Energy: what is ATP?");
    expect(openTitleOf("Essay", "Essay final.docx", "docx")).toBe("Essay final");
    // Made in Spectra, no file: its title is its name.
    expect(openTitleOf("Essay", "Something older")).toBe("Essay");
  });
});
