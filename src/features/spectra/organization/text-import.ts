import { inferRuntime, normalizeCodeContent } from "../code/model";
import { documentFromMarkdown } from "../ai/harness/authoring/document";
import { coordinateToAddress, normalizeSheetsContent, parseDelimited } from "../sheets/model";
import { parseCellInput } from "../sheets/operations";

/*
 * What a plain text file becomes: a table a spreadsheet, code a code
 * artifact, Markdown a document with its headings and lists. The same in the
 * app and for a file that comes in through a chat.
 */

const MOST_ROWS = 100_000;
const MOST_COLUMNS = 16_384;

export function sheetFromDelimited(name: string, text: string) {
  const rows = parseDelimited(text.replace(/^\uFEFF/, ""), /\.tsv$/i.test(name) ? "\t" : ",", { keepBlankRows: true }).slice(0, MOST_ROWS);
  const locale = "en-US";
  const cells = Object.fromEntries(
    rows.flatMap((values, row) =>
      values.slice(0, MOST_COLUMNS).flatMap((value, column) => (value === "" ? [] : [[coordinateToAddress({ row, column }), parseCellInput(value, locale)] as const])),
    ),
  );
  const title = name.replace(/\.[^.]+$/, "").replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31);
  return normalizeSheetsContent({
    workbook: { calculationMode: "automatic", locale },
    sheets: [
      {
        id: "sheet-1",
        name: title || "Sheet1",
        cells,
        rowCount: Math.max(100, rows.length + 20),
        columnCount: rows.reduce((most, row) => Math.max(most, Math.min(row.length, MOST_COLUMNS)), 26),
        tables: [],
        charts: [],
      },
    ],
    activeSheetId: "sheet-1",
  });
}

export function codeFromFile(name: string, text: string) {
  const built = normalizeCodeContent({ files: [{ id: "file-1", path: name, source: text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n") }] });
  const runtime = inferRuntime(built.files);
  return normalizeCodeContent({ ...built, runtime, visualisation: { ...built.visualisation, enabled: runtime === "browser" || runtime === "react" } });
}

/** Null when the text can't be read as Markdown, such as one with Spectra's own markers in it. */
export function documentFromMarkdownFile(text: string) {
  try {
    return documentFromMarkdown(text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n"));
  } catch {
    return null;
  }
}
