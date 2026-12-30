import { BookOpen, CalendarCheck2, Code2, HelpCircle, Table2, FileText, Presentation, Workflow, type GlyphIcon } from "@/components/icons/glyph-icons";
import type { ArtifactTypeKey } from "../artifacts/types";

// The kinds made most come first. Agents are made in Agents, not here.
export const blueprintChoices: Array<{ key: ArtifactTypeKey; label: string; icon: GlyphIcon; description: string }> = [
  { key: "document", label: "Document", icon: FileText, description: "Notes, essay plans, and structured writing." },
  { key: "presentation", label: "Presentation", icon: Presentation, description: "Slides for a talk or explanation." },
  { key: "whiteboard", label: "Whiteboard", icon: Workflow, description: "A spatial board for notes and diagrams." },
  { key: "sheets", label: "Sheets", icon: Table2, description: "A workbook with cells, formulas, and charts." },
  { key: "flashcard_deck", label: "Flashcard deck", icon: BookOpen, description: "A real deck with editable cards." },
  { key: "quiz", label: "Quiz", icon: HelpCircle, description: "Questions, answers, and review notes." },
  { key: "code", label: "Code project", icon: Code2, description: "A game, a website or a script, made by talking about it." },
  { key: "planner_task", label: "Task", icon: CalendarCheck2, description: "One thing to do, and when." },
];

/** What a new artifact of this type starts with. Every type's model is behind it, so it is read when one is made. */
export async function newArtifactPayload(blueprintKey: ArtifactTypeKey) {
  const { createDefaultArtifactPayload } = await import("./artifact-blueprint-sheet");
  return createDefaultArtifactPayload(blueprintKey);
}
