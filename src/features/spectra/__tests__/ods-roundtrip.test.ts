// @vitest-environment jsdom
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { exportOds, importOds, odfFormula, spectraFormula } from "../sheets/ods";
import type { SheetsContent } from "../sheets/model";

const workbook = (cells: SheetsContent["sheets"][number]["cells"], mergedRanges: string[] = []): SheetsContent =>
  ({
    workbook: { calculationMode: "automatic", locale: "en-GB" },
    activeSheetId: "s",
    sheets: [{ id: "s", name: "Data", cells, tables: [], charts: [], rowCount: 100, columnCount: 26, hiddenRows: [], hiddenColumns: [], columnWidths: {}, rowHeights: {}, mergedRanges, conditionalFormats: [] }],
  }) as unknown as SheetsContent;

const roundTrip = async (content: SheetsContent) => {
  const bytes = exportOds(content);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return (await importOds(buffer, content)).next.sheets[0]!;
};

describe("OpenDocument formulas", () => {
  it("keep fixed references, text in quotes and function names", () => {
    expect(spectraFormula('=SUM($A$1:A3,B$2)&"a;b,c"')).toBe('of:=SUM([.$A$1:.A3];[.B$2])&"a;b,c"');
    expect(spectraFormula("=LOG10(A1)+'My sheet'!B2")).toBe("of:=LOG10([.A1])+['My sheet'.B2]");
    expect(odfFormula('of:=SUM([.$A$1:.A3];[.B$2])&"a;b,c"')).toBe('=SUM($A$1:A3,B$2)&"a;b,c"');
    expect(odfFormula("of:=[$'My sheet'.$B$2]+[$Data.C1:.C4]")).toBe("='My sheet'!$B$2+Data!C1:C4");
  });

  it("come back as they were, with notes, merged cells and dates", async () => {
    const sheet = await roundTrip(
      workbook(
        {
          A1: { value: 2, note: "Check this\nsecond line" },
          A2: { value: 3 },
          B1: { formula: '=$A$1*A2&"; done"', value: "6; done" },
          C1: { value: 45_000, format: { numberFormat: "date" } },
          D1: { value: "Merged" },
          A20000: { value: "last" },
        },
        ["D1:E2"],
      ),
    );
    expect(sheet.cells.A1).toMatchObject({ value: 2, note: "Check this\nsecond line" });
    expect(sheet.cells.B1?.formula).toBe('=$A$1*A2&"; done"');
    expect(sheet.cells.C1).toMatchObject({ value: 45_000, format: { numberFormat: "date" } });
    expect(sheet.mergedRanges).toEqual(["D1:E2"]);
    expect(sheet.cells.A20000?.value).toBe("last");
  });

  it("write empty rows as one repeated row", () => {
    const bytes = exportOds(workbook({ A1: { value: 1 }, B20000: { value: 2 } }));
    const xml = strFromU8(unzipSync(bytes)["content.xml"]!);
    expect(xml.length).toBeLessThan(2_000);
    expect(xml).toContain('table:number-rows-repeated="19998"');
  });
});
