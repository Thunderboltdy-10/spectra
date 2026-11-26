import { describe, expect, it } from "vitest";
import { presentWork, workTypeMeta } from "../artifacts/presentation";

describe("presentWork", () => {
  it("shows a file Spectra opens as its own work as that work", () => {
    // The work's own kind, drawn with the Office app the file belongs to.
    expect(presentWork("resource", "Essay.docx")).toMatchObject({ label: workTypeMeta.document.label, glyph: "word" });
    expect(presentWork("resource", "Budget.XLSX")).toMatchObject({ label: workTypeMeta.sheets.label, glyph: "excel" });
    expect(presentWork("resource", "Talk.pptx")).toMatchObject({ label: workTypeMeta.presentation.label, glyph: "powerpoint" });
  });

  it("names a file it can't open by its kind", () => {
    expect(presentWork("resource", "Old.doc").label).toBe("Word document");
    expect(presentWork("resource", "Paper.pdf").label).toBe("PDF");
    expect(presentWork("resource", "mystery.bin")).toBe(workTypeMeta.resource);
  });
});
