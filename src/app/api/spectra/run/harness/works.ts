import type { WorkUnitRead } from "../../../../../../convex/workUnits";

/*
 * Works as the AI reads them (docs/product/WORK.md): enough to say what each
 * is for, what comes next and what is in it, by name and id.
 */

const given = (fields: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== "" && !(Array.isArray(value) && !value.length)));

const itemsOf = (unit: WorkUnitRead) =>
  unit.links.map((link) => ({
    artifactId: link.artifactId,
    title: link.title,
    type: link.type,
    role: link.role,
    // What Spectra left in it for the person while they were away, so its chat knows of it.
    ...(link.suggested ? { suggestionsWaiting: link.suggested.waiting, ...(link.suggested.why ? { suggestionsAbout: link.suggested.why } : {}) } : {}),
  }));

/** One line of the list. */
export const workLine = (unit: WorkUnitRead) =>
  given({ workId: unit.workUnitId, title: unit.title, goal: unit.goal, dueDay: unit.dueDay, dueTime: unit.dueTime, next: unit.next?.text, artifacts: unit.links.map((link) => link.title) });

/** The whole record: names and ids, never what is inside the artifacts. */
export const workRecord = (unit: WorkUnitRead) =>
  given({
    workId: unit.workUnitId,
    title: unit.title,
    goal: unit.goal,
    status: unit.status,
    dueDay: unit.dueDay,
    dueTime: unit.dueTime,
    message: unit.cardMessage,
    next: unit.next,
    options: unit.options,
    criteria: unit.criteria,
    decisions: unit.decisions,
    openQuestions: unit.openQuestions,
    artifacts: itemsOf(unit),
  });

export const WORK_NOTES: Record<string, string> = {
  start: "Started a work",
  update: "Updated a work",
  finish: "Marked a work completed",
  reopen: "Reopened a work",
  delete: "Removed a work",
};
