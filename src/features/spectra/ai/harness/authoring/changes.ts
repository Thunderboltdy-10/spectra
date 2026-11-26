import { normalizeCodeContent } from "../../../code/model";
import { documentToMarkdown } from "./document";
import { listOutline, plannerTaskOutline } from "./items";
import { agentOutline } from "./agent";
import { presentationOutline } from "./presentation";
import { list, record } from "./shared";
import { whiteboardOutline } from "./whiteboard";
import type { AuthoredType } from "./index";

/*
 * How much an edit changed, for the trace: lines that came and lines that went,
 * counted in the form the model writes each type in (a document's blocks, a
 * deck's outline, a workbook's cells, a board's nodes).
 */

export type ChangeCount = { added: number; removed: number };

const WHOLE = 2_000_000;

function authoredLines(type: AuthoredType, content: unknown): string[] {
  switch (type) {
    case "document":
      return documentToMarkdown(content).split("\n");
    case "presentation":
      return presentationOutline(content, { max: WHOLE }).split("\n");
    case "whiteboard":
      return whiteboardOutline(content, WHOLE).split("\n");
    case "flashcard_deck":
    case "quiz":
    case "timetable":
      return listOutline(type, content, { max: WHOLE }).split("\n").map((line) => line.replace(/^\s*\d+[.)]\s*/, ""));
    case "planner_task":
      return plannerTaskOutline(content).split("\n");
    case "agent":
      return agentOutline(content).split("\n");
    case "code":
      return normalizeCodeContent(content).files.flatMap((file) => file.source.split("\n"));
    case "sheets":
      return list(record(content).sheets).flatMap((value) => {
        const sheet = record(value);
        return Object.entries(record(sheet.cells)).map(([address, cell]) => `${String(sheet.name)}!${address} ${String(record(cell).formula ?? record(cell).value ?? "")}`);
      });
  }
}

/** Lines that are only in one of the two, whatever their order. */
export function countLineChanges(before: readonly string[], after: readonly string[]): ChangeCount {
  const held = new Map<string, number>();
  let removed = 0;
  for (const line of before) {
    const key = line.trim();
    if (!key) continue;
    held.set(key, (held.get(key) ?? 0) + 1);
    removed += 1;
  }
  let added = 0;
  for (const line of after) {
    const key = line.trim();
    if (!key) continue;
    const left = held.get(key) ?? 0;
    if (left) {
      held.set(key, left - 1);
      removed -= 1;
    } else added += 1;
  }
  return { added, removed };
}

/** Never a reason for an edit to fail: without a count the step just shows its name. */
export function changeCount(type: AuthoredType, before: unknown, after: unknown): ChangeCount | undefined {
  try {
    const count = countLineChanges(before === null ? [] : authoredLines(type, before), authoredLines(type, after));
    return count.added || count.removed ? count : undefined;
  } catch {
    return undefined;
  }
}
