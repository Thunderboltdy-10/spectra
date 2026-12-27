import { useMemo } from "react";
import { formatCalculatedCell, normalizeSheetsContent, sheetsCalculation, type SheetCell, type SheetsContent } from "@/features/spectra/sheets/model";
import { SHEET_CONTENT } from "../../world/works";

/*
 * One spreadsheet, held once and shown in two programs: a number put in it from
 * either is in both, with the sums and the columns drawn from it.
 */

const YEAST = SHEET_CONTENT.sheets[0]!;
/** How large the columns are drawn in both. */
export const CHART = { width: 500, height: 236 };
export const NAME = "Yeast lab results";

const cells = { ...YEAST.cells, B4: { value: 7.5 }, B6: {} } as Record<string, SheetCell>;
export const FIRST = normalizeSheetsContent({
  ...SHEET_CONTENT,
  sheets: [{ ...YEAST, name: "Sheet1", cells, charts: [{ ...YEAST.charts[0]!, type: "column", title: "Yeast and temperature", position: { x: 60, y: 256, ...CHART } }], columnWidths: { A: 160, B: 200, C: 178 } }],
});

/** What a person types, as the sheet keeps it. */
function kept(text: string, was: SheetCell | undefined): SheetCell | undefined {
  const { value: _value, formula: _formula, ...rest } = was ?? {};
  const typed = text.trim();
  if (!typed) return Object.keys(rest).length ? (rest as SheetCell) : undefined;
  if (typed.startsWith("=")) return { ...rest, formula: typed } as SheetCell;
  return { ...rest, value: Number.isFinite(Number(typed)) ? Number(typed) : text } as SheetCell;
}
export function write(book: SheetsContent, address: string, text: string): SheetsContent {
  const [sheet, ...others] = book.sheets as [SheetsContent["sheets"][number], ...SheetsContent["sheets"]];
  const next = { ...sheet.cells };
  const cell = kept(text, next[address]);
  if (cell) next[address] = cell;
  else delete next[address];
  return { ...book, sheets: [{ ...sheet, cells: next }, ...others] };
}

export type Shown = { text: string; raw: string; number: boolean; bold: boolean; italic: boolean };
export type Reading = { cell: (address: string) => Shown; columns: { x: string; y: number | null }[]; title: string };
const NOTHING: Shown = { text: "", raw: "", number: false, bold: false, italic: false };

/** The sheet as another program reads it: what is in each cell, and the numbers of its columns. */
export function useReading(book: SheetsContent): Reading {
  return useMemo(() => {
    const sheet = book.sheets[0]!;
    const worked = sheetsCalculation(book);
    const cell = (address: string): Shown => {
      const here = sheet.cells[address];
      if (!here || (here.value === undefined && !here.formula)) return NOTHING;
      const result = worked.get(`${sheet.id}:${address}`);
      const value = result?.value ?? here.value;
      return {
        text: formatCalculatedCell(here, result, book.workbook.locale, book.workbook.date1904),
        raw: here.formula ?? String(here.value ?? ""),
        number: typeof value === "number",
        bold: Boolean(here.format?.bold),
        italic: Boolean(here.format?.italic),
      };
    };
    return {
      cell,
      title: sheet.charts?.[0]?.title ?? "",
      columns: [2, 3, 4, 5, 6].map((row) => {
        const y = cell(`B${row}`);
        return { x: cell(`A${row}`).text, y: y.number ? Number(y.text.replace(",", "")) : null };
      }),
    };
  }, [book]);
}
