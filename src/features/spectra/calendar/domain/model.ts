import type { CapabilityState } from "../../core/capability-truth";

export const CALENDAR_ITEM_KINDS = [
  "official_event",
  "official_deadline",
  "task",
  "scheduled_work_block",
  "personal_event",
  "milestone",
  "reminder",
] as const;

export type CalendarItemKind = (typeof CALENDAR_ITEM_KINDS)[number];
export type CalendarTimePrecision =
  | "exact"
  | "verified_period"
  | "date_only"
  | "unknown";

export type CalendarItem = {
  id: string;
  kind: CalendarItemKind;
  title: string;
  notes?: string;
  startAt?: number;
  endAt?: number;
  allDay: boolean;
  timezone: string;
  timePrecision: CalendarTimePrecision;
  status: "active" | "completed" | "cancelled" | "removed";
  sourceLocked: boolean;
  source?: {
    provider: string;
    recordId?: string;
    url?: string;
    freshAt?: number;
    state: CapabilityState;
  };
  location?: string;
  teacher?: string;
  classId?: string;
  /** One of a repeating lesson's events. */
  seriesId?: string;
  planArtifactId?: string;
  planTaskId?: string;
  taskItemId?: string;
  officialDeadlineItemId?: string;
  linkedWorkIds: string[];
  /** Copied here from another app, through ChatGPT or Claude. */
  copiedFrom?: { app: string; at: number };
  revision: number;
  /** A lesson's place in the cycle: its cycle day and period. */
  cycleDay?: number;
  periodKey?: string;
  periodLabel?: string;
  /** From an outside calendar (Google, Outlook, a link): read here, kept there. */
  outside?: OutsideMark;
};

export type OutsideMark = {
  layerId: string;
  layerName: string;
  /** The calendar's colour, as a CSS colour. */
  ink: string;
  provider?: "google" | "microsoft";
  accountName?: string;
  webUrl?: string;
  description?: string;
  /** The same event in other shown calendars, stacked under this one. */
  also: Array<{ layerName: string; ink: string }>;
  /** Which event it is there, when Spectra may change it: a calendar of their own, with nobody else invited. */
  event?: { providerId: string; date: number; repeats: boolean };
  /** Other people are invited: it is changed in its own calendar, which tells them. */
  guests?: boolean;
  /** What notes and artifacts attach to (`outsideItemLinks`). */
  linkKey: string;
};

export type CalendarLayerKey =
  | "classes"
  | "deadlines"
  | "tasks"
  | "work"
  | "personal"
  | "shared"
  | "outside";

export const CALENDAR_LAYERS: ReadonlyArray<{
  key: CalendarLayerKey;
  label: string;
  itemKinds: CalendarItemKind[];
  color: string;
}> = [
  {
    key: "classes",
    label: "Lessons",
    itemKinds: ["official_event"],
    color: "var(--accent-mint)",
  },
  {
    key: "deadlines",
    label: "Deadlines",
    itemKinds: ["official_deadline"],
    color: "var(--accent-coral)",
  },
  {
    key: "tasks",
    label: "Tasks",
    itemKinds: ["task", "milestone", "reminder"],
    color: "var(--accent-gold)",
  },
  {
    key: "work",
    label: "Planned work",
    itemKinds: ["scheduled_work_block"],
    color: "var(--accent-violet)",
  },
  {
    key: "personal",
    label: "Events",
    itemKinds: ["personal_event"],
    color: "var(--text-tertiary)",
  },
  { key: "shared", label: "Shared", itemKinds: [], color: "var(--accent-cyan)" },
  { key: "outside", label: "Other calendars", itemKinds: [], color: "var(--hue-blue)" },
] as const;

export type CalendarOverview = {
  timezone: string;
  range: { from: number; to: number };
  items: CalendarItem[];
  unscheduledTasks: CalendarItem[];
  partialTimeItems: CalendarItem[];
  sourceState: CapabilityState;
  lastUpdatedAt?: number;
  migration: {
    complete: boolean;
    pageComplete?: boolean;
    partial?: boolean;
    migratedArtifacts: number;
    migratedEvents: number;
    skippedEvents: number;
  };
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function calendarItemFromWire(value: unknown): CalendarItem {
  const row = asRecord(value);
  const source = asRecord(row.source);
  const kind = CALENDAR_ITEM_KINDS.includes(row.kind as CalendarItemKind)
    ? (row.kind as CalendarItemKind)
    : "personal_event";
  return {
    id: String(row.id ?? row._id ?? ""),
    ...(typeof row.seriesId === "string" && row.seriesId ? { seriesId: row.seriesId } : {}),
    kind,
    title: String(row.title ?? "Untitled item"),
    notes: typeof row.notes === "string" ? row.notes : undefined,
    startAt: Number.isFinite(row.startAt) ? Number(row.startAt) : undefined,
    endAt: Number.isFinite(row.endAt) ? Number(row.endAt) : undefined,
    allDay:
      row.allDay === true ||
      row.timePrecision === "date_only" ||
      (row.timePrecision === "unknown" && Number.isFinite(row.startAt)),
    timezone: typeof row.timezone === "string" ? row.timezone : "UTC",
    timePrecision:
      row.timePrecision === "verified_period" ||
      row.timePrecision === "date_only" ||
      row.timePrecision === "unknown"
        ? row.timePrecision
        : "exact",
    status:
      row.status === "completed" ||
      row.status === "cancelled" ||
      row.status === "removed"
        ? row.status
        : "active",
    sourceLocked: row.sourceLocked === true,
    source:
      typeof source.provider === "string"
        ? {
            provider: source.provider,
            recordId:
              typeof source.recordId === "string" ? source.recordId : undefined,
            url: typeof source.url === "string" ? source.url : undefined,
            freshAt: Number.isFinite(source.freshAt)
              ? Number(source.freshAt)
              : undefined,
            state:
              source.state && typeof source.state === "object"
                ? (source.state as CapabilityState)
                : { kind: "available" },
          }
        : undefined,
    location: typeof row.location === "string" ? row.location : undefined,
    teacher: typeof row.teacher === "string" ? row.teacher : undefined,
    classId: typeof row.classId === "string" ? row.classId : undefined,
    planArtifactId:
      typeof row.planArtifactId === "string" ? row.planArtifactId : undefined,
    planTaskId: typeof row.planTaskId === "string" ? row.planTaskId : undefined,
    taskItemId: typeof row.taskItemId === "string" ? row.taskItemId : undefined,
    officialDeadlineItemId:
      typeof row.officialDeadlineItemId === "string"
        ? row.officialDeadlineItemId
        : undefined,
    linkedWorkIds: Array.isArray(row.linkedWorkIds)
      ? row.linkedWorkIds.filter(
          (candidate): candidate is string => typeof candidate === "string",
        )
      : [],
    ...(row.copiedFrom && typeof row.copiedFrom === "object" ? { copiedFrom: row.copiedFrom as CalendarItem["copiedFrom"] } : {}),
    revision: Number.isFinite(row.revision) ? Number(row.revision) : 0,
    ...(Number.isInteger(row.cycleDay) ? { cycleDay: Number(row.cycleDay) } : {}),
    ...(typeof row.periodKey === "string" ? { periodKey: row.periodKey } : {}),
    ...(typeof row.periodLabel === "string" ? { periodLabel: row.periodLabel } : {}),
  };
}

export function assertTemporalSeparation(items: CalendarItem[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const item of items) {
    if (item.kind === "official_deadline" && !item.sourceLocked)
      throw new Error("CALENDAR_OFFICIAL_DEADLINE_UNLOCKED");
    if (item.kind === "scheduled_work_block") {
      if (!item.taskItemId && !item.planTaskId)
        throw new Error("CALENDAR_WORK_BLOCK_WITHOUT_TASK");
      if (
        item.officialDeadlineItemId &&
        byId.get(item.officialDeadlineItemId)?.kind !== "official_deadline"
      )
        throw new Error("CALENDAR_DEADLINE_LINK_INVALID");
    }
  }
  return true;
}
