import { presentationParagraphsText, type PresentationObject, type PresentationParagraph, type PresentationTableCell, type PresentationTextRun } from "./model";

/** A row or column of a table as it is now: the one it was, or a fresh one made like the one it stands by. */
export type TableLine = { from: number; fresh?: true };
export type TableArrangement = { rows: TableLine[]; columns: TableLine[] };

const cellWords = (cell: unknown) => typeof cell === "string" ? cell : String((cell as { text?: unknown } | null)?.text ?? "");

/**
 * Which old line each new one is. One that says the same is the same one;
 * between two of those, lines are taken in turn; what is left over is fresh.
 */
function sameLines(old: readonly string[], next: readonly string[]): TableLine[] {
  const shared = old.map(() => next.map(() => 0));
  for (let left = old.length - 1; left >= 0; left -= 1)
    for (let right = next.length - 1; right >= 0; right -= 1)
      shared[left]![right] = old[left] === next[right] ? 1 + (shared[left + 1]?.[right + 1] ?? 0) : Math.max(shared[left + 1]?.[right] ?? 0, shared[left]![right + 1] ?? 0);
  const from = next.map((): number | undefined => undefined);
  let left = 0, right = 0, spareLeft = 0, spareRight = 0;
  const pair = () => { while (spareLeft < left && spareRight < right) { from[spareRight] = spareLeft; spareLeft += 1; spareRight += 1; } };
  while (left < old.length && right < next.length) {
    if (old[left] === next[right]) {
      pair();
      from[right] = left;
      left += 1; right += 1; spareLeft = left; spareRight = right;
    } else if ((shared[left + 1]?.[right] ?? 0) >= (shared[left]![right + 1] ?? 0)) left += 1;
    else right += 1;
  }
  left = old.length; right = next.length;
  pair();
  return from.map((line, index) => {
    if (line !== undefined) return { from: line };
    const beside = from.slice(0, index).findLast((candidate) => candidate !== undefined) ?? from.slice(index).find((candidate) => candidate !== undefined) ?? 0;
    return { from: beside, fresh: true };
  });
}

/** How a table was rearranged between two readings of it. Nothing where it wasn't, or where cells are merged. */
export function tableArrangement(old: readonly unknown[], next: readonly unknown[]): TableArrangement | undefined {
  const whole = (rows: readonly unknown[]): rows is unknown[][] => rows.length > 0 && rows.every((row) => Array.isArray(row) && row.length > 0 && row.length === (rows[0] as unknown[]).length &&
    row.every((cell) => ((cell as PresentationTableCell | null)?.rowSpan ?? 1) === 1 && ((cell as PresentationTableCell | null)?.colSpan ?? 1) === 1));
  if (!whole(old) || !whole(next)) return undefined;
  if (old.length === next.length && old[0]!.length === next[0]!.length) return undefined;
  const down = Math.min(old.length, next.length);
  const column = (rows: unknown[][], index: number) => rows.slice(0, down).map((row) => cellWords(row[index])).join("\u0001");
  const columns: TableLine[] = old[0]!.length === next[0]!.length
    ? old[0]!.map((_, index) => ({ from: index }))
    : sameLines(old[0]!.map((_, index) => column(old, index)), next[0]!.map((_, index) => column(next, index)));
  const kept = columns.flatMap((line, index) => line.fresh ? [] : [[line.from, index] as const]);
  const rows: TableLine[] = old.length === next.length
    ? old.map((_, index) => ({ from: index }))
    : sameLines(old.map((row) => kept.map(([was]) => cellWords(row[was])).join("\u0001")), next.map((row) => kept.map(([, is]) => cellWords(row[is])).join("\u0001")));
  return { rows, columns };
}

export type TableCellAt = { row: number; column: number };
type Rows = readonly (readonly PresentationTableCell[])[];

/** How the words of a cell start out: written, or waiting for the first letter. */
export type CellLook = Omit<PresentationTextRun, "text" | "hyperlink"> & { alignment?: PresentationParagraph["alignment"] };

/** The look words take in an empty cell: that of the nearest written one, in its column before its row. */
export function emptyCellLook(rows: Rows, { row, column }: TableCellAt): CellLook | undefined {
  const written = (cell: PresentationTableCell | undefined) => cell?.paragraphs?.find((paragraph) => paragraph.runs.some((run) => run.text.trim()));
  const near = (count: number, at: number) => Array.from({ length: count }, (_, index) => index).filter((index) => index !== at).sort((left, right) => Math.abs(left - at) - Math.abs(right - at) || left - right);
  const down = near(rows.length, row).filter((index) => index > 0 && row > 0).map((index) => rows[index]?.[column]);
  const across = near(rows[row]?.length ?? 0, column).map((index) => rows[row]?.[index]);
  const model = [...down, ...across].map(written).find(Boolean);
  if (!model) return undefined;
  const { text: _text, hyperlink: _link, ...look } = model.runs.find((run) => run.text.trim())!;
  return { ...look, ...(model.alignment ? { alignment: model.alignment } : {}) };
}

/** Whether rows and columns can come and go: a merged cell reaches over several. */
export const hasMergedCells = (rows: Rows) => rows.some((row) => row.some((cell) => (cell.rowSpan ?? 1) > 1 || (cell.colSpan ?? 1) > 1));

/** The shares each row or column has, with one more or one fewer. */
const shared = (sizes: unknown, count: number, change: (sizes: number[]) => void) => {
  if (!Array.isArray(sizes) || sizes.length !== count) return undefined;
  const next = sizes.map(Number);
  change(next);
  const total = next.reduce((sum, size) => sum + size, 0) || 1;
  return next.map((size) => Math.round((size / total) * 10_000) / 10_000);
};

/** Adds or removes a row or column of a table on a slide, and gives the table the height its rows need. */
export function changeTable(object: PresentationObject, rows: PresentationTableCell[][], change: { line: "row" | "column"; add?: "before" | "after"; at: TableCellAt }): TableCellAt | undefined {
  const { line, add, at } = change;
  const down = line === "row";
  const count = down ? rows.length : Math.max(0, ...rows.map((row) => row.length));
  const from = Math.min(down ? at.row : at.column, count - 1);
  if (from < 0 || hasMergedCells(rows) || (!add && count < 2)) return undefined;
  const to = add === "after" ? from + 1 : from;
  const like = (cell: PresentationTableCell | undefined): PresentationTableCell => ({ text: "", ...(cell?.style ? { style: { ...cell.style } } : {}) });
  if (down) rows.splice(to, add ? 0 : 1, ...(add ? [rows[from]!.map(like)] : []));
  else for (const row of rows) row.splice(to, add ? 0 : 1, ...(add ? [like(row[from])] : []));
  const content = object.content as Record<string, unknown>;
  const look = content.nativeLook as Record<string, unknown> | undefined;
  const key = down ? "rows" : "columns";
  const sizes = look?.[key];
  const size = Array.isArray(sizes) && sizes.length === count ? Number(sizes[from]) : 1 / count;
  const next = shared(sizes, count, (all) => { if (add) all.splice(to, 0, all[from]!); else all.splice(to, 1); });
  object.content = { ...content, rows, ...(look && next ? { nativeLook: { ...look, [key]: next } } : {}) };
  // Rows add to a table and columns share its width, as in PowerPoint.
  if (down) object.height = Math.round(object.height * (1 + (add ? size : -size)) * 100) / 100;
  const last = { row: rows.length - 1, column: rows[0]!.length - 1 };
  return down ? { row: Math.min(to, last.row), column: Math.min(at.column, last.column) } : { row: Math.min(at.row, last.row), column: Math.min(to, last.column) };
}

/** A cell saying these paragraphs. One that only ever held words keeps holding words until it is formatted. */
export function withCellParagraphs(cell: PresentationTableCell, paragraphs: PresentationParagraph[]): PresentationTableCell {
  const text = presentationParagraphsText(paragraphs);
  const plain = !Array.isArray(cell.paragraphs) && paragraphs.every((paragraph) => Object.keys(paragraph).length === 1 && paragraph.runs.length <= 1 && paragraph.runs.every((run) => Object.keys(run).length === 1));
  return plain ? { ...cell, text } : { ...cell, text, paragraphs: text.trim() ? paragraphs : [] };
}

/** A cell's paragraphs, whichever way it holds its words. */
export const cellParagraphs = (cell: PresentationTableCell): PresentationParagraph[] =>
  cell.paragraphs?.length ? cell.paragraphs : cell.text.split("\n").map((text) => ({ runs: [{ text }] }));
