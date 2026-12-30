import { describe, expect, it } from "vitest";
import { XLSX_RECOGNIZED_FORMULAS, xlsxFormulaSupport } from "../lenses/xlsx-formula-support";
import { formatCalculatedCell, normalizeSheetsContent, sheetsCalculation, type SheetCell, type SheetScalar } from "../sheets/model";
import { formulaIdentity, plainFormula, typedFormula } from "../sheets/formula-text";
import { formatWithCode, generalNumber } from "../sheets/number-format";
import { formatAfterInput, parseCellInput } from "../sheets/operations";
// What LibreOffice Calc works out for the same cells and formulas.
import reference from "./fixtures/sheet-functions.json";

function workOut(cells: Record<string, unknown>, formulas: string[]) {
  const all: Record<string, SheetCell> = {};
  for (const [address, value] of Object.entries(cells)) all[address] = { value: value as SheetScalar };
  formulas.forEach((formula, i) => { all[`Z${i + 1}`] = { formula }; });
  const results = sheetsCalculation(normalizeSheetsContent({ sheets: [{ id: "s", name: "Sheet1", cells: all }], workbook: {} }));
  return formulas.map((_, i) => {
    const { value, error } = results.get(`s:Z${i + 1}`)!;
    return error ?? value;
  });
}

const results = Object.entries(reference.results) as Array<[string, SheetScalar]>;

describe("spreadsheet functions", () => {
  it("answer at once whatever they are asked", () => {
    const started = performance.now();
    const text = "a".repeat(300);
    expect(workOut({ A1: text, A2: "Abc", A3: "abd" }, [`=COUNTIF(A1:A3,"${"a*".repeat(25)}b")`, '=COUNTIF(A1:A3,"a?c")', '=COUNTIF(A1:A3,"a*")', '=COUNTIF(A1:A3,"*b*d")', '=COUNTIF(A1:A3,"a.*")', "=COMBIN(1000000000,500000000)", "=COMBIN(5,2)"]))
      .toEqual([0, 1, 3, 1, 0, expect.anything(), 10]);
    expect(performance.now() - started).toBeLessThan(1_500);
  });

  it("work out what another spreadsheet program does", () => {
    const mine = workOut(reference.cells, results.map(([formula]) => formula));
    const different = results.flatMap(([formula, expected], i) => {
      const got = mine[i];
      const same = typeof got === "number" && typeof expected === "number"
        ? Math.abs(got - expected) <= 1e-9 * Math.max(1, Math.abs(expected))
        : (got ?? "") === (expected ?? "");
      return same ? [] : [{ formula, got, expected }];
    });
    expect(different).toEqual([]);
  });

  it("covers every function whose result Spectra replaces with its own", () => {
    const called = new Set(results.flatMap(([formula]) => [...formula.matchAll(/([A-Z][A-Z0-9_.]*)\(/g)].map((match) => match[1]!)));
    const missing = [...XLSX_RECOGNIZED_FORMULAS].filter((name) => !called.has(name));
    // LibreOffice doesn't know XLOOKUP; `sheets-operations.test.ts` checks it by hand.
    expect(missing).toEqual(["XLOOKUP"]);
  });

  it("follows Excel, not LibreOffice, on TRUE inside a range", () => {
    expect(workOut({ A1: 1, A2: true, A3: 3 }, ["=AVERAGE(A1:A3)", "=COUNT(A1:A3)", "=MEDIAN(A1:A3)", '=CONCATENATE("a",TRUE)'])).toEqual([2, 2, 2, "aTRUE"]);
  });

  it("leaves to Excel what it cannot work out", () => {
    for (const formula of ["TEXT(A1,\"0.0\")", "UNIQUE(A1:A3)", "SUM(Table1[Mass])", "SUM([Book.xlsx]Sheet1!A1)", "A1#", "SUM(A1,SUBTOTAL(9,B1:B3))"])
      expect(xlsxFormulaSupport(formula), formula).toBe("cached-only");
    expect(xlsxFormulaSupport('IF(A1="[x]",STDEV.S(B1:B3),"#")')).toBe("recognized");
  });
});

describe("formula text", () => {
  it("hides the mark Excel files put on newer functions", () => {
    expect(plainFormula("_xlfn.STDEV.S(A1:A3)")).toBe("STDEV.S(A1:A3)");
    expect(plainFormula('_xlfn._xlws.SORT(A1:A3)&"_xlfn."')).toBe('SORT(A1:A3)&"_xlfn."');
  });

  it("takes semicolons and forgotten brackets the way they were meant", () => {
    expect(typedFormula('=IF(A1>0;"a;b";ROUND(B1;2')).toBe('=IF(A1>0,"a;b",ROUND(B1,2))');
    expect(typedFormula("=SUM({1;2;3})")).toBe("=SUM({1;2;3})");
  });

  it("knows two spellings of one formula, and two different formulas", () => {
    expect(formulaIdentity("=a1 + 0.10")).toBe(formulaIdentity("A1+0.1"));
    expect(formulaIdentity("='Data'!A1*.5")).toBe(formulaIdentity("Data!A1*0.5"));
    expect(formulaIdentity("_xlfn.T.TEST(A1:A3, B1:B3, 2, 3)")).toBe(formulaIdentity("T.TEST(A1:A3,B1:B3,2,3)"));
    expect(formulaIdentity('A1&"a b"')).not.toBe(formulaIdentity('A1&"ab"'));
    expect(formulaIdentity("A1+0.1")).not.toBe(formulaIdentity("A1+0.01"));
    expect(formulaIdentity("LOG10(A1)")).not.toBe(formulaIdentity("LOG(10,A1)"));
  });
});

describe("numbers on the page", () => {
  const shown = (typed: string) => {
    const cell = parseCellInput(typed, "en-US");
    return formatCalculatedCell(cell as SheetCell, { value: cell.value ?? null } as never, "en-US", false);
  };

  it("shows a number as it was typed", () => {
    for (const typed of ["0.0125", "2024", "1.23456", "0.00021", "12%", "12.5%"]) expect(shown(typed)).toBe(typed);
  });

  it("shortens only what does not fit, and never to nothing", () => {
    expect(generalNumber(953 / 3)).toBe("317.6666667");
    expect(generalNumber(0.000045507338757955874)).toBe("4.55073E-05");
    expect(generalNumber(6.02e23)).toBe("6.02E+23");
    expect(generalNumber(0)).toBe("0");
  });

  it("draws a file's own number formats", () => {
    expect(formatWithCode(0.1234, "0.00%", "en-US")).toBe("12.34%");
    expect(formatWithCode(1234.5, "#,##0.00", "en-US")).toBe("1,234.50");
    expect(formatWithCode(0.00012, "0.00E+00", "en-US")).toBe("1.20E-04");
    expect(formatWithCode(12.5, '0.0" cm"', "en-US")).toBe("12.5 cm");
  });

  it("keeps a cell's look when a new number is typed into it", () => {
    expect(formatAfterInput({ numberFormat: "number", decimals: 3, bold: true }, undefined)).toEqual({ numberFormat: "number", decimals: 3, bold: true });
  });
});
