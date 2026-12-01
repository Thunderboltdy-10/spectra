/*
 * Exporting several works at once (10-sequence, Phase 7 "Writing"): what can
 * go out, in what format, and whether it can be one file. Kept apart from the
 * writers so the choice is cheap to make while the dialog is open.
 */

export type ExportFormat = "pdf" | "office";
export type ExportPacking = "one" | "zip";
export type ExportWork = { artifactId: string; title: string; kind: string };

export const EXPORT_KINDS = ["document", "presentation", "sheets"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

export const OFFICE_EXTENSION: Record<ExportKind, string> = { document: "docx", presentation: "pptx", sheets: "xlsx" };
export const OFFICE_NAME: Record<ExportKind, string> = { document: "Word", presentation: "PowerPoint", sheets: "Excel" };

export const exportable = (kind: string): kind is ExportKind => (EXPORT_KINDS as readonly string[]).includes(kind);

export type ExportPlan = {
  ready: ExportWork[];
  skipped: ExportWork[];
  /** Whether everything can go into a single file in this format. */
  canBeOne: boolean;
  /** The office formats this choice produces, for the dialog's words. */
  officeNames: string[];
};

export function exportPlan(works: readonly ExportWork[], format: ExportFormat): ExportPlan {
  const ready = works.filter((work) => exportable(work.kind));
  const skipped = works.filter((work) => !exportable(work.kind));
  const kinds = [...new Set(ready.map((work) => work.kind as ExportKind))];
  // A PDF takes pages of any kind; Word documents join with a page break
  // between them. Decks and workbooks keep their own files.
  const canBeOne = ready.length <= 1 || format === "pdf" || (kinds.length === 1 && kinds[0] === "document");
  return { ready, skipped, canBeOne, officeNames: kinds.map((kind) => OFFICE_NAME[kind]) };
}

/** A file name the person's computer accepts, never repeated inside one zip. */
export function exportFileNames(titles: readonly string[], extension: string) {
  const used = new Map<string, number>();
  return titles.map((title) => {
    // A work named after the file it came from ("Marks.xlsx") is not named twice.
    const stem = (title.trim().replace(/\.(docx?|pptx?|xlsx?|pdf|odt|ods|odp|csv|md|txt)$/i, "").trim() || "Untitled").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/\.+$/, "").slice(0, 120) || "Untitled";
    const key = stem.toLowerCase();
    const seen = used.get(key) ?? 0;
    used.set(key, seen + 1);
    return `${seen ? `${stem} (${seen + 1})` : stem}.${extension}`;
  });
}

/** What a skipped set is called, in a few plain words. */
export function skippedWords(skipped: readonly ExportWork[]) {
  if (!skipped.length) return null;
  if (skipped.length === 1) return `“${skipped[0]!.title || "Untitled"}” can’t be exported yet, so it’s left out.`;
  return `${skipped.length} of these can’t be exported yet, so they’re left out.`;
}
