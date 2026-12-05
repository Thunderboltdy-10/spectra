import "server-only";

import type { SpectraHead, SyncContext } from "../spectra-head";
import { conflictNote, hashOf } from "../sync-shared";
import { GoogleError, googleRemoteError, liveFile, type DriveFile, type GoogleClient } from "./api";
import { commitGoogle, type Outcome } from "./docs";
import {
  mergeSheets, readSpreadsheet, sheetFromSpectra, sheetsRequests, spectraWorkbook,
  type GoogleSpreadsheet, type SheetState, type SheetsBase, type SpectraSheet,
} from "./sheets-lens";

/*
 * One sync of one Google Sheet (docs/connectors/README.md "Google Sheets").
 * Read, merge cell by cell, write the difference in one batchUpdate, read
 * again so the base is what Sheets holds, commit once. Sheets has no
 * revision fence, so a cell typed in Sheets between the read and the write
 * can be overwritten only when Spectra changed that same cell; the re-read
 * after the write catches it and the next sync shows it.
 */

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const MAX_CELLS = 300_000;
const GRID_FIELDS = [
  "spreadsheetId", "properties.title",
  "sheets(properties(sheetId,title,index,hidden,gridProperties(rowCount,columnCount,frozenRowCount,frozenColumnCount)),merges," +
    "data(startRow,startColumn,columnMetadata(pixelSize,hiddenByUser),rowMetadata(pixelSize,hiddenByUser)," +
    "rowData.values(userEnteredValue,effectiveValue,note,userEnteredFormat(textFormat,backgroundColor,backgroundColorStyle," +
    "horizontalAlignment,verticalAlignment,wrapStrategy,numberFormat),effectiveFormat.numberFormat)))",
].join(",");

export async function getSpreadsheet(client: GoogleClient, fileId: string) {
  // Sizes first: a grid too large to sync is refused before its cells are fetched.
  const outline = await client.request<GoogleSpreadsheet>(
    "GET", `${SHEETS}/${encodeURIComponent(fileId)}?fields=${encodeURIComponent("sheets.properties.gridProperties(rowCount,columnCount)")}`,
  ).catch(googleRemoteError);
  const cells = (outline.sheets ?? []).reduce((sum, sheet) =>
    sum + (sheet.properties?.gridProperties?.rowCount ?? 0) * (sheet.properties?.gridProperties?.columnCount ?? 0), 0);
  if (cells > MAX_CELLS) throw new Error("WORK_TOO_LARGE: This Google Sheet is too large to sync.");
  return client.request<GoogleSpreadsheet>(
    "GET", `${SHEETS}/${encodeURIComponent(fileId)}?includeGridData=true&fields=${encodeURIComponent(GRID_FIELDS)}`,
  ).catch(googleRemoteError);
}

const gridOf = (spreadsheet: GoogleSpreadsheet) => new Map((spreadsheet.sheets ?? []).map((sheet) => [
  sheet.properties.sheetId,
  { rows: sheet.properties.gridProperties?.rowCount ?? 1_000, columns: sheet.properties.gridProperties?.columnCount ?? 26 },
]));

/** Spectra's sheets as states, each carrying the Google sheet it was paired with. */
export function localSheets(content: Record<string, unknown>, base: SheetsBase | null): SheetState[] {
  const gidOf = new Map((base?.sheets ?? []).map((sheet) => [sheet.id, sheet.gid]));
  return ((content.sheets as SpectraSheet[] | undefined) ?? []).map((sheet) => sheetFromSpectra(sheet, gidOf.get(sheet.id)));
}

const takenIds = (...lists: SheetState[][]) => new Set(lists.flat().map((sheet) => sheet.id));

export async function readSheets(client: GoogleClient, fileId: string, pairing: SheetsBase | null, local: SheetState[]) {
  const spreadsheet = await getSpreadsheet(client, fileId);
  return { spreadsheet, sheets: readSpreadsheet(spreadsheet, pairing, takenIds(local, pairing?.sheets ?? [])) };
}

export const sheetsBaseHash = (base: SheetsBase) => hashOf(base);

export async function syncGoogleSheet(
  context: SyncContext, job: { bindingId: string; generation: number }, client: GoogleClient,
  head: SpectraHead, base: SheetsBase,
): Promise<Outcome> {
  const fileId = context.binding.externalId;
  // The last read before a delete at the source: what Drive holds comes in, nothing goes out.
  const final = context.binding.final === true;
  const file = await liveFile(client, fileId, final);
  const local = localSheets(head.value.content, base);
  const fresh = await readSheets(client, fileId, base, local);
  const remote = fresh.sheets;
  const merged = mergeSheets(base.sheets, local, remote);

  const remoteTitle = file.name;
  const localTitle = head.value.title.trim();
  const titleToGoogle = !final && !!localTitle && localTitle !== base.title && remoteTitle === base.title && localTitle !== remoteTitle;
  const title = remoteTitle !== base.title && remoteTitle ? remoteTitle : localTitle;

  let calls = 0;
  let after = merged.sheets;
  let nextSheets = remote;
  if (merged.localChanged && !final) {
    const { requests, pairing } = sheetsRequests(fresh.sheets, merged.sheets, gridOf(fresh.spreadsheet));
    if (requests.length) {
      // Sheets has no revision check: a Drive version that moved since the read means someone typed. Start over.
      if ((await liveFile(client, fileId)).version !== file.version) throw new Error("CONNECTOR_REMOTE_MOVED");
      await client.request("POST", `${SHEETS}/${encodeURIComponent(fileId)}:batchUpdate`, { requests }).catch((error) => {
        // Two sheets named alike, or a range Sheets refuses: show it on the link rather than retrying forever.
        if (error instanceof GoogleError && error.status === 400) throw new Error(`REMOTE_REFUSED: ${error.message}`);
        return googleRemoteError(error);
      });
      calls += 1;
      const paired: SheetsBase = { version: 1, kind: "sheets", title: base.title,
        sheets: merged.sheets.map((sheet) => ({ ...sheet, gid: pairing.get(sheet.id) })) };
      const written = await readSheets(client, fileId, paired, local);
      // What Sheets now holds is the base; Spectra takes its normalisation (formats, computed values).
      after = mergeSheets(paired.sheets, merged.sheets, written.sheets).sheets;
      nextSheets = written.sheets;
    }
  }
  let latest: DriveFile = file;
  if (titleToGoogle) {
    latest = await client.rename(fileId, localTitle.slice(0, 1_000)).catch(googleRemoteError);
    calls += 1;
  }
  if (calls > 0 && !titleToGoogle) latest = await liveFile(client, fileId);

  const content = spectraWorkbook(head.value.content, after);
  const contentChanged = JSON.stringify(content) !== JSON.stringify(head.value.content);
  const titleChanged = !!title && title !== head.value.title;
  const change = contentChanged || titleChanged
    ? await head.change({ ...head.value, title: titleChanged ? title : head.value.title, content: contentChanged ? content : head.value.content })
    : undefined;

  const nextBase: SheetsBase = { version: 1, kind: "sheets", title: titleToGoogle ? localTitle : remoteTitle, sheets: nextSheets };
  return commitGoogle(context, job, { change, base: nextBase, hash: sheetsBaseHash(nextBase), latest, pushed: calls > 0,
    note: conflictNote(merged.conflicts, "Google Sheets", "cell") });
}
