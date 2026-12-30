import { ARTIFACT_TYPE_KEYS, type ArtifactTypeKey } from "./types";

/*
 * What a type is called and says it is. Kept apart from the registry, which
 * holds every type's schema: most pages only need the names.
 */

/** Name, description, category and icon of each type. */
export const ARTIFACT_IDENTITY = {
  document: [
    "Document",
    "Structured writing, notes, and authored resources.",
    "writing",
    "FileText",
  ],
  flashcard_deck: [
    "Flashcard deck",
    "Active-recall cards and spaced practice.",
    "practice",
    "GalleryVerticalEnd",
  ],
  quiz: [
    "Quiz",
    "Practice and formative question experiences.",
    "practice",
    "ListChecks",
  ],
  planner_task: [
    "Task",
    "One thing to do, with a due date and a checklist when it needs one.",
    "planning",
    "ListTodo",
  ],
  agent: [
    "Agent",
    "Reusable instructions, skills, tools, and permissioned knowledge.",
    "intelligence",
    "Sparkles",
  ],
  timetable: [
    "Timetable",
    "Layered school, class, task, and personal time.",
    "planning",
    "CalendarDays",
  ],
  presentation: [
    "Presentation",
    "Spectra-native visual storytelling and presenting.",
    "creative",
    "Presentation",
  ],
  sheets: [
    "Sheets",
    "Workbooks, formulas, structured analysis, and charts.",
    "data",
    "Table2",
  ],
  code: [
    "Code project",
    "Source code and approachable interactive visualisations.",
    "technical",
    "Code2",
  ],
  whiteboard: [
    "Whiteboard",
    "A collaborative spatial canvas for thinking together.",
    "creative",
    "Workflow",
  ],
} as const;

export function isArtifactTypeKey(value: string): value is ArtifactTypeKey {
  return (ARTIFACT_TYPE_KEYS as readonly string[]).includes(value);
}

/** A type's name as people read it. */
export function artifactTypeName(typeKey: ArtifactTypeKey): string {
  return ARTIFACT_IDENTITY[typeKey][0];
}

/** The version of a type's saved content this build writes. */
export function artifactSchemaVersion(typeKey: ArtifactTypeKey): number {
  if (typeKey === "document") return 2;
  if (typeKey === "sheets") return 4;
  return typeKey === "flashcard_deck" || typeKey === "quiz" || typeKey === "planner_task" ? 3 : 1;
}

/**
 * A work's summary when someone wrote it. Every new work starts with its
 * type's own description, which says what the type is rather than what this
 * work is about, so that is not shown as the work's summary.
 */
export function authoredSummary(typeKey: string | undefined, summary: string | undefined) {
  const said = summary?.trim();
  if (!said) return undefined;
  return typeKey && isArtifactTypeKey(typeKey) && ARTIFACT_IDENTITY[typeKey][1] === said ? undefined : said;
}
