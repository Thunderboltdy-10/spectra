import { coordinateToAddress, delimitedValue, formatCalculatedCell, normalizeSheetsContent, parseAddress, sheetsCalculation } from "./model";

/**
 * One sheet of a workbook as CSV, for a program to read: numbers as they are,
 * not as they are shown, dates as shown, an error as an empty cell. It starts
 * at the first cell in use, so a heading row comes first.
 */
export function sheetCsv(content: unknown, name?: string): { csv: string; name: string; others: string[]; rows: number } | null {
  const book = normalizeSheetsContent(content);
  const filled = book.sheets.filter((sheet) => Object.values(sheet.cells).some((cell) => cell?.value !== undefined || cell?.formula));
  const wanted = name?.trim().toLowerCase();
  const sheet = wanted ? book.sheets.find((entry) => entry.name.toLowerCase() === wanted) : filled[0];
  if (!sheet) return null;
  const others = filled.filter((entry) => entry !== sheet).map((entry) => entry.name);
  let top = Infinity, left = Infinity, bottom = -1, right = -1;
  for (const [address, cell] of Object.entries(sheet.cells)) {
    if (cell?.value === undefined && !cell?.formula) continue;
    const at = parseAddress(address);
    if (!at) continue;
    top = Math.min(top, at.row);
    left = Math.min(left, at.column);
    bottom = Math.max(bottom, at.row);
    right = Math.max(right, at.column);
  }
  const calculated = sheetsCalculation(book);
  const lines: string[] = [];
  for (let row = top; row <= bottom; row += 1) {
    const values: string[] = [];
    for (let column = left; column <= right; column += 1) {
      const address = coordinateToAddress({ row, column });
      const cell = sheet.cells[address];
      const result = calculated.get(`${sheet.id}:${address}`);
      const value = result?.value ?? cell?.value ?? null;
      const asShown = typeof value === "number" && ["date", "time"].includes(cell?.format?.numberFormat ?? "");
      values.push(result?.error || value === null ? "" : delimitedValue(asShown ? formatCalculatedCell(cell, result, book.workbook.locale, book.workbook.date1904) : String(value)));
    }
    lines.push(values.join(","));
  }
  return { csv: lines.join("\n"), name: sheet.name, others, rows: Math.max(0, lines.length) };
}
