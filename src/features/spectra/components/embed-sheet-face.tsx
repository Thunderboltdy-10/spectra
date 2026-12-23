"use client";

import { useMemo } from "react";
import { sheetLandingFor } from "../anchors/sheet-region";
import type { WorkRegion } from "../anchors/locate";
import { columnName, coordinateToAddress, formatCalculatedCell, normalizeSheetsContent, parseAddress, sheetsCalculation, type SheetsContent } from "../sheets/model";

/*
 * Part of a workbook as the grid it is: worked-out values under their column
 * letters. It starts at the cells asked for, or at the first ones filled.
 */

type Size = { rows: number; columns: number };

function gridOf(book: SheetsContent, sheetId: string | undefined, passage: WorkRegion | undefined, most: Size) {
  const landing = passage ? sheetLandingFor(book.sheets, book.activeSheetId, passage) : null;
  const sheet = book.sheets.find((candidate) => candidate.id === (landing?.sheetId ?? sheetId)) ?? book.sheets.find((candidate) => !candidate.hidden) ?? book.sheets[0];
  if (!sheet) return null;
  const filled = Object.entries(sheet.cells).flatMap(([address, cell]) => {
    const at = cell?.value !== undefined || cell?.formula ? parseAddress(address) : null;
    return at ? [at] : [];
  });
  if (!filled.length) return { name: sheet.name, columns: [], rows: [] };
  const edge = (axis: "row" | "column", pick: (...values: number[]) => number) => filled.reduce((found, at) => pick(found, at[axis]), filled[0]![axis]);
  const asked = landing && (landing.range.end.row > landing.range.start.row || landing.range.end.column > landing.range.start.column) ? landing.range : null;
  const from = asked?.start ?? { row: landing?.range.start.row || edge("row", Math.min), column: edge("column", Math.min) };
  const to = { row: Math.min(asked?.end.row ?? Infinity, edge("row", Math.max)), column: Math.min(asked?.end.column ?? Infinity, edge("column", Math.max)) };
  const span = (start: number, end: number, limit: number, hidden: number[] = []) => {
    const shown: number[] = [];
    for (let at = start; at <= end && shown.length < limit; at += 1) if (!hidden.includes(at)) shown.push(at);
    return shown;
  };
  const columns = span(from.column, to.column, most.columns, sheet.hiddenColumns);
  const worked = sheetsCalculation(book);
  return {
    name: sheet.name,
    columns,
    rows: span(from.row, to.row, most.rows, sheet.hiddenRows).map((row) => ({
      row,
      cells: columns.map((column) => {
        const address = coordinateToAddress({ row, column });
        const cell = sheet.cells[address];
        const result = worked.get(`${sheet.id}:${address}`);
        return {
          address,
          text: formatCalculatedCell(cell, result, book.workbook.locale, book.workbook.date1904),
          number: typeof (result?.value ?? cell?.value) === "number",
          bold: Boolean(cell?.format?.bold),
        };
      }),
    })),
  };
}

export default function EmbedSheetFace({ content, sheetId, passage, compact }: { content: unknown; sheetId?: string; /** Only these cells. */ passage?: WorkRegion; compact?: boolean }) {
  const grid = useMemo(
    () => gridOf(normalizeSheetsContent(content), sheetId, passage, compact ? { rows: 8, columns: 6 } : { rows: 16, columns: 10 }),
    [compact, content, passage, sheetId],
  );
  return (
    <div className="work-embed-sheet">
      <div className="work-embed-sheet-name">{grid?.name ?? "Sheet 1"}</div>
      {grid?.rows.length ? (
        <table className="work-embed-sheet-grid">
          <thead>
            <tr>
              <td />
              {grid.columns.map((column) => (
                <th key={column} scope="col">{columnName(column)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.rows.map(({ row, cells }) => (
              <tr key={row}>
                <th scope="row">{row + 1}</th>
                {cells.map((cell) => (
                  <td key={cell.address} data-number={cell.number || undefined} data-bold={cell.bold || undefined}>{cell.text}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="work-embed-empty">No cells filled yet</p>
      )}
    </div>
  );
}
