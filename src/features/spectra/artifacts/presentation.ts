import { BarChart3, Layers, ExcelApp, OneNoteApp, PowerPointApp, WordApp, CalendarCheck2, Code2, File, HelpCircle, Image, Table2, Bot, CalendarDays, FileText, MessageSquare, Presentation, Workflow, type GlyphIcon } from "@/components/icons/glyph-icons";
import type { IconName } from "@/components/icons";
import { ARTIFACT_TYPE_KEYS, type ArtifactTypeKey } from "./types";
import { artifactTypeName } from "./identity";
import { VISUAL, shownFormat } from "../../../../shared/saved-visual";
import { extensionPattern, nativeFormatFor, type NativeOwnerApp } from "../../../../shared/native-formats";

export type PresentedWorkType = ArtifactTypeKey | "thread_reference" | "resource";
/** `glyph` is the type's Spectra glyph (ICONS.md); `icon` stays until every page draws glyphs. */
type TypePresentation = { label: string; icon: GlyphIcon; glyph: IconName; color: string; soft: string };

/** A type's hue (spectra-app.css, --type-*): the glyph in its ink, on a tile of its tint. */
const hue = (token: string) => ({
  color: `var(--type-${token})`,
  soft: `color-mix(in oklab, var(--type-${token}) var(--type-tint-strength), var(--bg-elevated))`,
});

const visuals: Record<PresentedWorkType, Omit<TypePresentation, "label">> = {
  document: { glyph: "document", icon: FileText, ...hue("document") },
  thread_reference: { glyph: "conversations", icon: MessageSquare, ...hue("chat") },
  resource: { glyph: "pdf", icon: File, ...hue("file") },
  flashcard_deck: { glyph: "flashcards", icon: Layers, ...hue("flashcards") },
  quiz: { glyph: "quiz", icon: HelpCircle, ...hue("quiz") },
  planner_task: { glyph: "task", icon: CalendarCheck2, ...hue("task") },
  agent: { glyph: "agent", icon: Bot, ...hue("agent") },
  timetable: { glyph: "timetable", icon: CalendarDays, ...hue("timetable") },
  presentation: { glyph: "slides", icon: Presentation, ...hue("slides") },
  sheets: { glyph: "sheet", icon: Table2, ...hue("sheets") },
  code: { glyph: "code", icon: Code2, ...hue("code") },
  whiteboard: { glyph: "whiteboard", icon: Workflow, ...hue("whiteboard") },
};

export const workTypeMeta = Object.freeze({
  ...Object.fromEntries(ARTIFACT_TYPE_KEYS.map((key) => [
    key,
    { ...visuals[key], label: artifactTypeName(key) },
  ])),
  thread_reference: { ...visuals.thread_reference, label: "Thread" },
  resource: { ...visuals.resource, label: "File" },
}) as Record<PresentedWorkType, TypePresentation>;

/**
 * A file is named for what it holds, as the student would: a PDF, a Word
 * document, a spreadsheet. Its extension decides, and a file without a known
 * one stays a file. A file Spectra opens as its own work already is that work
 * wherever it lies. The rest wear the hue of the Spectra type they sit alongside,
 * so a spreadsheet looks like a spreadsheet.
 */
const FILE_KINDS: ReadonlyArray<{ pattern: RegExp; presentation: TypePresentation }> = [
  { pattern: /\.pdf$/i, presentation: { ...visuals.resource, label: "PDF" } },
  { pattern: extensionPattern(["docx"]), presentation: workTypeMeta.document },
  { pattern: extensionPattern(["xlsx"]), presentation: workTypeMeta.sheets },
  { pattern: extensionPattern(["pptx"]), presentation: workTypeMeta.presentation },
  { pattern: extensionPattern(["onenote"]), presentation: workTypeMeta.whiteboard },
  { pattern: /\.(docx?|odt|rtf|pages)$/i, presentation: { ...visuals.document, label: "Word document" } },
  { pattern: /\.(xlsx?|ods|csv|numbers)$/i, presentation: { ...visuals.sheets, label: "Spreadsheet" } },
  { pattern: /\.(pptx?|odp|key)$/i, presentation: { ...visuals.presentation, label: "Slide deck" } },
  { pattern: /\.(png|jpe?g|gif|webp|heic|svg)$/i, presentation: { glyph: "image", icon: Image, ...hue("file"), label: "Image" } },
];

/** Something interactive saved from a chat: kept as code, and met as the picture it draws. */
const VISUAL_LOOK: TypePresentation = { glyph: "analytics", icon: BarChart3, ...hue("whiteboard"), label: "Visual" };

/** The Office app a work came from stands in for its type's glyph; its name and hue stay its type's. */
const OFFICE_APPS: Record<NativeOwnerApp, { glyph: IconName; icon: GlyphIcon }> = {
  Word: { glyph: "word", icon: WordApp },
  Excel: { glyph: "excel", icon: ExcelApp },
  PowerPoint: { glyph: "powerpoint", icon: PowerPointApp },
  OneNote: { glyph: "onenote", icon: OneNoteApp },
};
/** Older Office files aren't kept in sync, but they are Office's all the same. */
const LEGACY_OFFICE: Record<string, NativeOwnerApp> = { doc: "Word", dot: "Word", xls: "Excel", xlt: "Excel", xlsb: "Excel", ppt: "PowerPoint", pot: "PowerPoint", pps: "PowerPoint", one: "OneNote", onetoc2: "OneNote" };

export function officeAppOf(format: string | null | undefined): NativeOwnerApp | null {
  if (!format) return null;
  const key = format.trim().toLowerCase().replace(/^\./, "");
  return nativeFormatFor(key)?.ownerApp ?? LEGACY_OFFICE[key] ?? null;
}

// One object per type and app: what is drawn must not change identity on every render.
const appLooks = new Map<string, TypePresentation>();
function withApp(look: TypePresentation, app: NativeOwnerApp | null): TypePresentation {
  if (!app) return look;
  const key = `${look.label}|${look.color}|${app}`;
  let made = appLooks.get(key);
  if (!made) appLooks.set(key, (made = { ...look, ...OFFICE_APPS[app] }));
  return made;
}

/**
 * A work's type as shown. A file is named by its kind when its name says it,
 * and work that came from Word, Excel, PowerPoint or OneNote (`nativeFormat`)
 * shows that app's icon.
 */
export function presentWork(key: PresentedWorkType, name?: string, nativeFormat?: string | null): TypePresentation {
  if (key === "resource") {
    const title = name?.trim() ?? "";
    // The name's own extension, or the kept format's when the name has none.
    const kind =
      FILE_KINDS.find(({ pattern }) => pattern.test(title)) ??
      (nativeFormat ? FILE_KINDS.find(({ pattern }) => pattern.test(`file.${nativeFormat}`)) : undefined);
    const extension = /\.([A-Za-z0-9-]+)$/.exec(title)?.[1];
    return withApp(kind?.presentation ?? workTypeMeta.resource, officeAppOf(nativeFormat) ?? officeAppOf(extension));
  }
  if (key === "code" && nativeFormat === VISUAL) return VISUAL_LOOK;
  const look = workTypeMeta[key];
  return look ? withApp(look, officeAppOf(nativeFormat)) : look;
}

/** A Library row's look from its type key, wherever it is listed (the rail, Ctrl+K); unknown types draw as documents. */
export function presentNode(typeKey: string | undefined, name?: string, nativeFormat?: string | null): TypePresentation {
  const key = (typeKey && typeKey in workTypeMeta ? typeKey : "document") as PresentedWorkType;
  return presentWork(key, name, nativeFormat) ?? workTypeMeta.document;
}

/*
 * What is known only by its id (a pill in the composer, a work a reply
 * touched) shows the app of the work it names once that work has been seen.
 */
const seenFormats = new Map<string, string>();

export function presentArtifact(artifact: { _id?: string; blueprintKey: string; title?: string; nativeFormat?: string | null; createdFrom?: { contextSummary?: string } }): TypePresentation {
  const format = shownFormat(artifact);
  if (artifact._id && format) seenFormats.set(artifact._id, format);
  // A type this build doesn't know yet still has a look: a document's.
  return presentWork(artifact.blueprintKey as PresentedWorkType, artifact.title, format) ?? workTypeMeta.document;
}

export function presentById(id: string, key: PresentedWorkType, name?: string): TypePresentation {
  return presentWork(key, name, seenFormats.get(id)) ?? workTypeMeta.document;
}

/** Remembers the app of works seen outside a card, for `presentById`. */
export function rememberNativeFormat(id: string, format: string | undefined) {
  if (format) seenFormats.set(id, format);
}
