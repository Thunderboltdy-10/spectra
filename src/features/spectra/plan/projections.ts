import { wordsWithoutEmbeds } from "../../../../shared/text-embeds";
import {
  validatePlanDependencies,
  type PlanContent,
  type PlanStatus,
  type PlanTask,
} from "./model";

/**
 * Plan views (§11H).
 *
 * List, Board and Timeline are three readings of the same tasks, not three
 * stores. Each projection is derived here so a task cannot appear in one view
 * and vanish from another, and so the equivalence is something code can check
 * rather than something the UI is trusted to maintain.
 */

export type PlanViewKind = "list" | "board" | "timeline";

export type PlanFilter = {
  statuses?: readonly PlanStatus[];
  sectionIds?: readonly string[];
  milestoneIds?: readonly string[];
  assigneeIds?: readonly string[];
  /** Only tasks with a due date inside this window. */
  dueBetween?: { from?: number; to?: number };
  /** Only tasks that came from an official source deadline, or only those that did not. */
  fromOfficialSource?: boolean;
  search?: string;
};

export const PLAN_STATUS_ORDER: readonly PlanStatus[] = Object.freeze([
  "backlog",
  "todo",
  "doing",
  "blocked",
  "done",
]);

export const PLAN_STATUS_LABELS: Readonly<Record<PlanStatus, string>> =
  Object.freeze({
    backlog: "Backlog",
    todo: "To do",
    doing: "In progress",
    blocked: "Blocked",
    done: "Done",
  });

function matchesFilter(task: PlanTask, filter: PlanFilter | undefined) {
  if (!filter) return true;
  if (filter.statuses?.length && !filter.statuses.includes(task.status))
    return false;
  if (
    filter.sectionIds?.length &&
    !filter.sectionIds.includes(task.sectionId ?? "")
  )
    return false;
  if (
    filter.milestoneIds?.length &&
    !filter.milestoneIds.includes(task.milestoneId ?? "")
  )
    return false;
  if (
    filter.assigneeIds?.length &&
    !task.assigneeIds.some((id) => filter.assigneeIds!.includes(id))
  )
    return false;
  if (filter.fromOfficialSource !== undefined) {
    const official = Boolean(task.officialDeadlineRef);
    if (official !== filter.fromOfficialSource) return false;
  }
  if (filter.dueBetween) {
    if (task.dueAt === undefined) return false;
    const { from, to } = filter.dueBetween;
    if (from !== undefined && task.dueAt < from) return false;
    if (to !== undefined && task.dueAt > to) return false;
  }
  if (filter.search?.trim()) {
    const needle = filter.search.trim().toLocaleLowerCase();
    const haystack = `${task.title} ${task.description}`.toLocaleLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

function byOrder(left: PlanTask, right: PlanTask) {
  return left.order - right.order || left.id.localeCompare(right.id);
}

export function filterPlanTasks(
  plan: PlanContent,
  filter?: PlanFilter,
): readonly PlanTask[] {
  return plan.tasks.filter((task) => matchesFilter(task, filter)).sort(byOrder);
}

// ------------------------------------------------------------------- list

export type PlanListRow = {
  task: PlanTask;
  /** Nesting depth, so subtasks read as subtasks without a separate store. */
  depth: number;
  sectionTitle?: string;
  milestoneTitle?: string;
  /** Dependencies that are not finished, which is why this task cannot start. */
  blockedBy: readonly string[];
};

export type PlanListSection = {
  id: string;
  title: string;
  rows: readonly PlanListRow[];
};

/**
 * List keeps sections and parent/child nesting. A task whose parent is filtered
 * out is still shown, at the depth it would have had — hiding it would make the
 * filter look like a deletion.
 */
export function planListView(
  plan: PlanContent,
  filter?: PlanFilter,
): readonly PlanListSection[] {
  const visible = filterPlanTasks(plan, filter);
  const byId = new Map(plan.tasks.map((task) => [task.id, task]));
  const unfinished = new Set(
    plan.tasks.filter((task) => task.status !== "done").map((task) => task.id),
  );
  const sectionTitles = new Map(
    plan.sections.map((section) => [section.id, section.title]),
  );
  const milestoneTitles = new Map(
    plan.milestones.map((milestone) => [milestone.id, milestone.title]),
  );

  const depthOf = (task: PlanTask) => {
    let depth = 0;
    let cursor = task.parentTaskId;
    const seen = new Set<string>([task.id]);
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      depth += 1;
      cursor = byId.get(cursor)?.parentTaskId;
    }
    return depth;
  };

  const rows: PlanListRow[] = visible.map((task) => ({
    task,
    depth: depthOf(task),
    ...(task.sectionId && sectionTitles.has(task.sectionId)
      ? { sectionTitle: sectionTitles.get(task.sectionId) }
      : {}),
    ...(task.milestoneId && milestoneTitles.has(task.milestoneId)
      ? { milestoneTitle: milestoneTitles.get(task.milestoneId) }
      : {}),
    blockedBy: task.dependencyIds.filter((id) => unfinished.has(id)),
  }));

  const ordered = [...plan.sections].sort(
    (left, right) => left.order - right.order,
  );
  const sections: PlanListSection[] = ordered.map((section) => ({
    id: section.id,
    title: section.title,
    rows: rows.filter((row) => row.task.sectionId === section.id),
  }));
  const loose = rows.filter(
    (row) => !row.task.sectionId || !sectionTitles.has(row.task.sectionId),
  );
  // Tasks nobody has filed yet come last, under a name that says what they are
  // rather than "Other".
  if (loose.length)
    sections.push({ id: "__unsectioned", title: "Not in a section", rows: loose });
  // An empty section is where the next task gets written, so it stays while
  // nothing is filtered; under a filter it would only read as "no match".
  const filtered = Boolean(filter && Object.keys(filter).length);
  return filtered ? sections.filter((section) => section.rows.length > 0) : sections;
}

// ------------------------------------------------------------------ board

export type PlanBoardColumn = {
  status: PlanStatus;
  title: string;
  tasks: readonly PlanTask[];
};

/**
 * Board is the same tasks grouped by status. Every status gets a column even
 * when empty, because an empty column is where a task gets dropped.
 */
export function planBoardView(
  plan: PlanContent,
  filter?: PlanFilter,
): readonly PlanBoardColumn[] {
  const visible = filterPlanTasks(plan, filter);
  return PLAN_STATUS_ORDER.map((status) => ({
    status,
    title: PLAN_STATUS_LABELS[status],
    tasks: visible.filter((task) => task.status === status),
  }));
}

// --------------------------------------------------------------- timeline

export type PlanTimelineBar = {
  task: PlanTask;
  /** Start of the bar. Falls back to the due date when no work is scheduled. */
  startAt: number;
  endAt: number;
  /** True when the dates were inferred rather than set, so the UI can say so. */
  inferred: boolean;
};

export type PlanTimelineMilestone = {
  id: string;
  title: string;
  at: number;
  status: "planned" | "reached" | "missed";
};

export type PlanTimelineView = {
  /** Tasks that can be placed on a time axis. */
  bars: readonly PlanTimelineBar[];
  milestones: readonly PlanTimelineMilestone[];
  /**
   * Tasks with no date at all. They are listed rather than dropped, so the
   * Timeline never silently hides work (§9.4's unscheduled lane, applied here).
   */
  unscheduled: readonly PlanTask[];
  window: { from: number; to: number } | null;
};

/**
 * Timeline needs dates, and most tasks only have a due date. Rather than
 * refusing to draw them, a task with a due date and an estimate is placed as a
 * bar ending at the deadline, and marked as inferred so the interface can
 * distinguish planned work from a guess.
 */
export function planTimelineView(
  plan: PlanContent,
  filter?: PlanFilter,
): PlanTimelineView {
  const visible = filterPlanTasks(plan, filter);
  const bars: PlanTimelineBar[] = [];
  const unscheduled: PlanTask[] = [];
  const DEFAULT_SPAN_MS = 60 * 60 * 1000;

  for (const task of visible) {
    if (task.dueAt === undefined) {
      unscheduled.push(task);
      continue;
    }
    const span = Math.max(
      DEFAULT_SPAN_MS,
      (task.estimateMinutes ?? 60) * 60 * 1000,
    );
    bars.push({
      task,
      startAt: task.dueAt - span,
      endAt: task.dueAt,
      inferred: true,
    });
  }

  const milestones = [...plan.milestones]
    .filter((milestone) => milestone.dueAt !== undefined)
    .sort((left, right) => (left.dueAt ?? 0) - (right.dueAt ?? 0))
    .map((milestone) => ({
      id: milestone.id,
      title: milestone.title,
      at: milestone.dueAt!,
      status: milestone.status,
    }));

  const points = [
    ...bars.flatMap((bar) => [bar.startAt, bar.endAt]),
    ...milestones.map((milestone) => milestone.at),
  ];
  return {
    bars,
    milestones,
    unscheduled,
    window: points.length ? paddedWindow(points) : null,
  };
}

/**
 * A window wide enough to draw on.
 *
 * One task with one deadline gives `from === to`, which printed the same date at
 * both ends of the axis — a timeline that reads as a rendering fault — and made
 * every bar fill the full width because its span was the whole window. The
 * window is padded to at least a fortnight, centred on the work, so a single
 * deadline sits somewhere sensible along a real span.
 */
function paddedWindow(points: readonly number[]): { from: number; to: number } {
  const MINIMUM_SPAN_MS = 14 * 24 * 60 * 60 * 1000;
  const from = Math.min(...points);
  const to = Math.max(...points);
  const shortfall = MINIMUM_SPAN_MS - (to - from);
  if (shortfall <= 0) return { from, to };
  const pad = Math.round(shortfall / 2);
  return { from: from - pad, to: to + pad };
}

/**
 * The three views describe the same work. This returns the task ids each view
 * shows, so their equivalence can be asserted instead of assumed.
 */
export function planViewTaskIds(plan: PlanContent, filter?: PlanFilter) {
  const list = planListView(plan, filter).flatMap((section) =>
    section.rows.map((row) => row.task.id),
  );
  const board = planBoardView(plan, filter).flatMap((column) =>
    column.tasks.map((task) => task.id),
  );
  const timeline = planTimelineView(plan, filter);
  return {
    list: new Set(list),
    board: new Set(board),
    timeline: new Set([
      ...timeline.bars.map((bar) => bar.task.id),
      ...timeline.unscheduled.map((task) => task.id),
    ]),
  };
}

// ------------------------------------------------------- deadlines vs work

export type PlanScheduleEntry =
  | {
      kind: "official_deadline";
      taskId: string;
      at: number;
      /** The school source this deadline came from. It is never moved here. */
      sourceRef: string;
    }
  | {
      kind: "work_block";
      taskId: string;
      calendarBlockId: string;
    }
  | { kind: "personal_due"; taskId: string; at: number };

/**
 * What this plan contributes to Calendar, with the distinction the plan insists
 * on: an official deadline is a fact from the school and is never rescheduled by
 * planning; a work block is the person's own intention and can move freely
 * (§9.2, §11H).
 */
export function planScheduleEntries(
  plan: PlanContent,
): readonly PlanScheduleEntry[] {
  const entries: PlanScheduleEntry[] = [];
  for (const task of plan.tasks) {
    if (task.officialDeadlineRef && task.dueAt !== undefined)
      entries.push({
        kind: "official_deadline",
        taskId: task.id,
        at: task.dueAt,
        sourceRef: task.officialDeadlineRef,
      });
    else if (task.dueAt !== undefined)
      entries.push({ kind: "personal_due", taskId: task.id, at: task.dueAt });
    for (const calendarBlockId of task.calendarBlockIds)
      entries.push({ kind: "work_block", taskId: task.id, calendarBlockId });
  }
  return entries;
}

export type PlanRescheduleResult =
  | { ok: true; plan: PlanContent }
  | { ok: false; reason: string };

/**
 * Moves a task's own deadline. A deadline that came from the school is refused
 * with an explanation, because rescheduling it here would misrepresent what the
 * school actually set — the person schedules work blocks around it instead.
 */
export function reschedulePlanTask(
  plan: PlanContent,
  input: { taskId: string; dueAt?: number },
): PlanRescheduleResult {
  const task = plan.tasks.find((candidate) => candidate.id === input.taskId);
  if (!task) return { ok: false, reason: "That task is no longer in this plan." };
  if (task.officialDeadlineRef)
    return {
      ok: false,
      reason:
        "This deadline comes from your school. Schedule work before it instead of moving it.",
    };
  return {
    ok: true,
    plan: {
      ...plan,
      tasks: plan.tasks.map((candidate) =>
        candidate.id === input.taskId
          ? { ...candidate, ...(input.dueAt === undefined ? { dueAt: undefined } : { dueAt: input.dueAt }) }
          : candidate,
      ),
    },
  };
}

// ------------------------------------------------------------ bulk safety

export type PlanBulkAction =
  | { kind: "set_status"; status: PlanStatus }
  | { kind: "assign"; assigneeId: string }
  | { kind: "move_to_section"; sectionId?: string }
  | { kind: "delete" };

export type PlanBulkPlan = {
  taskIds: readonly string[];
  /**
   * Whether the person has to confirm. Reversible edits do not ask; deletions
   * and anything touching an official source deadline do.
   */
  requiresConfirmation: boolean;
  /** What the confirmation says, naming the actual consequence. */
  confirmation?: { title: string; body: string; confirmLabel: string };
  /** Tasks that will not change, and why, stated before the action runs. */
  refusals: readonly { taskId: string; reason: string }[];
};

/**
 * Works out what a bulk action would really do before it does it. Destructive
 * and irreversible operations get a confirmation that names the count and the
 * consequence; a status change on twelve tasks does not need a dialog.
 */
export function planBulkAction(
  plan: PlanContent,
  taskIds: readonly string[],
  action: PlanBulkAction,
): PlanBulkPlan {
  const known = new Set(plan.tasks.map((task) => task.id));
  const byId = new Map(plan.tasks.map((task) => [task.id, task]));
  const selected = [...new Set(taskIds)].filter((id) => known.has(id));
  const refusals: { taskId: string; reason: string }[] = [];

  if (action.kind === "delete") {
    const descendants = new Set(selected);
    let grew = true;
    while (grew) {
      grew = false;
      for (const task of plan.tasks)
        if (
          task.parentTaskId &&
          descendants.has(task.parentTaskId) &&
          !descendants.has(task.id)
        ) {
          descendants.add(task.id);
          grew = true;
        }
    }
    const extra = descendants.size - selected.length;
    const dependents = plan.tasks.filter(
      (task) =>
        !descendants.has(task.id) &&
        task.dependencyIds.some((id) => descendants.has(id)),
    );
    return {
      taskIds: [...descendants],
      requiresConfirmation: true,
      confirmation: {
        title:
          descendants.size === 1
            ? "Delete this task?"
            : `Delete ${descendants.size} tasks?`,
        body: [
          extra > 0
            ? `${extra} subtask${extra === 1 ? "" : "s"} will be deleted too.`
            : "",
          dependents.length
            ? `${dependents.length} task${dependents.length === 1 ? "" : "s"} depend${dependents.length === 1 ? "s" : ""} on this and will lose that link.`
            : "",
          "Deleting cannot be undone from here; use History to restore the plan.",
        ]
          .filter(Boolean)
          .join(" "),
        confirmLabel: descendants.size === 1 ? "Delete task" : "Delete tasks",
      },
      refusals,
    };
  }

  if (action.kind === "set_status") {
    for (const id of selected) {
      const task = byId.get(id);
      if (!task) continue;
      const unfinished = task.dependencyIds.filter(
        (dependency) => byId.get(dependency)?.status !== "done",
      );
      if (action.status === "done" && unfinished.length)
        refusals.push({
          taskId: id,
          reason: `Finish ${unfinished.length} task${unfinished.length === 1 ? "" : "s"} it depends on first.`,
        });
    }
  }

  const refused = new Set(refusals.map((entry) => entry.taskId));
  return {
    taskIds: selected.filter((id) => !refused.has(id)),
    requiresConfirmation: false,
    refusals,
  };
}

/** Applies a bulk action that has already been planned and confirmed. */
export function applyPlanBulkAction(
  plan: PlanContent,
  bulk: PlanBulkPlan,
  action: PlanBulkAction,
): PlanContent {
  const targets = new Set(bulk.taskIds);
  if (action.kind === "delete") {
    const next: PlanContent = {
      ...plan,
      tasks: plan.tasks
        .filter((task) => !targets.has(task.id))
        .map((task) => ({
          ...task,
          dependencyIds: task.dependencyIds.filter((id) => !targets.has(id)),
        })),
    };
    validatePlanDependencies(next);
    return next;
  }
  return {
    ...plan,
    tasks: plan.tasks.map((task) => {
      if (!targets.has(task.id)) return task;
      switch (action.kind) {
        case "set_status":
          return { ...task, status: action.status };
        case "assign":
          return task.assigneeIds.includes(action.assigneeId)
            ? task
            : { ...task, assigneeIds: [...task.assigneeIds, action.assigneeId] };
        case "move_to_section":
          return action.sectionId
            ? { ...task, sectionId: action.sectionId }
            : { ...task, sectionId: undefined };
      }
    }),
  };
}

// ---------------------------------------------------------- import/export

export type PlanExportFormat = "csv" | "ics" | "json";

function csvCell(value: unknown) {
  const text = value === undefined || value === null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function planToCsv(plan: PlanContent) {
  const header = [
    "id",
    "title",
    "status",
    "section",
    "milestone",
    "dueAt",
    "estimateMinutes",
    "assignees",
    "dependencies",
    "officialDeadline",
  ];
  const sections = new Map(plan.sections.map((s) => [s.id, s.title]));
  const milestones = new Map(plan.milestones.map((m) => [m.id, m.title]));
  const rows = [...plan.tasks].sort(byOrder).map((task) =>
    [
      task.id,
      task.title,
      task.status,
      task.sectionId ? (sections.get(task.sectionId) ?? "") : "",
      task.milestoneId ? (milestones.get(task.milestoneId) ?? "") : "",
      task.dueAt ? new Date(task.dueAt).toISOString() : "",
      task.estimateMinutes ?? "",
      task.assigneeIds.join(" "),
      task.dependencyIds.join(" "),
      task.officialDeadlineRef ?? "",
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.join(","), ...rows].join("\r\n");
}

function icsDate(timestamp: number) {
  return `${new Date(timestamp).toISOString().replaceAll(/[-:]/g, "").slice(0, 15)}Z`;
}

function icsText(value: string) {
  return value.replaceAll(/([,;\\])/g, "\\$1").replaceAll(/\r?\n/g, "\\n");
}

function icsDay(timestamp: number, timeZone?: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(timestamp));
  return parts.replaceAll("-", "");
}

function icsMinutes(minutes: number) {
  return minutes % 60 ? `PT${minutes}M` : `PT${minutes / 60}H`;
}

/** Calendar alarms for minutes-before reminders; a day-only task's alarms are fixed instants. */
function icsAlarms(dueAt: number, reminders: ReadonlyArray<{ minutesBefore: number; enabled?: boolean }>, allDay: boolean, summary: string) {
  return reminders
    .filter((reminder) => reminder.enabled !== false && reminder.minutesBefore >= 0)
    .flatMap((reminder) => [
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${icsText(summary)}`,
      allDay
        ? `TRIGGER;VALUE=DATE-TIME:${icsDate(dueAt - reminder.minutesBefore * 60_000)}`
        : `TRIGGER:-${icsMinutes(reminder.minutesBefore)}`,
      "END:VALARM",
    ]);
}

function icsEstimate(minutes: number | null | undefined) {
  if (!minutes || minutes <= 0) return "";
  return minutes < 60 ? `About ${minutes} min of work.` : `About ${Math.round((minutes / 60) * 10) / 10} h of work.`;
}

/**
 * Exports the plan as calendar to-dos. Official deadlines are marked in the
 * description rather than rewritten, so a round trip cannot turn a school
 * deadline into a personal one.
 */
export function planToIcs(plan: PlanContent, name: string) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Spectra//Plan//EN",
    `X-WR-CALNAME:${icsText(plan.title || name)}`,
  ];
  for (const task of [...plan.tasks].sort(byOrder)) {
    lines.push(
      "BEGIN:VTODO",
      `UID:${task.id}@spectra`,
      `DTSTAMP:${icsDate(Date.now())}`,
      `SUMMARY:${icsText(task.title)}`,
      `STATUS:${task.status === "done" ? "COMPLETED" : task.status === "doing" ? "IN-PROCESS" : "NEEDS-ACTION"}`,
    );
    if (task.dueAt !== undefined) lines.push(`DUE:${icsDate(task.dueAt)}`);
    const description = [
      wordsWithoutEmbeds(task.description).trim(),
      icsEstimate(task.estimateMinutes),
      task.officialDeadlineRef
        ? `Official deadline from ${task.officialDeadlineRef}. Spectra does not move it.`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    if (description) lines.push(`DESCRIPTION:${icsText(description)}`);
    if (task.dueAt !== undefined) lines.push(...icsAlarms(task.dueAt, task.reminders, false, task.title));
    lines.push("END:VTODO");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

export type IcsTask = {
  taskTitle?: string;
  description?: string;
  dueAt?: number | null;
  allDay?: boolean;
  status?: string;
  priority?: "low" | "medium" | "high";
  estimateMinutes?: number | null;
  reminders?: ReadonlyArray<{ minutesBefore: number; enabled?: boolean }>;
  recurrence?: { frequency: string; interval: number; weekdays: number[]; exceptions: number[]; untilAt?: number };
  timezone?: string;
};

const ICS_WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const ICS_PRIORITY = { high: 1, medium: 5, low: 9 } as const;

/**
 * One task as a calendar to-do: its day (a date when it has no time), how it
 * repeats, its reminders and priority. `uid` is the work's id, so two tasks
 * never land on one calendar entry.
 */
export function taskToIcs(task: IcsTask, options: { uid: string; name: string }) {
  const summary = task.taskTitle?.trim() || options.name;
  const allDay = task.allDay !== false;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Spectra//Task//EN",
    `X-WR-CALNAME:${icsText(summary)}`,
    "BEGIN:VTODO",
    `UID:${options.uid}@spectra`,
    `DTSTAMP:${icsDate(Date.now())}`,
    `SUMMARY:${icsText(summary)}`,
    `STATUS:${task.status === "done" ? "COMPLETED" : task.status === "doing" ? "IN-PROCESS" : "NEEDS-ACTION"}`,
  ];
  if (task.priority) lines.push(`PRIORITY:${ICS_PRIORITY[task.priority]}`);
  const due = typeof task.dueAt === "number" ? task.dueAt : null;
  if (due !== null) {
    if (allDay) {
      const day = icsDay(due, task.timezone);
      lines.push(`DTSTART;VALUE=DATE:${day}`, `DUE;VALUE=DATE:${day}`);
    } else {
      lines.push(`DTSTART:${icsDate(due)}`, `DUE:${icsDate(due)}`);
    }
    const repeat = task.recurrence;
    if (repeat && repeat.frequency !== "none") {
      const rule = [`FREQ=${repeat.frequency.toUpperCase()}`];
      if (repeat.interval > 1) rule.push(`INTERVAL=${repeat.interval}`);
      if (repeat.frequency === "weekly" && repeat.weekdays.length) {
        rule.push(`BYDAY=${repeat.weekdays.map((day) => ICS_WEEKDAYS[day]).filter(Boolean).join(",")}`);
      }
      if (repeat.untilAt) rule.push(`UNTIL=${icsDate(repeat.untilAt)}`);
      lines.push(`RRULE:${rule.join(";")}`);
      for (const skipped of repeat.exceptions) {
        lines.push(allDay ? `EXDATE;VALUE=DATE:${icsDay(skipped, task.timezone)}` : `EXDATE:${icsDate(skipped)}`);
      }
    }
  }
  const description = [wordsWithoutEmbeds(task.description ?? "").trim(), icsEstimate(task.estimateMinutes)].filter(Boolean).join("\n");
  if (description) lines.push(`DESCRIPTION:${icsText(description)}`);
  if (due !== null) lines.push(...icsAlarms(due, task.reminders ?? [], allDay, summary));
  lines.push("END:VTODO", "END:VCALENDAR");
  return lines.join("\r\n");
}

export type PlanImportResult = {
  plan: PlanContent;
  imported: number;
  /** Rows left out for having no title. */
  skipped: number;
  /** What could not be read, kept as warnings rather than dropped silently. */
  warnings: readonly string[];
};

/**
 * Reads tasks out of a delimited export. Imported tasks are always personal:
 * nothing in a CSV can claim to be an official school deadline, because that
 * claim has to come from the school adapter (§9.5).
 */
export function planFromDelimited(
  plan: PlanContent,
  source: string,
  delimiter: "," | "\t" = ",",
): PlanImportResult {
  // Whole records: a quoted cell may hold the delimiter, quotes and line breaks.
  const rows = delimitedRecords(source, delimiter).filter((row) => row.some((cell) => cell.trim()));
  if (!rows.length) return { plan, imported: 0, skipped: 0, warnings: ["The file was empty."] };

  const header = rows[0]!.map((cell) => cell.trim().toLocaleLowerCase());
  const column = (...names: string[]) => header.findIndex((cell) => names.includes(cell));
  const titleIndex = column("title", "task", "name", "summary");
  if (titleIndex === -1)
    return {
      plan,
      imported: 0,
      skipped: 0,
      warnings: ["No title column found. Name one column Title and try again."],
    };
  const idIndex = column("id");
  const statusIndex = column("status");
  const dueIndex = column("dueat", "due", "due date", "deadline");
  const estimateIndex = column("estimateminutes", "estimate", "minutes");
  const sectionIndex = column("section");
  const milestoneIndex = column("milestone");
  const assigneeIndex = column("assignees", "assignee");
  const dependencyIndex = column("dependencies", "depends on");
  const cellOf = (cells: string[], index: number) => (index === -1 ? "" : (cells[index] ?? "").trim());

  const warnings: string[] = [];
  const tasks: PlanTask[] = [...plan.tasks];
  const sections = [...plan.sections];
  const milestones = [...plan.milestones];
  const taken = new Set(tasks.map((task) => task.id));
  let order = tasks.reduce((max, task) => Math.max(max, task.order), -1) + 1;
  let imported = 0;
  let skipped = 0;
  // A file's own ids, to the tasks they became: dependencies point through it.
  const fromFile = new Map<string, string>();
  const waitingOn: Array<{ task: PlanTask; ids: string[] }> = [];

  /** The section or milestone with this name, made when the plan has none yet. */
  const named = <T extends { id: string; title: string; order: number }>(list: T[], title: string, make: (id: string, order: number) => T) => {
    const found = list.find((entry) => entry.title.trim().toLocaleLowerCase() === title.toLocaleLowerCase());
    if (found) return found.id;
    const id = `imported-${list.length + 1}-${Math.random().toString(36).slice(2, 8)}`;
    list.push(make(id, list.reduce((max, entry) => Math.max(max, entry.order), -1) + 1));
    return id;
  };

  for (const [index, cells] of rows.slice(1).entries()) {
    const title = cellOf(cells, titleIndex);
    if (!title) {
      skipped += 1;
      warnings.push(`Row ${index + 2} has no title and was skipped.`);
      continue;
    }
    const rawStatus = cellOf(cells, statusIndex).toLocaleLowerCase();
    const status: PlanStatus = (PLAN_STATUS_ORDER as readonly string[]).includes(rawStatus)
      ? (rawStatus as PlanStatus)
      : rawStatus === "in progress"
        ? "doing"
        : "todo";
    const rawDue = cellOf(cells, dueIndex);
    const dueAt = rawDue ? Date.parse(rawDue) : Number.NaN;
    if (rawDue && !Number.isFinite(dueAt)) warnings.push(`Row ${index + 2} was added without its date, which Spectra could not read.`);
    const rawEstimate = Number(cellOf(cells, estimateIndex));
    const sectionTitle = cellOf(cells, sectionIndex);
    const milestoneTitle = cellOf(cells, milestoneIndex);
    const assignees = cellOf(cells, assigneeIndex).split(/[\s,;]+/).filter(Boolean);

    let id = `imported-${order + 1}-${title.slice(0, 24).replaceAll(/[^a-z0-9]+/gi, "-").toLocaleLowerCase()}`;
    while (taken.has(id)) id = `${id}-${Math.random().toString(36).slice(2, 6)}`;
    taken.add(id);
    const fileId = cellOf(cells, idIndex);
    if (fileId) fromFile.set(fileId, id);

    const task: PlanTask = {
      id,
      title: title.slice(0, 500),
      description: "",
      dependencyIds: [],
      status,
      assigneeIds: assignees.slice(0, 50),
      referenceIds: [],
      sourceRefs: [],
      calendarBlockIds: [],
      reminders: [],
      checklist: [],
      order,
      ...(sectionTitle
        ? { sectionId: named(sections, sectionTitle.slice(0, 200), (sectionId, at) => ({ id: sectionId, title: sectionTitle.slice(0, 200), order: at })) }
        : {}),
      ...(milestoneTitle
        ? {
            milestoneId: named(milestones, milestoneTitle.slice(0, 200), (milestoneId, at) => ({
              id: milestoneId,
              title: milestoneTitle.slice(0, 200),
              status: "planned" as const,
              order: at,
            })),
          }
        : {}),
      ...(Number.isFinite(dueAt) ? { dueAt } : {}),
      ...(Number.isFinite(rawEstimate) && rawEstimate > 0 ? { estimateMinutes: Math.round(rawEstimate) } : {}),
    };
    tasks.push(task);
    const dependsOn = cellOf(cells, dependencyIndex).split(/[\s,;]+/).filter(Boolean);
    if (dependsOn.length) waitingOn.push({ task, ids: dependsOn });
    order += 1;
    imported += 1;
  }

  // Dependencies on tasks in the same file, now that every row has its task.
  let unlinked = 0;
  for (const { task, ids } of waitingOn) {
    for (const fileId of ids) {
      const target = fromFile.get(fileId) ?? (plan.tasks.some((existing) => existing.id === fileId) ? fileId : undefined);
      if (target && target !== task.id) task.dependencyIds.push(target);
      else unlinked += 1;
    }
  }
  if (unlinked) warnings.push(`${unlinked} ${unlinked === 1 ? "dependency points" : "dependencies point"} at a task that isn't in the file, and ${unlinked === 1 ? "was" : "were"} left out.`);

  const next = { ...plan, sections, milestones, tasks };
  // A loop in the file's dependencies can't be kept: those links are dropped, the tasks stay.
  try {
    validatePlanDependencies(next);
  } catch {
    for (const { task } of waitingOn) task.dependencyIds = [];
    warnings.push("The file's dependencies go round in a circle, so they were left out.");
  }
  return { plan: next, imported, skipped, warnings };
}

/** Rows of a CSV or TSV file as RFC 4180 reads them: quotes open only at a cell's start. */
function delimitedRecords(source: string, delimiter: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let atStart = true;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]!;
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else cell += character;
      continue;
    }
    if (character === '"' && atStart) {
      quoted = true;
      atStart = false;
    } else if (character === delimiter) {
      row.push(cell);
      cell = "";
      atStart = true;
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      atStart = true;
    } else {
      cell += character;
      atStart = false;
    }
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
