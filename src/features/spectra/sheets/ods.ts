import { strFromU8, strToU8, zipSync } from "fflate";
import {
  columnName,
  coordinateToAddress,
  parseAddress,
  type SheetCell,
  type SheetsContent,
  type WorkbookSheet,
} from "./model";
import { dateToSerial, serialToDate } from "./excel-serial";
import { OFFICE_ARCHIVE_LIMITS, readBoundedArchive } from "../../../../shared/parser-limits";

const MAX_ROWS = 100_000;
const MAX_COLUMNS = 16_384;
const MAX_CELLS = 1_000_000;

function xml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function elementChildren(node: Element, localName: string) {
  return Array.from(node.children).filter(
    (child) => child.localName === localName,
  );
}

function repeated(element: Element, attribute: string) {
  const value = Number(element.getAttribute(attribute) ?? 1);
  return Number.isInteger(value) && value > 0 ? value : 1;
}

/** Runs `convert` over the parts of a formula outside its quoted text, which is kept as written. */
function outsideText(formula: string, convert: (part: string) => string) {
  let out = "";
  let at = 0;
  while (at < formula.length) {
    const quote = formula.indexOf('"', at);
    if (quote < 0) {
      out += convert(formula.slice(at));
      break;
    }
    out += convert(formula.slice(at, quote));
    // A doubled quote is one quote inside the text.
    let close = quote + 1;
    while (close < formula.length) {
      if (formula[close] === '"' && formula[close + 1] === '"') close += 2;
      else if (formula[close] === '"') break;
      else close += 1;
    }
    out += formula.slice(quote, close + 1);
    at = close + 1;
  }
  return out;
}

/** One end of an OpenFormula reference (`$Sheet1.$A$1`, `.B2`) as Spectra writes it (`Sheet1!$A$1`, `B2`). */
function odfEnd(part: string) {
  const match = /^(?:\$?(?:'((?:[^']|'')+)'|([^.']*)))?\.(\$?[A-Z]+\$?\d+|\$?[A-Z]+|\$?\d+)$/i.exec(part.trim());
  if (!match) return null;
  const sheet = match[1]?.replaceAll("''", "'") ?? match[2];
  if (!sheet) return { sheet: null, cell: match[3]!.toUpperCase() };
  return { sheet, cell: match[3]!.toUpperCase() };
}

const sheetPrefix = (sheet: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet) ? `${sheet}!` : `'${sheet.replaceAll("'", "''")}'!`);

/** An OpenFormula formula (`of:=SUM([.$A$1:.A3];"a;b")`) as Spectra writes it (`=SUM($A$1:A3,"a;b")`). */
export function odfFormula(value: string) {
  const body = value.replace(/^(?:of:)?=/i, "");
  return `=${outsideText(body, (part) =>
    part
      .replace(/\[([^\]]+)\]/g, (whole, inner: string) => {
        const [first, second] = inner.split(":");
        const from = first ? odfEnd(first) : null;
        if (!from) return whole;
        const prefix = from.sheet ? sheetPrefix(from.sheet) : "";
        if (second === undefined) return prefix + from.cell;
        const to = odfEnd(second);
        return to ? `${prefix}${from.cell}:${to.cell}` : whole;
      })
      .replaceAll(";", ","),
  )}`;
}

/** A reference Spectra writes: an optional sheet, then a cell or a range of cells, `$` kept. */
const SPECTRA_REFERENCE =
  /(^|[^A-Za-z0-9_.'!$])(?:'((?:[^']|'')+)'!|([A-Za-z_][A-Za-z0-9_]*)!)?(\$?[A-Z]{1,3}\$?\d+)(?::(\$?[A-Z]{1,3}\$?\d+))?(?![A-Za-z0-9_(])/g;

/** A Spectra formula as OpenFormula, the form .ods files keep. */
export function spectraFormula(value: string) {
  const body = value.replace(/^=/, "");
  return `of:=${outsideText(body, (part) =>
    part
      .replaceAll(",", ";")
      .replace(SPECTRA_REFERENCE, (_whole, before: string, quoted: string | undefined, plain: string | undefined, from: string, to: string | undefined) => {
        const name = quoted?.replaceAll("''", "'") ?? plain;
        const sheet = name ? (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replaceAll("'", "''")}'`) : "";
        return `${before}[${sheet}.${from}${to ? `:.${to}` : ""}]`;
      }),
  )}`;
}

function cellText(cell: Element) {
  return Array.from(cell.getElementsByTagName("text:p"))
    .map((paragraph) => paragraph.textContent ?? "")
    .join("\n");
}

function parseCell(cell: Element): SheetCell {
  const formula = cell.getAttribute("table:formula");
  const kind = cell.getAttribute("office:value-type");
  const text = cellText(cell);
  const annotation = elementChildren(cell, "annotation")[0];
  const note = annotation
    ? Array.from(annotation.children)
        .filter((child) => child.localName === "p")
        .map((paragraph) => paragraph.textContent ?? "")
        .join("\n")
        .trim()
    : "";
  let value: SheetCell["value"];
  if (kind === "float" || kind === "currency" || kind === "percentage") {
    const numeric = Number(cell.getAttribute("office:value"));
    value = Number.isFinite(numeric) ? numeric : text;
  } else if (kind === "boolean")
    value = cell.getAttribute("office:boolean-value") === "true";
  else if (kind === "date") {
    // A date without a zone is the day as written, not a moment somewhere.
    const written = cell.getAttribute("office:date-value") ?? "";
    const parsed = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(written) || !written.includes("T") ? written : `${written}Z`);
    value = Number.isFinite(parsed) ? dateToSerial(new Date(parsed)) : text;
  } else value = text;
  return {
    ...(formula ? { formula: odfFormula(formula) } : {}),
    ...(value !== "" || !formula ? { value } : {}),
    ...(note ? { note } : {}),
    ...(kind === "percentage"
      ? { format: { numberFormat: "percent" as const } }
      : kind === "currency"
        ? { format: { numberFormat: "currency" as const } }
        : kind === "date"
          ? { format: { numberFormat: "date" as const } }
          : {}),
  };
}

export async function importOds(
  buffer: ArrayBuffer,
  current: SheetsContent,
): Promise<{ next: SheetsContent; unsupported: string[] }> {
  const archive = (await readBoundedArchive(new Uint8Array(buffer), OFFICE_ARCHIVE_LIMITS)).entries;
  const contentFile = archive["content.xml"];
  if (!contentFile)
    throw new Error("ODS_CONTENT_MISSING: content.xml is absent.");
  const document = new DOMParser().parseFromString(
    strFromU8(contentFile),
    "application/xml",
  );
  if (document.getElementsByTagName("parsererror").length)
    throw new Error("ODS_XML_INVALID: content.xml could not be parsed.");
  const tables = Array.from(document.getElementsByTagName("table:table"));
  if (!tables.length)
    throw new Error("ODS_SHEET_MISSING: No worksheet was found.");
  let cellCount = 0;
  let formulaCount = 0;
  let mergedCount = 0;
  const sheets: WorkbookSheet[] = tables
    .slice(0, 256)
    .map((table, tableIndex) => {
      const cells: Record<string, SheetCell> = {};
      const mergedRanges: string[] = [];
      let rowIndex = 0;
      for (const row of elementChildren(table, "table-row")) {
        const rowRepeat = Math.min(
          repeated(row, "table:number-rows-repeated"),
          MAX_ROWS - rowIndex,
        );
        for (let repeatedRow = 0; repeatedRow < rowRepeat; repeatedRow += 1) {
          let columnIndex = 0;
          for (const sourceCell of Array.from(row.children).filter((child) =>
            ["table-cell", "covered-table-cell"].includes(child.localName),
          )) {
            const columnRepeat = Math.min(
              repeated(sourceCell, "table:number-columns-repeated"),
              MAX_COLUMNS - columnIndex,
            );
            const parsed = parseCell(sourceCell);
            const meaningful = Boolean(
              parsed.formula || parsed.value !== "" || parsed.format || parsed.note,
            );
            for (
              let repeatedColumn = 0;
              repeatedColumn < columnRepeat;
              repeatedColumn += 1
            ) {
              if (meaningful && cellCount < MAX_CELLS) {
                const address = coordinateToAddress({
                  row: rowIndex,
                  column: columnIndex + repeatedColumn,
                });
                cells[address] = {
                  ...parsed,
                  provenance: { source: "ODS import", importedAt: Date.now() },
                };
                cellCount += 1;
                if (parsed.formula) formulaCount += 1;
              }
            }
            const columnSpan = repeated(
              sourceCell,
              "table:number-columns-spanned",
            );
            const rowSpan = repeated(sourceCell, "table:number-rows-spanned");
            if (
              (columnSpan > 1 || rowSpan > 1) &&
              mergedRanges.length < 10_000
            ) {
              const start = coordinateToAddress({
                row: rowIndex,
                column: columnIndex,
              });
              const end = coordinateToAddress({
                row: Math.min(MAX_ROWS - 1, rowIndex + rowSpan - 1),
                column: Math.min(MAX_COLUMNS - 1, columnIndex + columnSpan - 1),
              });
              mergedRanges.push(`${start}:${end}`);
              mergedCount += 1;
            }
            columnIndex += columnRepeat;
            if (columnIndex >= MAX_COLUMNS) break;
          }
          rowIndex += 1;
          if (rowIndex >= MAX_ROWS || cellCount >= MAX_CELLS) break;
        }
        if (rowIndex >= MAX_ROWS || cellCount >= MAX_CELLS) break;
      }
      const extent = Object.keys(cells).reduce(
        (current, address) => {
          const coordinate = parseAddress(address);
          return coordinate
            ? {
                row: Math.max(current.row, coordinate.row),
                column: Math.max(current.column, coordinate.column),
              }
            : current;
        },
        { row: -1, column: -1 },
      );
      return {
        id: `sheet-${crypto.randomUUID()}`,
        name: table.getAttribute("table:name") || `Sheet ${tableIndex + 1}`,
        cells,
        tables: [],
        charts: [],
        rowCount: Math.min(MAX_ROWS, Math.max(100, extent.row + 21, rowIndex)),
        columnCount: Math.min(MAX_COLUMNS, Math.max(26, extent.column + 6)),
        hiddenRows: [],
        hiddenColumns: [],
        columnWidths: {},
        rowHeights: {},
        mergedRanges,
        conditionalFormats: [],
        rowIdentities: {},
        columnIdentities: {},
      };
    });
  const next: SheetsContent = {
    ...current,
    sheets,
    activeSheetId: sheets[0]!.id,
  };
  const unsupported = [
    "ODS charts, pivot tables, drawing objects, scripts, and external data links are not imported",
    "Complex OpenFormula expressions may require review after conversion to Spectra formulas",
    "Advanced ODS styles and conditional formats are retained only in the immutable original",
    ...(cellCount >= MAX_CELLS
      ? [
          `Import stopped at the ${MAX_CELLS.toLocaleString()}-cell safety ceiling`,
        ]
      : []),
  ];
  return {
    next,
    unsupported: [
      ...unsupported,
      `${formulaCount} formulas and ${mergedCount} merged ranges were converted`,
    ],
  };
}

function usedBounds(sheet: WorkbookSheet) {
  let rows = 1;
  let columns = 1;
  for (const address of Object.keys(sheet.cells)) {
    const coordinate = parseAddress(address);
    if (!coordinate) continue;
    rows = Math.max(rows, coordinate.row + 1);
    columns = Math.max(columns, coordinate.column + 1);
  }
  return {
    rows: Math.min(rows, MAX_ROWS),
    columns: Math.min(columns, MAX_COLUMNS),
  };
}

const NO_SPAN = { columns: 1, rows: 1 };

function cellXml(cell: SheetCell | undefined, span = NO_SPAN, covered = false, date1904 = false) {
  const tag = covered ? "table:covered-table-cell" : "table:table-cell";
  const spans = `${span.columns > 1 ? ` table:number-columns-spanned="${span.columns}"` : ""}${span.rows > 1 ? ` table:number-rows-spanned="${span.rows}"` : ""}`;
  if (!cell) return `<${tag}${spans}/>`;
  const formula = cell.formula ? ` table:formula="${xml(spectraFormula(cell.formula))}"` : "";
  const note = cell.note ? `<office:annotation>${cell.note.split("\n").map((line) => `<text:p>${xml(line)}</text:p>`).join("")}</office:annotation>` : "";
  const value = cell.value;
  let typed: string;
  let shown: string;
  const kind = cell.format?.numberFormat;
  if (typeof value === "number" && (kind === "date" || kind === "time") && Number.isFinite(value)) {
    const iso = serialToDate(value, date1904).toISOString().replace(/\.\d{3}Z$/, "").replace(/Z$/, "");
    typed = ` office:value-type="date" office:date-value="${kind === "date" && iso.endsWith("T00:00:00") ? iso.slice(0, 10) : iso}"`;
    shown = iso.slice(0, kind === "date" ? 10 : 19).replace("T", " ");
  } else if (typeof value === "number") {
    const type = kind === "percent" ? "percentage" : kind === "currency" ? "currency" : "float";
    typed = ` office:value-type="${type}" office:value="${value}"`;
    shown = String(value);
  } else if (typeof value === "boolean") {
    typed = ` office:value-type="boolean" office:boolean-value="${value}"`;
    shown = value ? "TRUE" : "FALSE";
  } else {
    typed = ` office:value-type="string"`;
    shown = value === null || value === undefined ? "" : String(value);
  }
  return `<${tag}${spans}${typed}${formula}>${note}<text:p>${xml(shown)}</text:p></${tag}>`;
}

/** Where each merged range starts and which cells it covers. */
function mergesOf(sheet: WorkbookSheet) {
  const starts = new Map<string, { columns: number; rows: number }>();
  const covered = new Set<string>();
  for (const range of sheet.mergedRanges ?? []) {
    const [from, to] = range.split(":").map((address) => parseAddress(address));
    if (!from || !to) continue;
    starts.set(`${from.row}:${from.column}`, { columns: to.column - from.column + 1, rows: to.row - from.row + 1 });
    for (let row = from.row; row <= to.row; row += 1)
      for (let column = from.column; column <= to.column; column += 1) if (row !== from.row || column !== from.column) covered.add(`${row}:${column}`);
  }
  return { starts, covered };
}

export function exportOds(content: SheetsContent) {
  const date1904 = content.workbook?.date1904 === true;
  const tables = content.sheets
    .map((sheet) => {
      const bounds = usedBounds(sheet);
      const { starts, covered } = mergesOf(sheet);
      // Only the rows that hold something are written out; a run of empty rows is one repeated row.
      const byRow = new Map<number, number[]>();
      for (const address of Object.keys(sheet.cells)) {
        const at = parseAddress(address);
        if (at && at.row < bounds.rows && at.column < bounds.columns) byRow.set(at.row, [...(byRow.get(at.row) ?? []), at.column]);
      }
      for (const key of [...starts.keys(), ...covered]) {
        const [row, column] = key.split(":").map(Number) as [number, number];
        if (row < bounds.rows) byRow.set(row, [...(byRow.get(row) ?? []), column]);
      }
      const rows: string[] = [];
      let emptyRun = 0;
      const flushEmpty = () => {
        if (emptyRun) rows.push(`<table:table-row${emptyRun > 1 ? ` table:number-rows-repeated="${emptyRun}"` : ""}><table:table-cell/></table:table-row>`);
        emptyRun = 0;
      };
      for (let row = 0; row < bounds.rows; row += 1) {
        const columns = byRow.get(row);
        if (!columns) {
          emptyRun += 1;
          continue;
        }
        flushEmpty();
        const last = Math.max(...columns);
        const cells: string[] = [];
        let gap = 0;
        for (let column = 0; column <= last; column += 1) {
          const key = `${row}:${column}`;
          const cell = sheet.cells[`${columnName(column)}${row + 1}`];
          if (!cell && !starts.has(key) && !covered.has(key)) {
            gap += 1;
            continue;
          }
          if (gap) cells.push(`<table:table-cell${gap > 1 ? ` table:number-columns-repeated="${gap}"` : ""}/>`);
          gap = 0;
          cells.push(cellXml(cell, starts.get(key), covered.has(key), date1904));
        }
        rows.push(`<table:table-row>${cells.join("")}</table:table-row>`);
      }
      flushEmpty();
      return `<table:table table:name="${xml(sheet.name)}">${rows.join("")}</table:table>`;
    })
    .join("");
  const contentXml = `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2" office:version="1.3"><office:body><office:spreadsheet>${tables}</office:spreadsheet></office:body></office:document-content>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>`;
  const emptyDocument = (kind: "styles" | "meta") =>
    `<?xml version="1.0" encoding="UTF-8"?><office:document-${kind} xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.3"/>`;
  return zipSync({
    mimetype: [
      strToU8("application/vnd.oasis.opendocument.spreadsheet"),
      { level: 0 },
    ],
    "content.xml": strToU8(contentXml),
    "styles.xml": strToU8(emptyDocument("styles")),
    "meta.xml": strToU8(emptyDocument("meta")),
    "META-INF": { "manifest.xml": strToU8(manifest) },
  });
}
