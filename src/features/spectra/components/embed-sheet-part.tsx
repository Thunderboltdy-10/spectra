"use client";

import { useMemo } from "react";
import { sheetGraph, sheetRange } from "../../../../shared/embed-sections";
import { PaperCells, PaperChart } from "../files/paper-sheet";
import { sheetTracks } from "../files/sheet-pages";
import { normalizeRange, normalizeSheetsContent, parseRange, sheetsCalculation } from "../sheets/model";
import { useOwnWidth } from "./use-own-width";

/*
 * What an embed shows of a spreadsheet: one of its graphs, some of its cells,
 * or a whole sheet with the graphs that lie on it. Cells keep the formats,
 * colours and merges they have in the sheet, drawn by the same parts the
 * exports use, so the page, the slide and the file agree.
 */

/** Enough to read on in, few enough to draw at once; the rest is named under it. */
const MOST = { rows: 200, columns: 40 };
/** Below this a cell can't be read, so a wide sheet scrolls instead. */
const SMALLEST = 0.7;

/** The graph or the cells that were chosen, or why they can't be shown. */
function chosen(book: ReturnType<typeof normalizeSheetsContent>, calculated: ReturnType<typeof sheetsCalculation>, chart?: string, range?: string, sheetId?: string) {
  if (chart) {
    const named = sheetGraph(book, chart)?.id;
    for (const sheet of book.sheets) {
      const found = sheet.charts.find((candidate) => candidate.id === named);
      if (found) return { sheet, graph: found };
    }
    return { gone: "This graph is no longer in the sheet." };
  }
  const asked = sheetRange(range);
  const sheet = (asked?.sheet ? book.sheets.find((candidate) => candidate.name.toLowerCase() === asked.sheet!.toLowerCase()) : undefined)
    ?? (asked?.sheet ? undefined : book.sheets.find((candidate) => candidate.id === (sheetId ?? book.activeSheetId)) ?? book.sheets.find((candidate) => !candidate.hidden));
  if (!sheet) return { gone: asked?.sheet ? `The sheet “${asked.sheet}” is no longer in it.` : "No sheets yet" };
  const cells = asked ? parseRange(asked.cells) : null;
  const tracks = sheetTracks(sheet, calculated, cells ? normalizeRange(cells) : null);
  const rows = tracks.rows.slice(0, MOST.rows);
  const columns = tracks.columns.slice(0, MOST.columns);
  return { sheet, tracks, rows, columns, ranged: Boolean(cells) };
}

export default function EmbedSheetPart({ content, sheetId, range, chart, tall }: {
  content: unknown;
  sheetId?: string;
  /** Only these cells ("Results!A1:C9"). */
  range?: string;
  /** Only this graph, by its id. */
  chart?: string;
  /** Fill the height there is: it was given one. */
  tall?: boolean;
}) {
  const book = useMemo(() => normalizeSheetsContent(content), [content]);
  const calculated = useMemo(() => sheetsCalculation(book), [book]);
  const [frame, room] = useOwnWidth();

  const shown = useMemo(() => chosen(book, calculated, chart, range, sheetId), [book, calculated, chart, range, sheetId]);

  if ("gone" in shown) return <p className="work-embed-empty">{shown.gone}</p>;
  if ("graph" in shown && shown.graph) {
    const { width, height } = shown.graph.position;
    return (
      <div className="work-embed-graph" data-tall={tall || undefined} style={tall ? undefined : { aspectRatio: `${width} / ${height}` }}>
        <PaperChart book={book} sheet={shown.sheet} calculated={calculated} chart={shown.graph} style={{ width: "100%", height: "100%" }} />
      </div>
    );
  }
  const { sheet, tracks, rows, columns, ranged } = shown as Exclude<typeof shown, { gone: string } | { graph: unknown }> & { tracks: ReturnType<typeof sheetTracks>; rows: number[]; columns: number[]; ranged: boolean };
  const wide = columns.reduce((total, column) => total + tracks.width(column), 0);
  const scale = room ? Math.min(1, Math.max(SMALLEST, (room - 2) / Math.max(1, wide))) : 1;
  const more = tracks.rows.length - rows.length;
  return (
    <div ref={frame} className="work-embed-cells" tabIndex={wide * scale > room + 1 ? 0 : undefined} role="group" aria-label={ranged ? `${sheet.name}, ${sheetRange(range)?.cells ?? ""}` : sheet.name}>
      {!rows.length ? <p className="work-embed-empty">No cells filled yet</p>
        : room ? <PaperCells book={book} sheet={sheet} calculated={calculated} tracks={tracks} page={{ rows, columns, headRows: [], headColumns: [] }} scale={scale} charts={!ranged} /> : null}
      {more > 0 ? <p className="work-embed-cells-more">{more.toLocaleString("en")} more rows in the sheet itself</p> : null}
    </div>
  );
}
