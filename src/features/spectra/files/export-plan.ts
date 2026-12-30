/*
 * What each type can leave Spectra as, best first, and what a choice of several
 * works can be together. One table: the menu, the writers and the AI's tool all
 * read it. Kept apart from the writers so the menu is cheap to open.
 */

export type ExportWork = {
  artifactId: string;
  title: string;
  kind: string;
  /** A part of it under a name of its own, in place of the whole: a frame of a board. */
  part?: unknown;
};
export type ExportPacking = "one" | "zip";

export const EXPORT_FORMATS = {
  pdf: { label: "PDF", detail: "Pages to read or hand in", extension: "pdf", mediaType: "application/pdf" },
  print: { label: "Print", detail: "Opens the print window", extension: "", mediaType: "" },
  word: { label: "Word", detail: "To go on writing in Word", extension: "docx", mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  powerpoint: { label: "PowerPoint", detail: "Slides to edit in PowerPoint", extension: "pptx", mediaType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  excel: { label: "Excel", detail: "With its formulas and graphs", extension: "xlsx", mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  office: { label: "Office files", detail: "Word, PowerPoint or Excel, each as it is", extension: "", mediaType: "" },
  google: { label: "Google Drive", detail: "Opens in Docs, Slides or Sheets", extension: "", mediaType: "" },
  onedrive: { label: "OneDrive", detail: "Opens in Word, PowerPoint or Excel", extension: "", mediaType: "" },
  csv: { label: "CSV", detail: "Plain rows for any program", extension: "csv", mediaType: "text/csv;charset=utf-8" },
  markdown: { label: "Markdown", detail: "Plain text with its headings", extension: "md", mediaType: "text/markdown;charset=utf-8" },
  png: { label: "Pictures", detail: "A sharp PNG of each page", extension: "png", mediaType: "image/png" },
  svg: { label: "SVG", detail: "A drawing that stays sharp at any size", extension: "svg", mediaType: "image/svg+xml;charset=utf-8" },
  anki: { label: "Anki", detail: "A deck with its pictures and equations", extension: "apkg", mediaType: "application/octet-stream" },
  quizlet: { label: "Quizlet", detail: "Text for Quizlet’s Import box", extension: "txt", mediaType: "text/plain;charset=utf-8" },
  moodle: { label: "Moodle", detail: "Questions for a course’s question bank", extension: "xml", mediaType: "application/xml;charset=utf-8" },
  qti: { label: "QTI", detail: "For Canvas, Blackboard and other school tools", extension: "zip", mediaType: "application/zip" },
  kahoot: { label: "Kahoot", detail: "Kahoot’s own Excel sheet", extension: "xlsx", mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  json: { label: "JSON", detail: "Everything, to bring back or to build on", extension: "json", mediaType: "application/json;charset=utf-8" },
  files: { label: "Code files", detail: "The project as it is", extension: "zip", mediaType: "application/zip" },
  original: { label: "The file itself", detail: "As it was added", extension: "", mediaType: "" },
} as const;
export type ExportFormat = keyof typeof EXPORT_FORMATS;

/** Per type only what makes sense, best first. */
const FORMATS_OF = {
  document: ["pdf", "print", "word", "google", "onedrive", "markdown", "png"],
  presentation: ["pdf", "print", "powerpoint", "google", "onedrive", "png"],
  sheets: ["excel", "pdf", "print", "google", "onedrive", "csv"],
  whiteboard: ["pdf", "print", "png", "svg"],
  flashcard_deck: ["anki", "quizlet", "pdf", "print", "csv"],
  quiz: ["pdf", "print", "word", "google", "moodle", "qti", "kahoot", "csv", "json"],
  code: ["files", "pdf", "print", "png"],
  resource: ["original", "print"],
} as const satisfies Record<string, readonly ExportFormat[]>;
export type ExportKind = keyof typeof FORMATS_OF;

export const EXPORT_KINDS = Object.keys(FORMATS_OF) as ExportKind[];
export const exportable = (kind: string): kind is ExportKind => Object.hasOwn(FORMATS_OF, kind);

/** The Office file a type becomes. */
export const OFFICE_FORMAT: Partial<Record<ExportKind, "word" | "powerpoint" | "excel">> = { document: "word", presentation: "powerpoint", sheets: "excel", quiz: "word" };

/** The formats one type can leave as, or null when it has none. */
export const formatsOf = (kind: string): readonly ExportFormat[] => (exportable(kind) ? FORMATS_OF[kind] : []);

const has = (kind: string, format: ExportFormat) => formatsOf(kind).includes(format);

/**
 * What a choice of works can be together: a single type keeps its own list;
 * a mixture has what makes sense for all of it, each work as the nearest it
 * has (a deck of cards among documents sent to Office goes as a PDF).
 */
export function exportFormats(works: readonly ExportWork[]): ExportFormat[] {
  const kinds = [...new Set(works.map((work) => work.kind).filter(exportable))];
  if (kinds.length <= 1) return [...formatsOf(kinds[0] ?? "")];
  const mixed: ExportFormat[] = ["pdf", "print"];
  if (kinds.some((kind) => OFFICE_FORMAT[kind])) mixed.push("office");
  if (kinds.some((kind) => has(kind, "google"))) mixed.push("google");
  if (kinds.some((kind) => has(kind, "onedrive"))) mixed.push("onedrive");
  mixed.push("png");
  return mixed;
}

/** The format one work gets when a choice of several is sent out in `format`; null when it has nothing for it. */
export function formatFor(kind: string, format: ExportFormat): ExportFormat | null {
  if (!exportable(kind)) return null;
  if (format === "office") return OFFICE_FORMAT[kind] ?? (kind === "resource" ? "original" : "pdf");
  // A file that was added is itself in every format; to print it, it is drawn.
  if (kind === "resource") return format === "print" ? "print" : "original";
  // What Drive or a picture can't be made of goes as its pages.
  if (format === "google" || format === "onedrive") return has(kind, format) ? format : "pdf";
  if (format === "png" && !has(kind, "png")) return "pdf";
  return has(kind, format) ? format : null;
}

export type ExportPlan = {
  ready: ExportWork[];
  /** What has no way out at all, or none in this format. */
  skipped: ExportWork[];
  /** Whether everything can go into a single file in this format. */
  canBeOne: boolean;
};

export function exportPlan(works: readonly ExportWork[], format: ExportFormat): ExportPlan {
  const ready = works.filter((work) => formatFor(work.kind, format));
  const skipped = works.filter((work) => !formatFor(work.kind, format));
  // A PDF takes pages of any type; documents join in Word with a page break
  // between them; decks of cards join in Anki. The rest keep their own files.
  const joins = format === "pdf" ? ready.every((work) => work.kind !== "resource") : format === "print" || format === "anki" || format === "quizlet" || (format === "word" && ready.every((work) => work.kind === "document"));
  return { ready, skipped, canBeOne: ready.length <= 1 || joins };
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

/** Names inside one zip: the second of two alike is numbered. */
export function zipNames(files: ReadonlyArray<{ name: string }>): string[] {
  const used = new Set<string>();
  return files.map(({ name }) => {
    let own = name;
    for (let copy = 2; used.has(own.toLowerCase()); copy += 1) own = name.replace(/(\.[a-z0-9]+)?$/i, ` (${copy})$1`);
    used.add(own.toLowerCase());
    return own;
  });
}

/** What a skipped set is called, in a few plain words. */
export function skippedWords(skipped: readonly ExportWork[]) {
  if (!skipped.length) return null;
  if (skipped.length === 1) return `“${skipped[0]!.title || "Untitled"}” has nothing to export, so it was left out.`;
  return `${skipped.length} of these have nothing to export, so they were left out.`;
}
