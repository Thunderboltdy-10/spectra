import { isDocxExtension, isOfficeExtension, isSpreadsheetExtension } from "../../../../shared/native-formats";
import { readBoundedArchive, OFFICE_ARCHIVE_LIMITS, tooMuchForServer } from "../../../../shared/parser-limits";
import type { LensFidelityEntry } from "./types";

/*
 * An Office file opened into what its artifact is made from. It runs on the device of
 * whoever brings the file in (office-import-client.ts); our server only keeps
 * what comes out. No DOM, so a worker can do it.
 */

export type OfficeImport = {
  blueprintKey: "document" | "sheets" | "presentation";
  nativeFormat: string;
  projection: unknown;
  fidelityReport: Array<{ scope: string; level: "exact" | "adapted" | "unsupported"; message: string }>;
  unsupportedFeatures: string[];
};

/** Convex keeps the report on the import's row, so a very long one is said in a sentence. */
const MOST_REPORT = 80_000;

function reportOf(entries: readonly LensFidelityEntry[]) {
  const report = entries.map((entry) => ({
    scope: entry.feature,
    level: entry.class === "NATIVE" || entry.class === "PRESERVED" ? ("exact" as const) : ("adapted" as const),
    message: entry.reason ?? `Kept as it is in the file: ${entry.feature}.`,
  }));
  return {
    fidelityReport: JSON.stringify(report).length <= MOST_REPORT ? report : [{ scope: "native", level: "adapted" as const, message: "What Spectra can't edit stays in the original file." }],
    unsupportedFeatures: entries.filter((entry) => entry.class === "EXTENSION").map((entry) => entry.feature),
  };
}

export async function openOfficeImport(format: string, bytes: Uint8Array): Promise<OfficeImport> {
  if (!isOfficeExtension(format)) throw new Error("IMPORT_OFFICE_FORMAT_UNSUPPORTED");
  // Saving it back happens on the server, so one that is too much for it would open here and never save.
  if (tooMuchForServer((await readBoundedArchive(bytes, OFFICE_ARCHIVE_LIMITS)).entries))
    throw new Error("There is too much in this file for Spectra to open and save. Split it into smaller files.");
  if (isDocxExtension(format)) {
    const { docxLens } = await import("./docx-lens");
    const opened = await docxLens.open(bytes, "strict-native");
    return { blueprintKey: "document", nativeFormat: format, projection: opened.projection, ...reportOf(opened.fidelityMap.entries) };
  }
  if (isSpreadsheetExtension(format)) {
    const { xlsxLens } = await import("./xlsx-lens");
    const opened = await xlsxLens.open(bytes, "strict-native");
    return { blueprintKey: "sheets", nativeFormat: format, projection: opened.projection, ...reportOf(opened.fidelityMap.entries) };
  }
  const { pptxLens } = await import("./pptx-lens");
  const opened = await pptxLens.open(bytes, "strict-native");
  return { blueprintKey: "presentation", nativeFormat: format, projection: opened.projection, ...reportOf(opened.fidelityMap.entries) };
}
