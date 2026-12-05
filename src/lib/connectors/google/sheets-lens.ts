import { canonical } from "../regions";

/*
 * Google Sheets as cells (docs/connectors/README.md "Google Sheets"). A sheet
 * merges cell by cell: each address is its own region, so two people editing
 * different cells never conflict, and one cell changed on both sides keeps
 * Google's value. Sheets pair by Google's sheet id, remembered in the base.
 * What both hold travels: values, formulas, the common formats, notes,
 * merges, frozen panes, sizes. Spectra's tables, charts and conditional
 * formats stay Spectra's; Google's charts, filters and protected ranges stay
 * Google's.
 */

export type CellFormat = {
  bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean;
  align?: "left" | "center" | "right" | "justify";
  verticalAlign?: "top" | "middle" | "bottom";
  wrap?: boolean;
  numberFormat?: string; customFormat?: string;
  fontFamily?: string; fontSize?: number;
  textColor?: string; fillColor?: string;
};

/** One cell as both sides can hold it. `c` is a formula's last value: shown, never merged. */
export type GCell = { v?: string | number | boolean; f?: string; fmt?: CellFormat; note?: string; c?: string | number | boolean | null };

export type SheetState = {
  id: string;
  gid?: number;
  name: string;
  frozenRows?: number;
  frozenColumns?: number;
  hidden?: boolean;
  merges?: string[];
  columnWidths?: Record<string, number>;
  rowHeights?: Record<string, number>;
  hiddenRows?: number[];
  hiddenColumns?: number[];
  cells: Record<string, GCell>;
};

export type SheetsBase = { version: 1; kind: "sheets"; title: string; sheets: SheetState[] };

// ------------------------------------------------------------- addresses

export function columnName(index: number) {
  let name = "";
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  return name;
}

export function parseAddress(address: string) {
  const match = /^([A-Z]+)([1-9][0-9]*)$/.exec(address);
  if (!match) return null;
  let column = 0;
  for (const letter of match[1]!) column = column * 26 + (letter.charCodeAt(0) - 64);
  return { row: Number(match[2]) - 1, column: column - 1 };
}

export const address = (row: number, column: number) => `${columnName(column)}${row + 1}`;

export function gridRange(sheetId: number, range: string) {
  const [from, to = from] = range.split(":");
  const start = parseAddress(from!);
  const end = parseAddress(to!);
  if (!start || !end) return null;
  return {
    sheetId,
    startRowIndex: Math.min(start.row, end.row), endRowIndex: Math.max(start.row, end.row) + 1,
    startColumnIndex: Math.min(start.column, end.column), endColumnIndex: Math.max(start.column, end.column) + 1,
  };
}

const rangeOf = (range: { startRowIndex?: number; endRowIndex?: number; startColumnIndex?: number; endColumnIndex?: number }) => {
  const from = address(range.startRowIndex ?? 0, range.startColumnIndex ?? 0);
  const to = address((range.endRowIndex ?? 1) - 1, (range.endColumnIndex ?? 1) - 1);
  return from === to ? from : `${from}:${to}`;
};

// ---------------------------------------------------------------- colours

type GColor = { red?: number; green?: number; blue?: number };
const channel = (value: number | undefined) => Math.round(Math.max(0, Math.min(1, value ?? 0)) * 255).toString(16).padStart(2, "0");
export const hexOf = (color: GColor | undefined) => (color ? `#${channel(color.red)}${channel(color.green)}${channel(color.blue)}` : undefined);
export function colorOf(hex: string | undefined): GColor | undefined {
  const value = hex?.trim().toLowerCase();
  if (!value || !/^#[0-9a-f]{6}$/.test(value)) return undefined;
  return { red: parseInt(value.slice(1, 3), 16) / 255, green: parseInt(value.slice(3, 5), 16) / 255, blue: parseInt(value.slice(5, 7), 16) / 255 };
}

// ---------------------------------------------------------- Google → cell

type GoogleCellData = {
  userEnteredValue?: { stringValue?: string; numberValue?: number; boolValue?: boolean; formulaValue?: string; errorValue?: { type?: string } };
  effectiveValue?: { stringValue?: string; numberValue?: number; boolValue?: boolean; errorValue?: { type?: string; message?: string } };
  userEnteredFormat?: {
    textFormat?: { bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean; fontFamily?: string; fontSize?: number;
      foregroundColor?: GColor; foregroundColorStyle?: { rgbColor?: GColor } };
    backgroundColor?: GColor; backgroundColorStyle?: { rgbColor?: GColor };
    horizontalAlignment?: string; verticalAlignment?: string; wrapStrategy?: string;
    numberFormat?: { type?: string; pattern?: string };
  };
  /** What Google shows, including the format it infers for a formula (a MIN of dates is a date). */
  effectiveFormat?: { numberFormat?: { type?: string; pattern?: string } };
  note?: string;
};

export type GoogleSheet = {
  properties: { sheetId: number; title: string; index?: number; hidden?: boolean;
    gridProperties?: { rowCount?: number; columnCount?: number; frozenRowCount?: number; frozenColumnCount?: number } };
  merges?: Array<{ startRowIndex?: number; endRowIndex?: number; startColumnIndex?: number; endColumnIndex?: number }>;
  data?: Array<{
    startRow?: number; startColumn?: number;
    rowData?: Array<{ values?: GoogleCellData[] }>;
    columnMetadata?: Array<{ pixelSize?: number; hiddenByUser?: boolean }>;
    rowMetadata?: Array<{ pixelSize?: number; hiddenByUser?: boolean }>;
  }>;
};

export type GoogleSpreadsheet = { spreadsheetId: string; properties?: { title?: string }; sheets?: GoogleSheet[] };

const NUMBER_TYPES: Record<string, string> = {
  TEXT: "text", NUMBER: "number", PERCENT: "percent", CURRENCY: "currency", DATE: "date", TIME: "time",
  DATE_TIME: "custom", SCIENTIFIC: "scientific",
};
const GOOGLE_NUMBER_TYPES: Record<string, string> = {
  text: "TEXT", number: "NUMBER", percent: "PERCENT", currency: "CURRENCY", accounting: "CURRENCY", date: "DATE", time: "TIME",
  scientific: "SCIENTIFIC", fraction: "NUMBER", custom: "NUMBER",
};
const ALIGN: Record<string, CellFormat["align"]> = { LEFT: "left", CENTER: "center", RIGHT: "right" };
const VALIGN: Record<string, CellFormat["verticalAlign"]> = { TOP: "top", MIDDLE: "middle", BOTTOM: "bottom" };

/** Only what is set, so a default cell and an absent one compare equal. */
export function cleanFormat(format: CellFormat | undefined): CellFormat | undefined {
  if (!format) return undefined;
  const out: CellFormat = {};
  if (format.bold) out.bold = true;
  if (format.italic) out.italic = true;
  if (format.underline) out.underline = true;
  if (format.strike) out.strike = true;
  if (format.align && format.align !== "left") out.align = format.align;
  if (format.verticalAlign && format.verticalAlign !== "bottom") out.verticalAlign = format.verticalAlign;
  if (format.wrap) out.wrap = true;
  if (format.numberFormat && format.numberFormat !== "general") out.numberFormat = format.numberFormat;
  if (format.customFormat) out.customFormat = format.customFormat;
  if (format.fontFamily && format.fontFamily !== "Arial") out.fontFamily = format.fontFamily;
  if (format.fontSize && format.fontSize !== 10) out.fontSize = format.fontSize;
  const text = format.textColor?.toLowerCase();
  if (text && /^#[0-9a-f]{6}$/.test(text) && text !== "#000000") out.textColor = text;
  const fill = format.fillColor?.toLowerCase();
  if (fill && /^#[0-9a-f]{6}$/.test(fill) && fill !== "#ffffff") out.fillColor = fill;
  return Object.keys(out).length ? out : undefined;
}

function googleCell(data: GoogleCellData): GCell | undefined {
  const cell: GCell = {};
  const entered = data.userEnteredValue;
  if (entered?.formulaValue) {
    cell.f = entered.formulaValue;
    const effective = data.effectiveValue;
    cell.c = effective?.numberValue ?? effective?.boolValue ?? effective?.stringValue ??
      (effective?.errorValue ? `#${(effective.errorValue.type ?? "ERROR").replace(/_/g, "")}` : null);
  } else if (entered?.stringValue !== undefined) cell.v = entered.stringValue;
  else if (entered?.numberValue !== undefined) cell.v = entered.numberValue;
  else if (entered?.boolValue !== undefined) cell.v = entered.boolValue;
  const format = data.userEnteredFormat;
  const text = format?.textFormat;
  const shown = format?.numberFormat?.type ? format.numberFormat : entered?.formulaValue ? data.effectiveFormat?.numberFormat : undefined;
  const fmt = cleanFormat({
    bold: text?.bold, italic: text?.italic, underline: text?.underline, strike: text?.strikethrough,
    fontFamily: text?.fontFamily, fontSize: text?.fontSize,
    textColor: hexOf(text?.foregroundColorStyle?.rgbColor ?? text?.foregroundColor),
    fillColor: hexOf(format?.backgroundColorStyle?.rgbColor ?? format?.backgroundColor),
    align: format?.horizontalAlignment ? ALIGN[format.horizontalAlignment] : undefined,
    verticalAlign: format?.verticalAlignment ? VALIGN[format.verticalAlignment] : undefined,
    wrap: format?.wrapStrategy === "WRAP" ? true : undefined,
    numberFormat: shown?.type ? NUMBER_TYPES[shown.type] : undefined,
    customFormat: shown?.pattern || undefined,
  });
  if (fmt) cell.fmt = fmt;
  if (data.note) cell.note = data.note;
  return cell.v !== undefined || cell.f || cell.fmt || cell.note ? cell : undefined;
}

const DEFAULT_COLUMN_PX = 100;
const DEFAULT_ROW_PX = 21;

/** The spreadsheet as sheet states, ids from the base's pairing. */
export function readSpreadsheet(spreadsheet: GoogleSpreadsheet, base: SheetsBase | null, takenIds: Set<string>): SheetState[] {
  const idOf = new Map((base?.sheets ?? []).filter((sheet) => sheet.gid !== undefined).map((sheet) => [sheet.gid!, sheet.id]));
  return (spreadsheet.sheets ?? []).map((sheet) => {
    const gid = sheet.properties.sheetId;
    let id = idOf.get(gid);
    if (!id) {
      id = `g${gid}`;
      for (let extra = 2; takenIds.has(id); extra += 1) id = `g${gid}-${extra}`;
      takenIds.add(id);
    }
    const cells: Record<string, GCell> = {};
    const columnWidths: Record<string, number> = {};
    const rowHeights: Record<string, number> = {};
    const hiddenRows: number[] = [];
    const hiddenColumns: number[] = [];
    for (const block of sheet.data ?? []) {
      const top = block.startRow ?? 0;
      const left = block.startColumn ?? 0;
      (block.rowData ?? []).forEach((row, rowOffset) => {
        (row.values ?? []).forEach((value, columnOffset) => {
          const cell = googleCell(value);
          if (cell) cells[address(top + rowOffset, left + columnOffset)] = cell;
        });
      });
      (block.columnMetadata ?? []).forEach((column, offset) => {
        if (column.pixelSize && column.pixelSize !== DEFAULT_COLUMN_PX) columnWidths[String(left + offset)] = column.pixelSize;
        if (column.hiddenByUser) hiddenColumns.push(left + offset);
      });
      (block.rowMetadata ?? []).forEach((row, offset) => {
        if (row.pixelSize && row.pixelSize !== DEFAULT_ROW_PX) rowHeights[String(top + offset)] = row.pixelSize;
        if (row.hiddenByUser) hiddenRows.push(top + offset);
      });
    }
    const grid = sheet.properties.gridProperties;
    return tidy({
      id, gid, name: sheet.properties.title,
      frozenRows: grid?.frozenRowCount, frozenColumns: grid?.frozenColumnCount, hidden: sheet.properties.hidden,
      merges: (sheet.merges ?? []).map(rangeOf), columnWidths, rowHeights, hiddenRows, hiddenColumns, cells,
    });
  });
}

/** Optional parts dropped when empty, so equal sheets compare equal. */
export function tidy(sheet: SheetState): SheetState {
  return {
    id: sheet.id,
    ...(sheet.gid !== undefined ? { gid: sheet.gid } : {}),
    name: sheet.name,
    ...(sheet.frozenRows ? { frozenRows: sheet.frozenRows } : {}),
    ...(sheet.frozenColumns ? { frozenColumns: sheet.frozenColumns } : {}),
    ...(sheet.hidden ? { hidden: true } : {}),
    ...(sheet.merges?.length ? { merges: [...sheet.merges].sort() } : {}),
    ...(sheet.columnWidths && Object.keys(sheet.columnWidths).length ? { columnWidths: sheet.columnWidths } : {}),
    ...(sheet.rowHeights && Object.keys(sheet.rowHeights).length ? { rowHeights: sheet.rowHeights } : {}),
    ...(sheet.hiddenRows?.length ? { hiddenRows: [...new Set(sheet.hiddenRows)].sort((a, b) => a - b) } : {}),
    ...(sheet.hiddenColumns?.length ? { hiddenColumns: [...new Set(sheet.hiddenColumns)].sort((a, b) => a - b) } : {}),
    cells: sheet.cells,
  };
}

// --------------------------------------------------------- Spectra ⇄ cell

type SpectraCell = {
  value?: string | number | boolean | null; formula?: string; format?: Record<string, unknown>; note?: string;
  [key: string]: unknown;
};
export type SpectraSheet = {
  id: string; name: string; cells: Record<string, SpectraCell>; tables: unknown[]; charts: unknown[];
  frozenRows?: number; frozenColumns?: number; hidden?: boolean; mergedRanges?: string[];
  columnWidths?: Record<string, number>; rowHeights?: Record<string, number>; rowCount?: number; columnCount?: number;
  hiddenRows?: number[]; hiddenColumns?: number[];
  [key: string]: unknown;
};

export function cellFromSpectra(cell: SpectraCell): GCell | undefined {
  const out: GCell = {};
  if (typeof cell.formula === "string" && cell.formula.trim()) {
    out.f = cell.formula.trim().startsWith("=") ? cell.formula.trim() : `=${cell.formula.trim()}`;
    if (cell.value !== undefined) out.c = cell.value;
  } else if (cell.value !== undefined && cell.value !== null && cell.value !== "") out.v = cell.value;
  const fmt = cleanFormat(cell.format as CellFormat | undefined);
  if (fmt) out.fmt = fmt;
  if (typeof cell.note === "string" && cell.note) out.note = cell.note;
  return out.v !== undefined || out.f || out.fmt || out.note ? out : undefined;
}

export function sheetFromSpectra(sheet: SpectraSheet, gid: number | undefined): SheetState {
  const cells: Record<string, GCell> = {};
  for (const [key, value] of Object.entries(sheet.cells ?? {})) {
    const cell = cellFromSpectra(value);
    if (cell) cells[key] = cell;
  }
  return tidy({
    id: sheet.id, gid, name: sheet.name, frozenRows: sheet.frozenRows, frozenColumns: sheet.frozenColumns,
    hidden: sheet.hidden, merges: sheet.mergedRanges, columnWidths: sheet.columnWidths, rowHeights: sheet.rowHeights,
    hiddenRows: sheet.hiddenRows, hiddenColumns: sheet.hiddenColumns, cells,
  });
}

/** What a cell merges on: a formula's value is Google's to compute. */
const cellKey = (cell: GCell | undefined) => (cell ? canonical({ ...cell, c: undefined }) : "");

/** A Spectra cell for a merged one, keeping everything of Spectra's own the merge didn't touch. */
function spectraCell(cell: GCell, mine: SpectraCell | undefined): SpectraCell {
  if (mine && cellKey(cellFromSpectra(mine)) === cellKey(cell)) return mine;
  const keep = mine?.format ? { ...mine.format } : {};
  for (const key of ["bold", "italic", "underline", "strike", "align", "verticalAlign", "wrap", "numberFormat", "customFormat", "fontFamily", "fontSize", "textColor", "fillColor"])
    delete keep[key];
  const format = { ...keep, ...(cell.fmt ?? {}) };
  const { value: _value, formula: _formula, format: _format, note: _note, cachedValueStale: _stale, ...rest } = mine ?? {};
  return {
    ...rest,
    ...(cell.f ? { formula: cell.f, ...(cell.c !== undefined ? { value: cell.c } : {}) } : cell.v !== undefined ? { value: cell.v } : {}),
    ...(Object.keys(format).length ? { format } : {}),
    ...(cell.note ? { note: cell.note } : {}),
  };
}

// ----------------------------------------------------------------- merge

type Merged = { sheets: SheetState[]; conflicts: number; localChanged: boolean; remoteChanged: boolean };

function threeWay<T>(base: T | undefined, local: T | undefined, remote: T | undefined, key: (value: T | undefined) => string) {
  const b = key(base);
  const l = key(local);
  const r = key(remote);
  if (l === r) return { value: remote, conflict: false, local: l !== b, remote: r !== b };
  if (l === b) return { value: remote, conflict: false, local: false, remote: true };
  if (r === b) return { value: local, conflict: false, local: true, remote: false };
  return { value: remote, conflict: true, local: true, remote: true };
}

const plain = (value: unknown) => canonical(value ?? null);

function mergeSheet(base: SheetState | undefined, local: SheetState, remote: SheetState) {
  let conflicts = 0;
  let localChanged = false;
  let remoteChanged = false;
  const take = <T>(b: T | undefined, l: T | undefined, r: T | undefined, key: (value: T | undefined) => string = plain) => {
    const result = threeWay(b, l, r, key);
    if (result.conflict) conflicts += 1;
    if (result.local) localChanged = true;
    if (result.remote) remoteChanged = true;
    return result.value;
  };
  const cells: Record<string, GCell> = {};
  const keys = new Set([...Object.keys(base?.cells ?? {}), ...Object.keys(local.cells), ...Object.keys(remote.cells)]);
  for (const key of keys) {
    const value = take(base?.cells[key], local.cells[key], remote.cells[key], cellKey);
    // A formula's value comes from Google when Google has the same formula.
    if (value) cells[key] = value.f && remote.cells[key]?.f === value.f ? { ...value, c: remote.cells[key]!.c } : value;
  }
  const sizes = (b?: Record<string, number>, l?: Record<string, number>, r?: Record<string, number>) => {
    const out: Record<string, number> = {};
    for (const key of new Set([...Object.keys(b ?? {}), ...Object.keys(l ?? {}), ...Object.keys(r ?? {})])) {
      const value = take(b?.[key], l?.[key], r?.[key]);
      if (value) out[key] = value;
    }
    return out;
  };
  const sheet = tidy({
    id: local.id,
    gid: remote.gid ?? local.gid,
    name: take(base?.name, local.name, remote.name)!,
    frozenRows: take(base?.frozenRows, local.frozenRows, remote.frozenRows),
    frozenColumns: take(base?.frozenColumns, local.frozenColumns, remote.frozenColumns),
    hidden: take(base?.hidden, local.hidden, remote.hidden),
    merges: take(base?.merges, local.merges, remote.merges),
    columnWidths: sizes(base?.columnWidths, local.columnWidths, remote.columnWidths),
    rowHeights: sizes(base?.rowHeights, local.rowHeights, remote.rowHeights),
    hiddenRows: take(base?.hiddenRows, local.hiddenRows, remote.hiddenRows),
    hiddenColumns: take(base?.hiddenColumns, local.hiddenColumns, remote.hiddenColumns),
    cells,
  });
  return { sheet, conflicts, localChanged, remoteChanged };
}

const sheetKey = (sheet: SheetState | undefined) => (sheet ? canonical({ ...sheet, gid: undefined, cells: Object.fromEntries(
  Object.entries(sheet.cells).map(([key, cell]) => [key, { ...cell, c: undefined }])) }) : "");

/** Sheet by sheet, then cell by cell. A sheet deleted on one side and edited on the other stays. */
export function mergeSheets(base: SheetState[], local: SheetState[], remote: SheetState[]): Merged {
  const B = new Map(base.map((sheet) => [sheet.id, sheet]));
  const L = new Map(local.map((sheet) => [sheet.id, sheet]));
  const R = new Map(remote.map((sheet) => [sheet.id, sheet]));
  let conflicts = 0;
  let localChanged = false;
  let remoteChanged = false;
  const chosen = new Map<string, SheetState>();
  for (const id of new Set([...L.keys(), ...R.keys(), ...B.keys()])) {
    const b = B.get(id);
    const l = L.get(id);
    const r = R.get(id);
    if (l && r) {
      const merged = mergeSheet(b, l, r);
      conflicts += merged.conflicts;
      localChanged ||= merged.localChanged || !b;
      remoteChanged ||= merged.remoteChanged || !b;
      chosen.set(id, merged.sheet);
    } else if (l) {
      if (!b) { localChanged = true; chosen.set(id, l); }
      else if (sheetKey(l) !== sheetKey(b)) {
        // Edited here, deleted in Google: Spectra's edit stays, and goes back as a new sheet.
        localChanged = true;
        remoteChanged = true;
        conflicts += 1;
        chosen.set(id, { ...l, gid: undefined });
      } else remoteChanged = true;
    } else if (r) {
      if (!b) { remoteChanged = true; chosen.set(id, r); }
      else if (sheetKey(r) !== sheetKey(b)) {
        localChanged = true;
        remoteChanged = true;
        conflicts += 1;
        chosen.set(id, r);
      } else localChanged = true;
    }
  }
  // Spectra's order, with Google's new sheets where Google put them.
  const order = local.map((sheet) => sheet.id).filter((id) => chosen.has(id));
  remote.forEach((sheet, index) => {
    if (order.includes(sheet.id) || !chosen.has(sheet.id)) return;
    const before = remote.slice(0, index).reverse().find((other) => order.includes(other.id));
    order.splice(before ? order.indexOf(before.id) + 1 : 0, 0, sheet.id);
  });
  for (const id of chosen.keys()) if (!order.includes(id)) order.push(id);
  return { sheets: order.map((id) => chosen.get(id)!), conflicts, localChanged, remoteChanged };
}

// ------------------------------------------------------------ to Spectra

/** Spectra's workbook with the merged sheets in it; Spectra's own parts of every sheet kept. */
export function spectraWorkbook(content: Record<string, unknown>, merged: SheetState[]) {
  const mine = new Map(((content.sheets as SpectraSheet[] | undefined) ?? []).map((sheet) => [sheet.id, sheet]));
  const sheets = merged.map((state) => {
    const current = mine.get(state.id);
    const cells: Record<string, SpectraCell> = {};
    for (const [key, cell] of Object.entries(state.cells)) cells[key] = spectraCell(cell, current?.cells?.[key]);
    // Format-only cells Spectra holds that Google never saw (validation) stay.
    for (const [key, cell] of Object.entries(current?.cells ?? {})) if (!cells[key] && !cellFromSpectra(cell) && cell.validation) cells[key] = cell;
    let rows = current?.rowCount ?? 0;
    let columns = current?.columnCount ?? 0;
    for (const key of Object.keys(cells)) {
      const at = parseAddress(key);
      if (at) { rows = Math.max(rows, at.row + 1); columns = Math.max(columns, at.column + 1); }
    }
    const { frozenRows: _fr, frozenColumns: _fc, hidden: _h, mergedRanges: _m, columnWidths: _cw, rowHeights: _rh,
      hiddenRows: _hr, hiddenColumns: _hc, ...rest } =
      current ?? ({ tables: [], charts: [] } as unknown as SpectraSheet);
    return {
      ...rest,
      id: state.id,
      name: state.name.slice(0, 100) || "Sheet",
      cells,
      tables: current?.tables ?? [],
      charts: current?.charts ?? [],
      ...(rows ? { rowCount: Math.max(rows, current?.rowCount ?? 0) } : {}),
      ...(columns ? { columnCount: Math.max(columns, current?.columnCount ?? 0) } : {}),
      ...(state.frozenRows ? { frozenRows: state.frozenRows } : {}),
      ...(state.frozenColumns ? { frozenColumns: state.frozenColumns } : {}),
      ...(state.hidden ? { hidden: true } : {}),
      ...(state.merges?.length ? { mergedRanges: state.merges } : {}),
      ...(state.columnWidths ? { columnWidths: state.columnWidths } : {}),
      ...(state.rowHeights ? { rowHeights: state.rowHeights } : {}),
      ...(state.hiddenRows ? { hiddenRows: state.hiddenRows } : {}),
      ...(state.hiddenColumns ? { hiddenColumns: state.hiddenColumns } : {}),
    } as SpectraSheet;
  });
  const list = sheets.length ? sheets : [{ id: "sheet-1", name: "Sheet 1", cells: {}, tables: [], charts: [] } as SpectraSheet];
  const active = list.some((sheet) => sheet.id === content.activeSheetId) ? content.activeSheetId : list[0]!.id;
  return {
    ...content,
    workbook: content.workbook ?? { calculationMode: "automatic", locale: "en-US" },
    sheets: list,
    activeSheetId: active,
  };
}

// ------------------------------------------------------------- to Google

type Request = Record<string, unknown>;

const TEXT_FORMAT_FIELDS = [
  "userEnteredFormat.textFormat", "userEnteredFormat.backgroundColor", "userEnteredFormat.horizontalAlignment",
  "userEnteredFormat.verticalAlignment", "userEnteredFormat.wrapStrategy", "userEnteredFormat.numberFormat",
].join(",");
const CELL_FIELDS = `userEnteredValue,note,${TEXT_FORMAT_FIELDS}`;

function cellData(cell: GCell | undefined) {
  if (!cell) return {};
  const value = cell.f ? { formulaValue: cell.f }
    : typeof cell.v === "number" ? { numberValue: cell.v }
    : typeof cell.v === "boolean" ? { boolValue: cell.v }
    : typeof cell.v === "string" ? { stringValue: cell.v }
    : undefined;
  const fmt = cell.fmt;
  const format: Record<string, unknown> = {};
  if (fmt) {
    const text: Record<string, unknown> = {};
    if (fmt.bold) text.bold = true;
    if (fmt.italic) text.italic = true;
    if (fmt.underline) text.underline = true;
    if (fmt.strike) text.strikethrough = true;
    if (fmt.fontFamily) text.fontFamily = fmt.fontFamily;
    if (fmt.fontSize) text.fontSize = fmt.fontSize;
    const foreground = colorOf(fmt.textColor);
    if (foreground) text.foregroundColor = foreground;
    if (Object.keys(text).length) format.textFormat = text;
    const fill = colorOf(fmt.fillColor);
    if (fill) format.backgroundColor = fill;
    if (fmt.align && fmt.align !== "justify") format.horizontalAlignment = fmt.align.toUpperCase();
    if (fmt.verticalAlign) format.verticalAlignment = fmt.verticalAlign.toUpperCase();
    if (fmt.wrap) format.wrapStrategy = "WRAP";
    if (fmt.numberFormat || fmt.customFormat)
      format.numberFormat = { type: GOOGLE_NUMBER_TYPES[fmt.numberFormat ?? "custom"] ?? "NUMBER", ...(fmt.customFormat ? { pattern: fmt.customFormat } : {}) };
  }
  return {
    ...(value ? { userEnteredValue: value } : {}),
    ...(Object.keys(format).length ? { userEnteredFormat: format } : {}),
    ...(cell.note ? { note: cell.note } : {}),
  };
}

function unusedGid(taken: Set<number>, seed: string) {
  let value = 0;
  for (const letter of seed) value = (value * 31 + letter.charCodeAt(0)) % 2_000_000_000;
  for (let gid = 1_000_000 + (value % 900_000_000); ; gid += 1) if (!taken.has(gid)) return gid;
}

/**
 * The batchUpdate that makes Google's spreadsheet the merged one. New sheets
 * get their Google id chosen here, so the whole write is one request and the
 * pairing is known before Google answers.
 */
export function sheetsRequests(remote: SheetState[], merged: SheetState[], grid: Map<number, { rows: number; columns: number }>) {
  const requests: Request[] = [];
  const taken = new Set(remote.map((sheet) => sheet.gid!).filter((gid) => gid !== undefined));
  const remoteById = new Map(remote.map((sheet) => [sheet.id, sheet]));
  const keep = new Set(merged.map((sheet) => sheet.id));
  const pairing = new Map<string, number>();
  merged.forEach((sheet, index) => {
    const existing = remoteById.get(sheet.id);
    if (existing?.gid !== undefined) {
      pairing.set(sheet.id, existing.gid);
      return;
    }
    const gid = unusedGid(taken, sheet.id);
    taken.add(gid);
    pairing.set(sheet.id, gid);
    requests.push({ addSheet: { properties: { sheetId: gid, title: uniqueTitle(sheet.name, merged, remote, sheet.id), index } } });
    grid.set(gid, { rows: 1_000, columns: 26 });
  });
  for (const sheet of remote) if (!keep.has(sheet.id) && sheet.gid !== undefined && merged.length) requests.push({ deleteSheet: { sheetId: sheet.gid } });

  for (const sheet of merged) {
    const gid = pairing.get(sheet.id)!;
    const before = remoteById.get(sheet.id);
    const props: Record<string, unknown> = { sheetId: gid };
    const fields: string[] = [];
    if (before && before.name !== sheet.name) { props.title = sheet.name; fields.push("title"); }
    if (!!before?.hidden !== !!sheet.hidden) { props.hidden = !!sheet.hidden; fields.push("hidden"); }
    const gridProps: Record<string, number> = {};
    if ((before?.frozenRows ?? 0) !== (sheet.frozenRows ?? 0)) { gridProps.frozenRowCount = sheet.frozenRows ?? 0; fields.push("gridProperties.frozenRowCount"); }
    if ((before?.frozenColumns ?? 0) !== (sheet.frozenColumns ?? 0)) { gridProps.frozenColumnCount = sheet.frozenColumns ?? 0; fields.push("gridProperties.frozenColumnCount"); }
    // The grid grows to hold every cell; Google refuses a write outside it.
    const size = grid.get(gid) ?? { rows: 1_000, columns: 26 };
    let rows = size.rows;
    let columns = size.columns;
    for (const key of Object.keys(sheet.cells)) {
      const at = parseAddress(key);
      if (at) { rows = Math.max(rows, at.row + 1); columns = Math.max(columns, at.column + 1); }
    }
    for (const range of sheet.merges ?? []) {
      const at = gridRange(gid, range);
      if (at) { rows = Math.max(rows, at.endRowIndex); columns = Math.max(columns, at.endColumnIndex); }
    }
    if (rows > size.rows) { gridProps.rowCount = rows; fields.push("gridProperties.rowCount"); }
    if (columns > size.columns) { gridProps.columnCount = columns; fields.push("gridProperties.columnCount"); }
    if (Object.keys(gridProps).length) props.gridProperties = gridProps;
    if (fields.length) requests.push({ updateSheetProperties: { properties: props, fields: fields.join(",") } });

    // Cells, one request per run of changed cells in a row.
    const changed = new Map<number, number[]>();
    for (const key of new Set([...Object.keys(sheet.cells), ...Object.keys(before?.cells ?? {})])) {
      if (cellKey(sheet.cells[key]) === cellKey(before?.cells[key])) continue;
      const at = parseAddress(key);
      if (!at) continue;
      changed.set(at.row, [...(changed.get(at.row) ?? []), at.column]);
    }
    for (const [row, columnsChanged] of changed) {
      const sorted = columnsChanged.sort((left, right) => left - right);
      for (let index = 0; index < sorted.length; ) {
        let end = index;
        while (end + 1 < sorted.length && sorted[end + 1] === sorted[end]! + 1) end += 1;
        const values = sorted.slice(index, end + 1).map((column) => cellData(sheet.cells[address(row, column)]));
        requests.push({ updateCells: { start: { sheetId: gid, rowIndex: row, columnIndex: sorted[index] }, rows: [{ values }], fields: CELL_FIELDS } });
        index = end + 1;
      }
    }

    const oldMerges = new Set(before?.merges ?? []);
    const newMerges = new Set(sheet.merges ?? []);
    for (const range of oldMerges) if (!newMerges.has(range)) {
      const at = gridRange(gid, range);
      if (at) requests.push({ unmergeCells: { range: at } });
    }
    for (const range of newMerges) if (!oldMerges.has(range)) {
      const at = gridRange(gid, range);
      if (at) requests.push({ mergeCells: { range: at, mergeType: "MERGE_ALL" } });
    }

    const dimension = (kind: "COLUMNS" | "ROWS", now?: Record<string, number>, was?: Record<string, number>) => {
      for (const key of new Set([...Object.keys(now ?? {}), ...Object.keys(was ?? {})])) {
        if (now?.[key] === was?.[key]) continue;
        const index = Number(key);
        if (!Number.isInteger(index) || index < 0) continue;
        const pixelSize = Math.round(now?.[key] ?? (kind === "COLUMNS" ? DEFAULT_COLUMN_PX : DEFAULT_ROW_PX));
        requests.push({ updateDimensionProperties: {
          range: { sheetId: gid, dimension: kind, startIndex: index, endIndex: index + 1 }, properties: { pixelSize }, fields: "pixelSize",
        } });
      }
    };
    dimension("COLUMNS", sheet.columnWidths, before?.columnWidths);
    dimension("ROWS", sheet.rowHeights, before?.rowHeights);
    const visibility = (kind: "COLUMNS" | "ROWS", now: number[] = [], was: number[] = []) => {
      const hide = new Set(now);
      const shown = new Set(was);
      for (const index of new Set([...now, ...was])) {
        if (hide.has(index) === shown.has(index)) continue;
        requests.push({ updateDimensionProperties: {
          range: { sheetId: gid, dimension: kind, startIndex: index, endIndex: index + 1 },
          properties: { hiddenByUser: hide.has(index) }, fields: "hiddenByUser",
        } });
      }
    };
    visibility("COLUMNS", sheet.hiddenColumns, before?.hiddenColumns);
    visibility("ROWS", sheet.hiddenRows, before?.hiddenRows);
  }
  return { requests, pairing };
}

/** Google refuses two sheets with one name; a new one gets a number. */
function uniqueTitle(name: string, merged: SheetState[], remote: SheetState[], id: string) {
  const others = new Set([...merged, ...remote].filter((sheet) => sheet.id !== id).map((sheet) => sheet.name.toLowerCase()));
  let title = name.slice(0, 100) || "Sheet";
  for (let extra = 2; others.has(title.toLowerCase()); extra += 1) title = `${name.slice(0, 95)} (${extra})`;
  return title;
}
