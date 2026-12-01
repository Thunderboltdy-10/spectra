import { listTime, sendLabel } from "../mail/when-words";

/*
 * The few words sharing shows (docs/workspace/11): who something is from and
 * when, where an assignment stands, and the CSV a leader exports.
 */

/** Errors from the server read "CODE: words"; people see the words. */
export const errorWords = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/^Uncaught Error:\s*/, "").replace(/^[A-Z_]+:\s*/, "");

/** "Ana, Tuesday" or "Ana in Physics, 14:05". */
export function fromLine(item: { from: { name: string }; place?: { title: string } | null; at: number }, now = Date.now()) {
  return `${item.from.name}${item.place ? ` in ${item.place.title}` : ""}, ${listTime(item.at, now)}`;
}

export type MemberState = "not_started" | "started" | "handed_in" | "returned";

export const MEMBER_STATE_WORDS: Record<MemberState, string> = {
  not_started: "Not started",
  started: "Started",
  handed_in: "Handed in",
  returned: "Returned",
};

/** "Due tomorrow at 9:00", "Was due Monday at 9:00", or nothing without a due time. */
export function dueLine(dueAt: number | undefined, now = Date.now()) {
  if (dueAt === undefined) return "";
  return dueAt < now ? `Was due ${sendLabel(dueAt, now)}` : `Due ${sendLabel(dueAt, now)}`;
}

/** A score as people write it: "8/10", or "8" without a maximum. */
export const scoreWords = (score: number | undefined, maxScore: number | undefined) =>
  score === undefined ? "" : maxScore === undefined ? String(score) : `${score}/${maxScore}`;

/** A two-letter mark for a person, from their name. */
export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0]![0] ?? "") + (parts.length > 1 ? (parts.at(-1)![0] ?? "") : "")).toUpperCase();
}

/** A stable hue for a person, so the same sender keeps the same colour everywhere. */
export function personHue(id: string) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 360;
}

const csvCell = (value: string | number | undefined) => {
  const text = value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Scores and hand-in times, one row per member, for a spreadsheet. */
export function rosterCsv(
  roster: ReadonlyArray<{ person: { name: string }; state: string; handedInAt?: number; late: boolean; score?: number; maxScore?: number; feedback?: string }>,
) {
  const rows = [["Name", "Handed in", "Late", "Score", "Out of", "Feedback"]];
  for (const row of roster)
    rows.push([
      row.person.name,
      row.handedInAt ? new Date(row.handedInAt).toISOString().slice(0, 16).replace("T", " ") : "",
      row.late ? "Late" : "",
      row.score === undefined ? "" : String(row.score),
      row.maxScore === undefined ? "" : String(row.maxScore),
      row.feedback ?? "",
    ]);
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}
