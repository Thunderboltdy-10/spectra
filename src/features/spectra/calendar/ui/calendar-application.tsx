"use client";

import { objectAttrs } from "@/components/ui/spectra-targets";
import { pinchAsWheel } from "@/lib/pinch-as-wheel";
import { CalendarWeekGhost } from "./calendar-week-ghost";
import { ChevronLeft, ChevronRight, LockKeyhole, School } from "@/components/icons/glyph-icons";
import Link from "next/link";
import type { BarCommand } from "@/components/ui/adaptive-bar";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { IconButton } from "@/components/ui/icon-button";
import { PageHeader } from "@/components/ui/page-header";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { PhonePanelTab } from "@/components/ui/side-panel";
import { isPhone, usePhone } from "../../shell/phone";
import { WeekStrip } from "./week-strip";
import { useLifeArrival, useLifeDeparture } from "../../life/use-life";
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { uniqueToken } from "@/lib/unique-token";
import { describeFailure } from "@/components/ui/truthful-state";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProductEmptyState, ProductErrorState } from "../../components/product-state";
import { spectraBus } from "../../events";
import { registerInPageNavigation } from "../../collaboration/follow-navigation";
import { syncSpectraManageBac } from "../../data/api";
import {
  CALENDAR_LAYERS,
  calendarItemFromWire,
  type CalendarItem,
  type CalendarLayerKey,
  type CalendarOverview,
} from "../domain/model";
import { fetchCalendarOverview, fetchCalendarWeek, mergeCalendarPages, type CalendarContinuation } from "../data/overview-client";
import { exportCalendarFile, importCalendarFile } from "./calendar-transfer";
import {
  addLocalDays,
  endOfLocalDay,
  localDaysAround,
  startOfLocalDay,
  startOfLocalWeek,
} from "../domain/local-days";
import { CalendarActionError, calendarPost } from "../data/calendar-post";
import { deadlinesInLessons } from "../domain/in-lesson";
import { layoutTimedLanes, type TimedLane } from "../domain/timed-lanes";
import { useClassBook } from "../../school/use-class-book";
import { useDeadlineClasses, type DeadlineClass } from "../../school/use-deadline-classes";
import { planWorkId } from "./calendar-plans";
import { BlockFace } from "./block-face";
import { TaskPeek } from "./task-peek";
import { isPeekable, schoolRecordOf, useTaskPeek } from "./use-task-peek";
import { CalendarSchoolChanges } from "../../school/school-change";
import { useOpenSchoolTask } from "../../school/open-school-task";
import { formatClock, formatTime, hourLabel, isDeadline, isReschedulable, layerFor } from "../domain/item-format";
import { CalendarItemCard, type OpenedCalendarItem } from "./calendar-item-card";
import { CalendarComposer, createIn, type CalendarDraft, type ComposerPlace } from "./calendar-composer";
import type { CalendarView } from "../domain/views";
import { Icon } from "@/components/icons";
import { Segmented } from "@/components/ui/segmented";
import { useNarrowerThan } from "@/components/ui/use-narrower-than";
import { useQuery } from "../../data/use-kept-query";
import { useAuthedArgs } from "../../data/use-authed-args";
import { api } from "../../../../../convex/_generated/api";
import { useCalendarPicks } from "./calendar-filter";
import { CalendarSidebar } from "./calendar-sidebar";
import { MonthGrid, TimetableGrid } from "./calendar-views";
import { CalendarTabs } from "./calendar-frame";
import { dayThere, useCalendarLayers, useOutsideItems } from "../data/use-calendar-layers";

const HOUR = 60 * 60_000;
// Tall enough that a school day, 07:00 to about 20:00, fills the grid and a lesson has room for its title.
const HOUR_PX = 60;
const WORKDAY_START_HOUR = 7;
const HOURS = 24;
const MIN_DAYS = 1;
const MAX_DAYS = 10;
/** The fewest days the week narrows to while a work stands open beside it. */
const BESIDE_SIDE_DAYS = 3;
/** A day column narrower than this stops reading; `fitDayWidth` never goes under it. */
const READABLE_DAY_PX = 88;
const HOURS_COLUMN_PX = 54;

/** How many days fit side by side in the scroller at a readable width. */
export function daysThatFit(scrollerWidth: number) {
  return Math.max(MIN_DAYS, Math.floor((scrollerWidth - HOURS_COLUMN_PX) / READABLE_DAY_PX));
}
const EXTEND_DAYS = 7;
const MAX_LOADED_DAYS = 42;
const SCROLL_LOAD_PX = 280;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Each day's width so `span` days fill the scroller beside the hours column; set on it as `--day-width`. */
function fitDayWidth(scroller: HTMLElement, span: number) {
  const width = Math.max(READABLE_DAY_PX, (scroller.clientWidth - HOURS_COLUMN_PX) / span);
  scroller.style.setProperty("--day-width", `${width}px`);
  return width;
}

function daysAround(center: number) {
  return localDaysAround(center, EXTEND_DAYS, EXTEND_DAYS * 2);
}


type CalendarMode = "grid" | "month" | "timetable";

/** The 35 or 42 days a month's page shows, Monday first. */
function monthDaysOf(anchor: number) {
  const date = new Date(anchor);
  const firstOfMonth = new Date(date.getFullYear(), date.getMonth(), 1).getTime();
  const start = startOfLocalWeek(firstOfMonth);
  const nextMonth = new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime();
  const rows = addLocalDays(start, 35) >= nextMonth ? 5 : 6;
  return Array.from({ length: rows * 7 }, (_, index) => addLocalDays(start, index));
}

function firstOfMonth(anchor: number) {
  const date = new Date(anchor);
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
}

/** What the page is looking at, said once: "November 2026", "Nov – Dec 2026", "Monday 30 November". */
function rangeTitle(mode: CalendarMode, start: number, span: number) {
  const first = new Date(start);
  const thisYear = first.getFullYear() === new Date().getFullYear();
  if (mode === "month") return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(first);
  if (mode === "grid" && span === 1)
    return new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", ...(thisYear ? {} : { year: "numeric" }) }).format(first);
  const last = new Date(addLocalDays(start, (mode === "timetable" ? 5 : span) - 1));
  if (first.getMonth() === last.getMonth()) return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(first);
  return new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric" }).formatRange(first, last);
}

/** The same, where the toolbar has little room for it. */
function shortMonths(start: number, span: number) {
  const months = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric" });
  return span === 1 ? months.format(start) : months.formatRange(start, addLocalDays(start, span - 1));
}

const SIDE_OPEN = "spectra:calendar-side:v1";

function readStored(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
const sideListeners = new Set<() => void>();
function subscribeSide(listener: () => void) {
  sideListeners.add(listener);
  return () => sideListeners.delete(listener);
}
function readSide() {
  const side = readStored(SIDE_OPEN);
  return side === null ? window.innerWidth >= 1180 : side === "1";
}
function writeStored(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Blocked storage: the choice lasts this visit.
  }
}

/** The view in the address (?view=), so a link or a reload opens the same one. */
function writeViewToAddress(view: CalendarView) {
  try {
    const url = new URL(window.location.href);
    if (view === (isPhone() ? "day" : "week")) url.searchParams.delete("view");
    else url.searchParams.set("view", view);
    window.history.replaceState(window.history.state, "", url);
  } catch {
    // Without history the view still changes.
  }
}

function monthCells(year: number, month: number) {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() || 7) - 1;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevDays = new Date(year, month, 0).getDate();
  const cells: Array<{ date: Date; muted: boolean }> = [];
  for (let index = offset - 1; index >= 0; index -= 1) {
    cells.push({ date: new Date(year, month - 1, prevDays - index), muted: true });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({ date: new Date(year, month, day), muted: false });
  }
  while (cells.length % 7 !== 0) {
    const last = cells[cells.length - 1]!.date;
    cells.push({
      date: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1),
      muted: true,
    });
  }
  return cells;
}

function CalendarDatePicker({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (date: Date) => void;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<"days" | "months" | "years">("days");
  const [cursor, setCursor] = useState(() => new Date(value));
  useEffect(() => {
    if (!open) return;
    setCursor(new Date(value));
    setLevel("days");
  }, [open, value]);
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const selected = startOfLocalDay(value);
  const today = startOfLocalDay(Date.now());
  const years = Array.from({ length: 21 }, (_, index) => year - 10 + index);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button type="button" className="cal-range" aria-label={`${label}. Choose a date`} title="Choose a date">
          <span key={label} className="cal-range-text">
            {label}
          </span>
          <Icon name="chevronDown" size={14} className="cal-range-caret" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[280px] p-3">
        <div className="mb-2 flex items-center gap-1">
          <button
            type="button"
            className="spectra-calendar-week-step"
            aria-label={level === "days" ? "Previous month" : "Previous year"}
            onClick={() =>
              setCursor(
                new Date(
                  year - (level === "years" ? 21 : 0),
                  month - (level === "days" ? 1 : 0),
                  1,
                ),
              )
            }
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            className="min-w-0 flex-1 truncate rounded-control px-2 py-1 text-center text-ui font-semibold hover:bg-[var(--bg-hover)]"
            onClick={() =>
              setLevel((current) => (current === "days" ? "months" : "years"))
            }
          >
            {level === "years" ? `${years[0]}–${years[years.length - 1]}` : `${MONTHS[month]} ${year}`}
          </button>
          <button
            type="button"
            className="spectra-calendar-week-step"
            aria-label={level === "days" ? "Next month" : "Next year"}
            onClick={() =>
              setCursor(
                new Date(
                  year + (level === "years" ? 21 : 0),
                  month + (level === "days" ? 1 : 0),
                  1,
                ),
              )
            }
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
        {level === "years" ? (
          <div className="grid grid-cols-3 gap-1">
            {years.map((entry) => (
              <button
                key={entry}
                type="button"
                className={cn(
                  "h-9 rounded-control text-caption font-semibold hover:bg-[var(--bg-hover)]",
                  entry === year && "bg-[var(--bg-hover)] text-[var(--text-primary)]",
                )}
                onClick={() => {
                  setCursor(new Date(entry, month, 1));
                  setLevel("months");
                }}
              >
                {entry}
              </button>
            ))}
          </div>
        ) : level === "months" ? (
          <div className="grid grid-cols-3 gap-1">
            {MONTHS.map((name, index) => (
              <button
                key={name}
                type="button"
                className={cn(
                  "h-9 rounded-control text-caption font-semibold hover:bg-[var(--bg-hover)]",
                  index === month && "bg-[var(--bg-hover)] text-[var(--text-primary)]",
                )}
                onClick={() => {
                  setCursor(new Date(year, index, 1));
                  setLevel("days");
                }}
              >
                {name.slice(0, 3)}
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="spectra-calendar-date-grid mb-1 text-micro font-bold text-[var(--text-tertiary)]">
              {["M", "T", "W", "T", "F", "S", "S"].map((day, index) => (
                <span key={`${day}-${index}`} className="grid h-6 place-items-center">
                  {day}
                </span>
              ))}
            </div>
            <div className="spectra-calendar-date-grid">
              {monthCells(year, month).map((cell) => {
                const stamp = startOfLocalDay(cell.date);
                return (
                  <button
                    key={stamp + (cell.muted ? "-m" : "")}
                    type="button"
                    className={cn(
                      "spectra-calendar-date-cell",
                      cell.muted && "is-muted",
                      stamp === today && "is-today",
                      stamp === selected && "is-selected",
                    )}
                    onClick={() => {
                      onChange(cell.date);
                      setOpen(false);
                    }}
                  >
                    {cell.date.getDate()}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function localDayKey(value: number) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/* Building an Intl formatter is far slower than using one, and the grid asks
   for a day key per item per loaded day on every render: with many tasks that
   was most of Calendar's time. One formatter per timezone, and keys memoised. */
const zonedFormatters = new Map<string, Intl.DateTimeFormat>();
function zonedFormatter(timezone: string) {
  let formatter = zonedFormatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    zonedFormatters.set(timezone, formatter);
  }
  return formatter;
}

function zonedParts(value: number, timezone: string) {
  const parts = zonedFormatter(timezone).formatToParts(value);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

const dayKeyMemo = new Map<string, string>();
function zonedDayKey(value: number, timezone: string) {
  const memoKey = `${timezone}|${value}`;
  const known = dayKeyMemo.get(memoKey);
  if (known) return known;
  const parts = zonedParts(value, timezone);
  const key = `${parts.year}-${parts.month}-${parts.day}`;
  if (dayKeyMemo.size > 20_000) dayKeyMemo.clear();
  dayKeyMemo.set(memoKey, key);
  return key;
}

function minutesOnDay(value: number, timezone: string) {
  const parts = zonedParts(value, timezone);
  return Number(parts.hour) * 60 + Number(parts.minute);
}

/* A copy of the calendar kept in this browser, shown only until the server's
   answer arrives (never edited, never the only copy). Cleared with the rest
   of the account's local data on sign-out (account-storage). */
const KEPT_CALENDAR = "spectra:calendar-overview:v1";
const KEPT_CALENDAR_MAX_AGE = 3 * 24 * 60 * 60_000;

function readKeptCalendar(): CalendarOverview | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(KEPT_CALENDAR) ?? "null") as { at: number; overview: CalendarOverview } | null;
    if (!value?.overview || Date.now() - value.at > KEPT_CALENDAR_MAX_AGE) return null;
    return {
      ...value.overview,
      items: value.overview.items.filter((item) => !item.id.startsWith("pending:")),
    };
  } catch {
    return null;
  }
}

function keepCalendar(overview: CalendarOverview) {
  try {
    const encoded = JSON.stringify({ at: Date.now(), overview });
    if (encoded.length > 900_000) return;
    window.localStorage.setItem(KEPT_CALENDAR, encoded);
  } catch {
    // Storage full or blocked: Calendar just loads from the server.
  }
}

/* Moving old timetables onto the calendar is checked once a day per browser,
   not on every visit: it's a write, and it almost never finds anything. */
const MIGRATION_CHECKED = "spectra:calendar-migration-checked:v1";
const MIGRATION_CHECK_EVERY = 24 * 60 * 60_000;

function migrationCheckDue() {
  try {
    return Date.now() - Number(window.localStorage.getItem(MIGRATION_CHECKED) ?? 0) > MIGRATION_CHECK_EVERY;
  } catch {
    return true;
  }
}

function noteMigrationChecked() {
  try {
    window.localStorage.setItem(MIGRATION_CHECKED, String(Date.now()));
  } catch {
    // Storage blocked: it's checked again next visit.
  }
}

/** The lists that don't depend on the days shown. */
const WEEK_STREAMS = ["visible"] as const;
const BACKLOG_STREAMS = ["unscheduled", "planner", "partial", "migration"] as const;
/** No date changes these lists, so they are always asked for at one address:
 * the browser then keeps its copy and hears "nothing changed" (about 600 KB). */
const NO_RANGE = [0, 1] as const;
type CalendarBacklog = Pick<CalendarOverview, "unscheduledTasks" | "partialTimeItems" | "migration"> & {
  /** Items with no date, shown whichever days are in view. */
  undated: CalendarItem[];
};

function isUndated(item: CalendarItem) {
  return item.startAt === undefined && !item.id.startsWith("pending:");
}

function backlogOf(overview: CalendarOverview): CalendarBacklog {
  return {
    unscheduledTasks: overview.unscheduledTasks,
    partialTimeItems: overview.partialTimeItems,
    migration: overview.migration,
    undated: overview.items.filter(isUndated),
  };
}

function withBacklog(overview: CalendarOverview, backlog: CalendarBacklog | null | undefined): CalendarOverview {
  if (!backlog) return overview;
  const { undated, ...lists } = backlog;
  return { ...overview, ...lists, items: [...overview.items.filter((item) => !isUndated(item)), ...undated] };
}

function isDayItem(item: CalendarItem) {
  return Boolean(
    item.startAt !== undefined &&
      (item.allDay ||
        item.timePrecision === "date_only" ||
        (item.timePrecision === "unknown" && item.endAt === undefined)),
  );
}

function isTimedItem(item: CalendarItem) {
  return Boolean(
    item.startAt !== undefined &&
      item.endAt !== undefined &&
      !isDayItem(item) &&
      item.timePrecision !== "unknown",
  );
}

function mergeById(current: CalendarItem[], incoming: CalendarItem[]) {
  const next = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) next.set(item.id, item);
  return [...next.values()];
}

/** A failed Calendar action. The route strips the code from `message`, so the
 * code travels separately and is what callers branch on. */
function isGestureConflict(error: unknown) {
  return (
    error instanceof CalendarActionError &&
    error.code === "CALENDAR_GESTURE_CONFLICT"
  );
}

/**
 * One notice for every stale Calendar gesture. It is shown as soon as the
 * conflict arrives, before the reload, and under one id, so a second conflict
 * replaces the first instead of stacking or racing it.
 */
const GESTURE_CONFLICT_TOAST_ID = "calendar-gesture-conflict";
function announceGestureConflict(reopen: boolean) {
  toast.error(
    reopen
      ? "Calendar changed elsewhere, so it now shows the latest version. Open the block again to continue."
      : "Calendar changed elsewhere, so it now shows the block's latest position.",
    { id: GESTURE_CONFLICT_TOAST_ID, duration: 8_000 },
  );
}

type DragPayload =
  | { type: "plan"; item: CalendarItem; grabOffsetMinutes: number }
  | { type: "block"; item: CalendarItem; grabOffsetMinutes: number };

type GesturePreview = {
  itemId?: string;
  title: string;
  startAt: number;
  endAt: number;
  layer: CalendarLayerKey;
};

type ResizeGesture = {
  item: CalendarItem;
  edge: "start" | "end";
  originY: number;
  startAt: number;
  endAt: number;
};

/** `startAt` opens the calendar on that day instead of this week's Monday (the landing page shows the days ahead). */
/** `still`: a picture of the calendar (the landing page), where a wheel always scrolls the page around it. */
const STALE_SYNC_EVERY_MS = 15 * 60_000;

function staleSyncIsDue() {
  try {
    const key = "spectra.calendar.staleSyncAt";
    if (Date.now() - Number(window.sessionStorage.getItem(key) ?? 0) < STALE_SYNC_EVERY_MS) return false;
    window.sessionStorage.setItem(key, String(Date.now()));
  } catch {
    // Without storage it asks once per visit, as the ref already limits it to.
  }
  return true;
}

export function CalendarApplication({
  startAt,
  focusAt,
  still = false,
  view: firstView = "week",
}: { startAt?: number; focusAt?: number; still?: boolean; view?: CalendarView } = {}) {
  const firstMode: CalendarMode = firstView === "day" || firstView === "week" ? "grid" : firstView;
  const initialStart =
    startAt ??
    (firstMode === "month"
      ? firstOfMonth(focusAt ?? Date.now())
      : firstView === "day"
        ? startOfLocalDay(focusAt ?? Date.now())
        : startOfLocalWeek(focusAt ?? Date.now()));
  const [mode, setMode] = useState<CalendarMode>(firstMode);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [daySpan, setDaySpanState] = useState(firstView === "day" ? 1 : 7);
  const [days, setDays] = useState(() => (firstMode === "month" ? monthDaysOf(initialStart) : daysAround(initialStart)));
  const [focusedStart, setFocusedStart] = useState(initialStart);
  /** Which way the last step went, so the title and the page slide that way. */
  const [stepDir, setStepDir] = useState<-1 | 0 | 1>(0);
  const phone = usePhone() && !still;
  /** On a phone the calendars are a sheet, up only while it is asked for. */
  const [calendarsUp, setCalendarsUp] = useState(false);
  const { picked, pick } = useCalendarPicks();
  // Read as the page renders (not after it), so opening the Calendar never shows the column open and then folds it away.
  const sideKept = useSyncExternalStore(subscribeSide, readSide, () => true);
  const bodyRef = useRef<HTMLDivElement>(null);
  /** Where the calendars would float over the week (spectra-calendar.css, "narrow"), they wait to be asked for each time. */
  const floats = useNarrowerThan(bodyRef, 1041);
  const [floating, setFloating] = useState(false);
  const sideOpen = floats ? floating : sideKept;
  const toggleSide = () => {
    if (floats) return setFloating(!floating);
    writeStored(SIDE_OPEN, sideOpen ? "0" : "1");
    for (const listener of sideListeners) listener();
  };
  const [spotlight, setSpotlight] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  /** A slip of a window, or Spectra beside a chat: a week's columns would run off its edge. */
  const slim = useNarrowerThan(bodyRef, 560) && !still;
  // Until the first frame is up the column moves without animating (a reload may open it closed).
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setSettled(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const [overview, setOverview] = useState<CalendarOverview | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [continuation, setContinuation] = useState<CalendarContinuation | null>(null);
  const overviewRequestRef = useRef<AbortController | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState("");
  const [needsSchool, setNeedsSchool] = useState(false);
  const [opened, setOpened] = useState<OpenedCalendarItem | null>(null);
  const openedRef = useRef(opened);
  openedRef.current = opened;
  const schoolTask = useOpenSchoolTask();
  const taskPeek = useTaskPeek();
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerAt, setComposerAt] = useState<ComposerPlace | null>(null);
  const [composerDraft, setComposerDraft] = useState<CalendarDraft | null>(null);
  // What's being added stands in the week, in place, until it's added or let go.
  const draftPreview: GesturePreview | null =
    composerOpen && composerDraft && !composerDraft.allDay
      ? {
          title: composerDraft.title.trim() || (composerDraft.kind === "personal_event" ? "New event" : "New task"),
          startAt: composerDraft.startAt,
          endAt: composerDraft.endAt ?? composerDraft.startAt,
          layer: composerDraft.kind === "personal_event" ? "personal" : "tasks",
        }
      : null;
  const [gesturePreview, setGesturePreview] = useState<GesturePreview | null>(null);
  const [resizeGesture, setResizeGesture] = useState<ResizeGesture | null>(null);
  const [pendingItemIds, setPendingItemIds] = useState<Set<string>>(() => new Set());
  const dragRef = useRef<DragPayload | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const loadLockRef = useRef(false);
  const scrollWeekRef = useRef<number | null>(firstMode === "month" ? null : initialStart);
  const staleSyncRef = useRef(false);
  const ignoreScrollRef = useRef(true);
  const zoomAccumRef = useRef(0);
  const daySpanRef = useRef(daySpan);
  daySpanRef.current = daySpan;
  const dayWidthRef = useRef(140);
  const daysRef = useRef(days);
  daysRef.current = days;
  const focusedStartRef = useRef(focusedStart);
  focusedStartRef.current = focusedStart;
  const loadRef = useRef<(
    mode?: "replace" | "merge",
    from?: number,
    to?: number,
    showRefresh?: boolean,
  ) => Promise<void>>(async () => undefined);
  const visibleRange = useMemo(
    () => ({
      from: days[0]!,
      to: endOfLocalDay(days[days.length - 1]!),
    }),
    [days],
  );

  const backlogRef = useRef<CalendarBacklog | null>(null);
  const applyOverview = useCallback(
    (week: CalendarOverview, mode: "replace" | "merge", appendPage = false) => {
      setOverview((current) => {
        // A week read carries only the week; the range-free lists stay as last read.
        const incoming = withBacklog(
          week,
          current ? backlogOf(current) : backlogRef.current,
        );
        if (!current || mode === "replace") return incoming;
        if (appendPage) return { ...mergeCalendarPages(current, { ...incoming, unscheduledTasks: [], partialTimeItems: [] }), unscheduledTasks: incoming.unscheduledTasks, partialTimeItems: incoming.partialTimeItems, migration: incoming.migration };
        // A fresh full-range read replaces removed rows; extensions and later pages still merge.
        if (incoming.range.from <= visibleRange.from && incoming.range.to >= visibleRange.to) {
          return { ...incoming, items: mergeById(current.items.filter((item) => item.id.startsWith("pending:")), incoming.items) };
        }
        const retainFrom = addLocalDays(visibleRange.from, -EXTEND_DAYS);
        const retainTo = addLocalDays(visibleRange.to, EXTEND_DAYS);
        return {
          ...incoming,
          items: mergeById(current.items, incoming.items).filter(
            (item) =>
              item.id.startsWith("pending:") ||
              item.startAt === undefined ||
              (item.startAt <= retainTo && (item.endAt ?? item.startAt) >= retainFrom),
          ),
          unscheduledTasks: incoming.unscheduledTasks,
        };
      });
    },
    [visibleRange.from, visibleRange.to],
  );

  const load = useCallback(
    async (mode: "replace" | "merge" = "replace", from?: number, to?: number, showRefresh = false, nextPage?: CalendarContinuation) => {
      // Extending the view while its old range is incomplete must not discard
      // that range's undiscovered tail. Restart the bounded combined range;
      // completed ordinary extensions still read only the newly exposed days.
      const includeCurrentRange = mode === "merge" && !nextPage && Boolean(continuation || overviewRequestRef.current);
      const requestFrom = includeCurrentRange ? Math.min(from ?? visibleRange.from, visibleRange.from) : from ?? visibleRange.from;
      const requestTo = includeCurrentRange ? Math.max(to ?? visibleRange.to, visibleRange.to) : to ?? visibleRange.to;
      overviewRequestRef.current?.abort();
      const request = new AbortController();
      overviewRequestRef.current = request;
      if (!nextPage) setContinuation(null);
      // Reading the days shown (not scrolling to new ones) also rereads the
      // range-free lists, since whatever changed the week may have moved them.
      if (!nextPage && (from === undefined || (from === visibleRange.from && to === visibleRange.to))) void loadBacklogRef.current();
      if (showRefresh) setRefreshing(true);
      setError("");
      try {
        const result = nextPage
          ? await fetchCalendarOverview(requestFrom, requestTo, { signal: request.signal, continuation: nextPage, streams: WEEK_STREAMS })
          : await fetchCalendarWeek(requestFrom, requestTo, { signal: request.signal });
        if (request.signal.aborted || overviewRequestRef.current !== request) return;
        applyOverview(result.overview, mode, Boolean(nextPage));
        setContinuation(result.continuation);
      } catch (nextError) {
        if (request.signal.aborted || overviewRequestRef.current !== request) return;
        setNeedsSchool(nextError instanceof Error && nextError.message.startsWith("AUTH_NO_SCHOOL"));
        setError(
          describeFailure(nextError, {
            fallback: "Check your connection, then try loading Calendar again.",
          }).message,
        );
      } finally {
        if (overviewRequestRef.current === request) {
          overviewRequestRef.current = null;
          setRefreshing(false);
        }
      }
    },
    [applyOverview, continuation, visibleRange.from, visibleRange.to],
  );
  loadRef.current = load;

  // Unscheduled tasks, plans and undated school items, read beside the week
  // (never before it) and again only when something changed, not per week.
  const backlogRequestRef = useRef<AbortController | null>(null);
  const loadBacklog = useCallback(async () => {
    backlogRequestRef.current?.abort();
    const request = new AbortController();
    backlogRequestRef.current = request;
    try {
      const undatedRead = fetchCalendarWeek(...NO_RANGE, { signal: request.signal, phases: ["unscheduled"] });
      // Awaited below; if the lists fail first (or the page closes), its own
      // failure is already answered and is not left unhandled.
      undatedRead.catch(() => undefined);
      let result = await fetchCalendarOverview(...NO_RANGE, { signal: request.signal, streams: BACKLOG_STREAMS, maxPages: 16 });
      let lists: Omit<CalendarBacklog, "undated"> = result.overview;
      // A very long list keeps loading quietly; each page is bounded.
      for (let round = 0; result.continuation && round < 4; round++) {
        result = await fetchCalendarOverview(result.continuation.from, result.continuation.to, {
          signal: request.signal,
          continuation: result.continuation,
          maxPages: 16,
        });
        const merged = mergeCalendarPages({ ...result.overview, ...lists, items: [] }, result.overview);
        lists = merged;
      }
      const undated = (await undatedRead).overview.items.filter(isUndated);
      if (request.signal.aborted) return;
      const backlog: CalendarBacklog = {
        unscheduledTasks: lists.unscheduledTasks,
        partialTimeItems: lists.partialTimeItems,
        migration: lists.migration,
        undated,
      };
      backlogRef.current = backlog;
      setOverview((current) => (current ? withBacklog(current, backlog) : current));
    } catch {
      // The week still shows; these lists keep their last answer.
    } finally {
      if (backlogRequestRef.current === request) backlogRequestRef.current = null;
    }
  }, []);
  const loadBacklogRef = useRef(loadBacklog);
  loadBacklogRef.current = loadBacklog;
  useEffect(() => () => backlogRequestRef.current?.abort(), []);

  useEffect(() => () => overviewRequestRef.current?.abort(), []);

  // The last calendar read on this device shows at once while a fresh one loads.
  useEffect(() => {
    const kept = readKeptCalendar();
    if (kept) setOverview((current) => current ?? kept);
  }, []);
  useEffect(() => {
    if (!overview || continuation || refreshing) return;
    const timer = window.setTimeout(() => keepCalendar(overview), 1_200);
    return () => window.clearTimeout(timer);
  }, [continuation, overview, refreshing]);

  useEffect(() => {
    // The week loads at once; moving old timetables onto the calendar runs
    // beside it, once, and reloads only if it moved something.
    let cancelled = false;
    void loadRef.current("replace");
    if (migrationCheckDue())
      void calendarPost({ action: "ensureMigration" })
        .then((result) => {
          noteMigrationChecked();
          const moved = (result as { data?: { migratedEvents?: number } } | null)?.data?.migratedEvents ?? 0;
          if (!cancelled && moved > 0) void loadRef.current("merge");
        })
        .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // A run that finished may have planned work onto the calendar.
  useEffect(() => spectraBus.on("calendar.changed", () => void loadRef.current("merge")), []);

  useEffect(() => {
    if (overview?.sourceState.kind !== "stale" || staleSyncRef.current) return;
    staleSyncRef.current = true;
    if (!staleSyncIsDue()) return;
    void syncSpectraManageBac()
      .then(() => load("merge", visibleRange.from, visibleRange.to))
      .catch(() => {
        staleSyncRef.current = false;
      });
  }, [load, overview?.sourceState.kind, visibleRange.from, visibleRange.to]);

  // Lands on the day asked for (this week, on opening), at the width the days
  // really have. Until the days are laid out the scroll cannot reach it and
  // the browser clamps it; the target then waits for the next layout, and the
  // clamped scroll is never read as the reader moving to the past.
  useLayoutEffect(() => {
    const target = scrollWeekRef.current;
    const scroller = scrollerRef.current;
    if (target === null || !scroller) return;
    const index = days.findIndex((day) => day === target);
    if (index < 0) return;
    ignoreScrollRef.current = true;
    const width = fitDayWidth(scroller, daySpanRef.current);
    dayWidthRef.current = width;
    scroller.style.setProperty("--loaded-days", String(days.length));
    scroller.scrollLeft = index * width;
    if (Math.abs(scroller.scrollLeft - index * width) > 1) return;
    scrollWeekRef.current = null;
    window.requestAnimationFrame(() => {
      ignoreScrollRef.current = false;
    });
  }, [days, overview, daySpan, mode]);

  // A phone, or a narrow window, has room for three days: a week's columns would be too thin to read.
  // It opens on today, and a phone with today alone.
  const few = phone || slim;
  const weekSpan = few ? 3 : 7;
  const wasFew = useRef(false);
  useLayoutEffect(() => {
    if (few === wasFew.current) return;
    wasFew.current = few;
    if (modeRef.current !== "grid" || (!phone && daySpanRef.current === 1)) return;
    const span = phone && new URL(window.location.href).searchParams.get("view") !== "week" ? 1 : weekSpan;
    const shown = focusedStartRef.current;
    const now = startOfLocalDay(focusAt ?? Date.now());
    const day = !few ? startOfLocalWeek(shown) : phone || startOfLocalWeek(now) === startOfLocalWeek(shown) ? now : shown;
    daySpanRef.current = span;
    setDaySpanState(span);
    setFocusedStart(day);
    if (!daysRef.current.includes(day)) setDays(daysAround(day));
    scrollWeekRef.current = day;
  }, [few, focusAt, phone, weekSpan]);

  const overviewUnavailable = overview === null;
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const measure = () => {
      const previous = dayWidthRef.current;
      const width = fitDayWidth(scroller, daySpanRef.current);
      dayWidthRef.current = width;
      scroller.style.setProperty("--loaded-days", String(daysRef.current.length));
      if (loadLockRef.current || Math.abs(previous - width) < 0.5) return;
      const index = daysRef.current.findIndex((day) => day === focusedStartRef.current);
      if (index < 0) return;
      ignoreScrollRef.current = true;
      scroller.scrollLeft = index * width;
      window.requestAnimationFrame(() => {
        ignoreScrollRef.current = false;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [daySpan, days.length, error, overviewUnavailable, mode]);

  // The grid opens on working hours (SHELL.md): 07:00 just under the day heads,
  // before its first paint, so it never shows the night while the week loads.
  const openedOnHoursRef = useRef(false);
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (openedOnHoursRef.current || !scroller) return;
    const hours = scroller.querySelector<HTMLElement>("[data-calendar-hours]");
    const head = scroller.querySelector<HTMLElement>(".spectra-calendar-day-head");
    const undated = scroller.querySelector<HTMLElement>(".spectra-calendar-allday-cell");
    if (!hours) return;
    openedOnHoursRef.current = true;
    // The day heads and the undated row stay pinned over the hours.
    const pinned = (head?.offsetHeight ?? 0) + (undated?.offsetHeight ?? 0);
    const hoursTop = hours.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    scroller.scrollTop = Math.max(0, hoursTop + WORKDAY_START_HOUR * HOUR_PX - pinned - 8);
  }, [overview, error, mode]);

  // The grid's columns, drops and resizes are all in the browser's zone, so
  // every time on it is too. The overview's zone is only a guess from stored
  // rows (UTC for a student without school data), and rendering in it put an
  // 11:00 Madrid event at 09:00.
  const timezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  // Other calendars lie beside Spectra's own, each in its layer's colour (04, "Layers and their truth").
  const layers = useCalendarLayers();
  const outsideRead = useOutsideItems(visibleRange.from, visibleRange.to, still ? undefined : layers.state?.layers);
  // Where one was just let go, until its own calendar has it.
  const [outsideMoves, setOutsideMoves] = useState<Record<string, { startAt: number; endAt: number }>>({});
  const outsideItems = useMemo(
    () => (Object.keys(outsideMoves).length ? outsideRead.map((item) => (outsideMoves[item.id] ? { ...item, ...outsideMoves[item.id] } : item)) : outsideRead),
    [outsideRead, outsideMoves],
  );
  // The open card follows its event, except while a change of its own is on the way.
  const outsideChanging = useRef(0);
  useEffect(() => {
    if (outsideChanging.current) return;
    setOpened((current) => {
      const now = current?.item.outside ? outsideRead.find((item) => item.id === current.item.id) : undefined;
      return current && now && now !== current.item ? { ...current, item: now } : current;
    });
  }, [outsideRead]);
  // A deadline, and time given to one, wears its class's ink; so does a lesson.
  const classOf = useDeadlineClasses();
  const book = useClassBook();
  // The shared filter (calendar-filter.ts): an item shows when nothing is picked, or a pick holds it.
  const shownItems = useMemo(() => {
    const all = [...(overview?.items ?? []), ...outsideItems];
    if (!picked.size) return all;
    const byLayer = new Map((layers.state?.layers ?? []).map((layer) => [String(layer.id), layer]));
    const ids = (item: CalendarItem): string[] => {
      if (item.outside) {
        const layer = byLayer.get(item.outside.layerId);
        return [`layer:${item.outside.layerId}`, ...(layer?.connection ? [`account:${layer.connection.id}`] : []), ...(layer?.school ? ["school"] : [])];
      }
      const key = layerFor(item);
      if (key === "personal") return ["events"];
      if (key === "work") return ["work"];
      if (key === "classes") {
        const name = item.classId ? book.of(item.classId, item.title)?.name : undefined;
        return ["school", "lessons", ...(name ? [`class:${name}`] : [])];
      }
      if (key === "deadlines") {
        const name = classOf(item.title, item.startAt)?.identity?.name;
        return ["school", "deadlines", ...(name ? [`class:${name}`] : [])];
      }
      return ["spectra"];
    };
    return all.filter((item) => ids(item).some((id) => picked.has(id)));
  }, [overview?.items, outsideItems, picked, layers.state?.layers, book, classOf]);
  const timedItems = useMemo(() => shownItems.filter(isTimedItem), [shownItems]);
  const dayItems = useMemo(() => shownItems.filter(isDayItem), [shownItems]);
  const busyDays = useMemo(() => new Set(shownItems.flatMap((item) => (item.startAt === undefined ? [] : [startOfLocalDay(item.startAt)]))), [shownItems]);
  // "Week 2": the school's rhythm for the week on screen, when it has one.
  const lessonsWeek = useQuery(api.lessons.week, useAuthedArgs(still ? "skip" : { date: localDayKey(mode === "month" ? Date.now() : startOfLocalWeek(focusedStart)) }, "account"));
  const hasSchool = Boolean(lessonsWeek) || (overview?.items ?? []).some((item) => item.kind === "official_deadline" || item.id.startsWith("lesson:")) || Boolean(layers.state?.layers.some((layer) => layer.school));
  // Resting on a layer in the sidebar lights its events and quiets the rest.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    for (const element of stage.querySelectorAll<HTMLElement>("[data-layer]")) element.toggleAttribute("data-lit", spotlight !== null && element.dataset.layer === spotlight);
  }, [spotlight, shownItems, mode]);
  const lessonInkOf = useCallback((item: CalendarItem) => (item.classId ? book.of(item.classId, item.title)?.ink : undefined), [book]);
  const schoolClassOf = useMemo(() => {
    const byId = new Map((overview?.items ?? []).map((item) => [item.id, item]));
    return (item: CalendarItem) => {
      const due = isDeadline(item) ? item : item.officialDeadlineItemId ? byId.get(item.officialDeadlineItemId) : undefined;
      return due ? classOf(due.title, due.startAt) : null;
    };
  }, [classOf, overview?.items]);

  // Time given to a school deadline is the same task: it opens the deadline's task work.
  const recordOf = useMemo(() => {
    const byId = new Map((overview?.items ?? []).map((item) => [item.id, item]));
    return (item: CalendarItem) => {
      const deadline = item.officialDeadlineItemId ? byId.get(item.officialDeadlineItemId) : undefined;
      return schoolRecordOf(item) ?? (deadline ? schoolRecordOf(deadline) : undefined);
    };
  }, [overview?.items]);

  // A school deadline cannot move, but the plan behind it can be given time:
  // dragging the deadline into the week places that plan.
  const planOfDeadline = useMemo(() => {
    const plans = (overview?.unscheduledTasks ?? []).filter((item) => item.planArtifactId);
    const byRecord = new Map<string, CalendarItem>();
    const byTitle = new Map<string, CalendarItem | null>();
    for (const plan of plans) {
      const recordId = plan.source?.recordId;
      if (recordId) byRecord.set(recordId, plan);
      const title = plan.title.trim();
      byTitle.set(title, byTitle.has(title) ? null : plan);
    }
    return (item: CalendarItem) => {
      if (item.kind !== "official_deadline") return undefined;
      const recordId = item.source?.recordId;
      return (recordId ? byRecord.get(recordId) : undefined) ?? byTitle.get(item.title.trim()) ?? undefined;
    };
  }, [overview?.unscheduledTasks]);

  function beginPlanDrag(plan: CalendarItem) {
    dragRef.current = { type: "plan", item: plan, grabOffsetMinutes: 0 };
  }

  function upsertItem(nextItem: CalendarItem, removeUnscheduled?: CalendarItem) {
    setOverview((current) => {
      if (!current) return current;
      const exists = current.items.some((item) => item.id === nextItem.id);
      const items = exists
        ? current.items.map((item) => (item.id === nextItem.id ? nextItem : item))
        : [...current.items, nextItem];
      return {
        ...current,
        items,
        unscheduledTasks: current.unscheduledTasks.filter((item) => {
          if (removeUnscheduled && item.id === removeUnscheduled.id) return false;
          if (nextItem.planArtifactId && item.planArtifactId === nextItem.planArtifactId)
            return false;
          if (nextItem.taskItemId && item.id === nextItem.taskItemId) return false;
          return true;
        }),
      };
    });
  }

  function replacePending(pendingId: string, nextItem: CalendarItem) {
    setOverview((current) =>
      current
        ? {
            ...current,
            items: current.items.some((item) => item.id === pendingId)
              ? current.items.map((item) => (item.id === pendingId ? nextItem : item))
              : [...current.items.filter((item) => item.id !== pendingId), nextItem],
          }
        : current,
    );
  }

  async function commit(action: Record<string, unknown>) {
    try {
      const wire = await calendarPost(action);
      if (wire && typeof wire === "object" && typeof (wire as Record<string, unknown>).id === "string") {
        const nextItem = calendarItemFromWire(wire as Record<string, unknown>);
        upsertItem(nextItem);
        setOpened((current) => (current?.item.id === nextItem.id ? { ...current, item: nextItem } : current));
      } else {
        await load("merge", visibleRange.from, visibleRange.to, true);
      }
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : "Calendar action failed.";
      if (isGestureConflict(nextError)) {
        setOpened(null);
        announceGestureConflict(true);
        await load("replace", visibleRange.from, visibleRange.to, true);
      } else {
        toast.error(message);
      }
    }
  }

  async function removeItem(item: CalendarItem) {
    try {
      await calendarPost({ action: "removePersonalItem", itemId: item.id });
    } catch (nextError) {
      toast.error(
        nextError instanceof Error ? nextError.message : "Could not remove this from Calendar.",
      );
      return false;
    }
    setOverview((current) =>
      current
        ? { ...current, items: current.items.filter((entry) => entry.id !== item.id) }
        : current,
    );
    setOpened(null);
    // A removed work block returns its plan to the unscheduled list.
    if (item.kind === "scheduled_work_block")
      void load("merge", visibleRange.from, visibleRange.to);
    return true;
  }

  /** "Make a plan for this": the Plan opens in the Side, and the item links to it. */
  async function makePlan(item: CalendarItem) {
    try {
      const made = (await calendarPost({ action: "makePlanFor", itemId: item.id })) as { artifactId?: string } | null;
      if (!made?.artifactId) return;
      openWork(made.artifactId);
      void load("merge", visibleRange.from, visibleRange.to, true);
    } catch (nextError) {
      toast.error(nextError instanceof Error ? nextError.message.replace(/^[A-Z_]+: /, "") : "The plan wasn't made. Try again.");
    }
  }

  /** Time given to a deadline goes back into it: the block is taken off. */
  async function mergeBack(block: CalendarItem) {
    if (await removeItem(block)) toast.success(`Merged back into “${block.title}”.`);
  }

  function mergeTarget(deadline: CalendarItem) {
    const dragged = () => {
      const payload = dragRef.current;
      return payload?.type === "block" && payload.item.officialDeadlineItemId === deadline.id ? payload.item : null;
    };
    return {
      accepts: () => {
        const block = dragged();
        if (block) setGesturePreview(null);
        return Boolean(block);
      },
      onMerge: () => {
        const block = dragged();
        dragRef.current = null;
        if (block) void mergeBack(block);
      },
    };
  }

  /** Something changed in Google Calendar or Outlook, and then here. A repeating one asks which dates are meant, on its card. */
  async function changeOutside(item: CalendarItem, change: Record<string, unknown>, which: "this" | "all" = "this") {
    const { event, layerId } = item.outside!;
    const onCard = (next: CalendarItem) => setOpened((current) => (current?.item.id === item.id ? { ...current, item: next } : current));
    // The card shows it at once, and a second press counts from there.
    onCard({
      ...item,
      ...(typeof change.title === "string" ? { title: change.title } : {}),
      ...(!item.allDay && typeof change.startAt === "number" ? { startAt: change.startAt } : {}),
      ...(!item.allDay && typeof change.endAt === "number" ? { endAt: change.endAt } : {}),
      ...(typeof change.notes === "string" ? { outside: { ...item.outside!, description: change.notes } } : {}),
    });
    outsideChanging.current += 1;
    try {
      await calendarPost({ action: "changeOutside", layerId, providerId: event!.providerId, date: event!.date, which, timezone, ...change });
    } catch (error) {
      onCard(item);
      throw error;
    } finally {
      outsideChanging.current -= 1;
    }
  }

  async function moveOutside(item: CalendarItem, startAt: number, endAt: number) {
    if (pendingItemIds.has(item.id)) return;
    setOutsideMoves((current) => ({ ...current, [item.id]: { startAt, endAt } }));
    setPendingItemIds((current) => new Set(current).add(item.id));
    try {
      await changeOutside(item, item.allDay ? { startAt: dayThere(startAt), endAt: dayThere(endAt) } : { startAt, endAt });
    } catch (nextError) {
      toast.error(nextError instanceof Error ? nextError.message : "That didn't save. Try again.");
    } finally {
      setOutsideMoves(({ [item.id]: _moved, ...rest }) => rest);
      setPendingItemIds((current) => new Set([...current].filter((id) => id !== item.id)));
      setGesturePreview(null);
    }
  }

  async function removeOutside(item: CalendarItem, which: "this" | "all") {
    const { event, layerId } = item.outside!;
    try {
      await calendarPost({ action: "removeOutside", layerId, providerId: event!.providerId, date: event!.date, which });
    } catch (nextError) {
      toast.error(nextError instanceof Error ? nextError.message : "That wasn't removed. Try again.");
      return false;
    }
    setOpened(null);
    return true;
  }

  async function commitWorkGesture(item: CalendarItem, startAt: number, endAt: number) {
    if (item.outside) return moveOutside(item, startAt, endAt);
    if (pendingItemIds.has(item.id)) return;
    const optimistic = { ...item, startAt, endAt };
    upsertItem(optimistic);
    setPendingItemIds((current) => new Set(current).add(item.id));
    try {
      const wire = await calendarPost({
        action: "moveWorkBlock",
        itemId: item.id,
        startAt,
        endAt,
        expectedRevision: item.revision,
      });
      upsertItem(calendarItemFromWire(wire as Record<string, unknown>));
    } catch (nextError) {
      upsertItem(item);
      const message = nextError instanceof Error ? nextError.message : "Calendar action failed.";
      if (isGestureConflict(nextError)) {
        announceGestureConflict(false);
        await load("replace", visibleRange.from, visibleRange.to, true);
      } else {
        toast.error(message);
      }
    } finally {
      setPendingItemIds((current) => {
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
      setGesturePreview(null);
    }
  }

  async function schedulePlan(item: CalendarItem, startAt: number, endAt: number) {
    const idempotencyKey = `human:${uniqueToken()}`;
    const pendingId = `pending:${item.id}:${idempotencyKey}`;
    const optimistic: CalendarItem = {
      ...item,
      id: pendingId,
      kind: "scheduled_work_block",
      startAt,
      endAt,
      allDay: false,
      timePrecision: "exact",
      sourceLocked: false,
      revision: 0,
    };
    upsertItem(optimistic, item);
    try {
      const wire = await calendarPost({
        action: "scheduleTask",
        taskItemId: item.id.startsWith("plan:") ? undefined : item.id,
        planArtifactId: item.planArtifactId,
        planTaskId: item.planTaskId,
        startAt,
        endAt,
        timezone,
        idempotencyKey,
      });
      replacePending(pendingId, calendarItemFromWire(wire as Record<string, unknown>));
      void load("merge", visibleRange.from, visibleRange.to);
    } catch (nextError) {
      setOverview((current) =>
        current
          ? {
              ...current,
              items: current.items.filter((entry) => entry.id !== pendingId),
              unscheduledTasks: [item, ...current.unscheduledTasks],
            }
          : current,
      );
      toast.error(nextError instanceof Error ? nextError.message : "Could not place this plan.");
    } finally {
      setGesturePreview(null);
    }
  }

  function resolveDrop(event: React.DragEvent<HTMLDivElement>, day: Date, grabOffsetMinutes: number) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    const cursorMinutes = ratio * HOURS * 60;
    const minutes = Math.max(
      0,
      Math.min(
        HOURS * 60 - 15,
        Math.round((cursorMinutes - grabOffsetMinutes) / 15) * 15,
      ),
    );
    const startAt = new Date(day);
    startAt.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    return startAt.getTime();
  }

  function dropOnDay(event: React.DragEvent<HTMLDivElement>, day: Date) {
    event.preventDefault();
    const payload = dragRef.current;
    dragRef.current = null;
    setGesturePreview(null);
    if (!payload) return;
    // An all-day item stays all-day: let go anywhere on a day, it moves to that day.
    if (payload.type === "block" && payload.item.allDay && payload.item.startAt !== undefined) {
      moveToDay(payload.item, day);
      return;
    }
    const startAt = resolveDrop(event, day, payload.grabOffsetMinutes);
    if (payload.type === "plan") {
      void schedulePlan(payload.item, startAt, startAt + HOUR);
      return;
    }
    const duration = Math.max(
      15 * 60_000,
      (payload.item.endAt ?? startAt + HOUR) - (payload.item.startAt ?? startAt),
    );
    void commitWorkGesture(payload.item, startAt, startAt + duration);
  }

  /** An item let go on a day's all-day row keeps its time of day (or stays all-day) and moves to that day. */
  function dropOnAllDay(event: React.DragEvent<HTMLDivElement>, day: Date) {
    const payload = dragRef.current;
    if (payload?.type !== "block" || payload.item.startAt === undefined) return;
    event.preventDefault();
    dragRef.current = null;
    setGesturePreview(null);
    moveToDay(payload.item, day);
  }

  function moveToDay(item: CalendarItem, day: Date) {
    const was = new Date(item.startAt!);
    const next = new Date(day);
    next.setHours(was.getHours(), was.getMinutes(), 0, 0);
    if (next.getTime() === item.startAt) return;
    void commitWorkGesture(item, next.getTime(), next.getTime() + ((item.endAt ?? item.startAt!) - item.startAt!));
  }

  function previewDrop(event: React.DragEvent<HTMLDivElement>, day: Date) {
    event.preventDefault();
    const payload = dragRef.current;
    if (!payload) return;
    const startAt = resolveDrop(event, day, payload.grabOffsetMinutes);
    const duration =
      payload.type === "plan"
        ? HOUR
        : Math.max(
            15 * 60_000,
            (payload.item.endAt ?? startAt + HOUR) - (payload.item.startAt ?? startAt),
          );
    setGesturePreview({
      itemId: payload.type === "block" ? payload.item.id : undefined,
      title: payload.item.title,
      startAt,
      endAt: startAt + duration,
      layer: payload.type === "block" ? layerFor(payload.item) : "work",
    });
  }

  function beginResize(
    event: React.PointerEvent<HTMLSpanElement>,
    item: CalendarItem,
    edge: "start" | "end",
  ) {
    if (item.startAt === undefined || item.endAt === undefined || pendingItemIds.has(item.id))
      return;
    event.preventDefault();
    event.stopPropagation();
    const gesture: ResizeGesture = {
      item,
      edge,
      originY: event.clientY,
      startAt: item.startAt,
      endAt: item.endAt,
    };
    setResizeGesture(gesture);
    const resolve = (clientY: number) => {
      const delta =
        Math.round((((clientY - gesture.originY) / HOUR_PX) * 60) / 15) * 15 * 60_000;
      return edge === "start"
        ? { startAt: Math.min(gesture.endAt - 15 * 60_000, gesture.startAt + delta), endAt: gesture.endAt }
        : { startAt: gesture.startAt, endAt: Math.max(gesture.startAt + 15 * 60_000, gesture.endAt + delta) };
    };
    const move = (pointerEvent: PointerEvent) => {
      const next = resolve(pointerEvent.clientY);
      setGesturePreview({
        itemId: item.id,
        title: item.title,
        ...next,
        layer: layerFor(item),
      });
    };
    const up = (pointerEvent: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const next = resolve(pointerEvent.clientY);
      setResizeGesture(null);
      setGesturePreview(null);
      if (next.startAt !== item.startAt || next.endAt !== item.endAt) {
        void commitWorkGesture(item, next.startAt, next.endAt);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }

  // Beside an open work the week narrows to a few days around what was opened,
  // and widens back when the Side closes.
  const openedOn = useRef<number | undefined>(undefined);
  const wideSpan = useRef<number | null>(null);

  function openWork(workId: string) {
    setOpened(null);
    // Work opens in the Side (SHELL.md); its "Open full" goes on to Library.
    taskPeek.close();
    void spectraBus.command("work.open", { workId, surface: "panel" });
  }

  function openItem(item: CalendarItem, from?: HTMLElement) {
    openedOn.current = item.startAt;
    if (item.outside) {
      taskPeek.close();
      showDetails(item, from);
      return;
    }
    // Everything one added, school deadlines and time given to a task open
    // as the task sheet beside the block (CALENDAR.md, "Tasks"); "Open full"
    // there takes it to the Side. Lessons keep their own card.
    if (from && isPeekable(item)) {
      setOpened(null);
      taskPeek.open(item, from);
      return;
    }
    const workId = planWorkId(item);
    if (workId) {
      openWork(workId);
      return;
    }
    taskPeek.close();
    // A school deadline is an item: its card, beside the page.
    const recordId = recordOf(item);
    if (recordId) {
      schoolTask.open(recordId);
      return;
    }
    showDetails(item, from);
  }

  function showDetails(item: CalendarItem, from?: HTMLElement) {
    if (from) setOpened({ item, anchor: from.getBoundingClientRect() });
  }

  function jumpTo(date: Date) {
    const start = startOfLocalDay(date);
    const nextDays = daysAround(start);
    setDays(nextDays);
    setFocusedStart(start);
    scrollWeekRef.current = start;
    void load("replace", nextDays[0]!, endOfLocalDay(nextDays[nextDays.length - 1]!));
  }

  function goToMonth(anchor: number) {
    const monthDays = monthDaysOf(anchor);
    scrollWeekRef.current = null;
    setDays(monthDays);
    setFocusedStart(firstOfMonth(anchor));
    void load("replace", monthDays[0]!, endOfLocalDay(monthDays[monthDays.length - 1]!));
  }

  const shownView: CalendarView = mode === "grid" ? (daySpan === 1 ? "day" : "week") : mode;

  /** Day, Week, Month or Timetable, kept on the day being looked at. */
  function changeView(next: CalendarView) {
    if (next === shownView) return;
    writeViewToAddress(next);
    setStepDir(0);
    setOpened(null);
    const today = startOfLocalDay(Date.now());
    // From a month, the week or day of today when it's in that month; else the month's first.
    const anchor =
      mode === "month"
        ? new Date(today).getMonth() === new Date(focusedStart).getMonth() && new Date(today).getFullYear() === new Date(focusedStart).getFullYear()
          ? today
          : focusedStart
        : shownView === "week" && today >= focusedStart && today < addLocalDays(focusedStart, daySpan)
          ? today
          : focusedStart;
    if (next === "month") {
      setMode("month");
      goToMonth(anchor);
      return;
    }
    if (next === "timetable") {
      setMode("timetable");
      jumpTo(new Date(startOfLocalWeek(anchor)));
      return;
    }
    const span = next === "day" ? 1 : weekSpan;
    if (mode !== "grid") {
      // The grid comes back: it opens again on working hours, at this span.
      openedOnHoursRef.current = false;
      daySpanRef.current = span;
      setDaySpanState(span);
      setMode("grid");
      jumpTo(new Date(span === 7 ? startOfLocalWeek(anchor) : anchor));
      return;
    }
    changeDaySpan(span, anchor);
  }

  /** The previous or next day, week or month. */
  function step(by: -1 | 1) {
    setStepDir(by);
    if (mode === "month") {
      const date = new Date(focusedStart);
      goToMonth(new Date(date.getFullYear(), date.getMonth() + by, 1).getTime());
      return;
    }
    if (mode === "timetable") {
      jumpTo(new Date(addLocalDays(startOfLocalWeek(focusedStart), 7 * by)));
      return;
    }
    jumpTo(new Date(addLocalDays(focusedStart, daySpan * by)));
  }

  function goTo(day: number) {
    setStepDir(day < focusedStart ? -1 : day > focusedStart ? 1 : 0);
    if (mode === "month") goToMonth(day);
    else if (mode === "timetable" || daySpan === 7) jumpTo(new Date(startOfLocalWeek(day)));
    else jumpTo(new Date(day));
  }

  // Taken to a day from elsewhere (Spectra showing what it added): the calendar goes there as it is, in its own view.
  const goToRef = useRef(goTo);
  goToRef.current = goTo;
  useEffect(
    () =>
      still
        ? undefined
        : registerInPageNavigation((detail) => {
            if (detail.route !== "calendar" || !detail.at) return false;
            const day = startOfLocalDay(detail.at);
            if (modeRef.current === "month" || day < focusedStartRef.current || day >= addLocalDays(focusedStartRef.current, daySpanRef.current)) goToRef.current(day);
            return true;
          }),
    [still],
  );

  const showsToday = (() => {
    const today = startOfLocalDay(Date.now());
    if (mode === "month") return days.includes(today) && new Date(today).getMonth() === new Date(focusedStart).getMonth();
    const first = mode === "timetable" ? startOfLocalWeek(focusedStart) : focusedStart;
    return today >= first && today < addLocalDays(first, mode === "timetable" ? 7 : daySpan);
  })();

  function createAt(day: Date, minutes: number | null) {
    taskPeek.close();
    setComposerAt({
      day: localDayKey(day.getTime()) as ComposerPlace["day"],
      time: minutes === null ? undefined : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`,
    });
    setComposerOpen(true);
  }

  const inkOf = useCallback(
    (item: CalendarItem) =>
      item.outside?.ink ?? schoolClassOf(item)?.identity?.ink ?? lessonInkOf(item) ?? CALENDAR_LAYERS.find((layer) => layer.key === layerFor(item))?.color ?? "var(--text-tertiary)",
    [schoolClassOf, lessonInkOf],
  );

  /** Sets how many days show; `around` keeps that day in view, one day in from the left. */
  const changeDaySpan = useCallback((next: number, around?: number) => {
    const span = Math.max(MIN_DAYS, Math.min(MAX_DAYS, next));
    if (span === daySpanRef.current) return;
    setDaySpanState(span);
    const scroller = scrollerRef.current;
    const anchor = around === undefined ? -1 : daysRef.current.indexOf(startOfLocalDay(around));
    const near = anchor >= 0 ? Math.max(0, anchor - (span > 1 && !isPhone() ? 1 : 0)) : daysRef.current.findIndex((day) => day === focusedStartRef.current);
    // A whole week is the week of the day kept in view, never the one before it.
    const weekOf = anchor >= 0 ? anchor : near;
    const monday = span === 7 && weekOf >= 0 ? daysRef.current.indexOf(startOfLocalWeek(daysRef.current[weekOf]!)) : -1;
    const index = monday >= 0 ? monday : near;
    // The resize that follows realigns on the focused day, so it must already be the new one.
    const start = daysRef.current[index];
    if (start !== undefined) {
      focusedStartRef.current = start;
      setFocusedStart(start);
    }
    requestAnimationFrame(() => {
      if (!scroller) return;
      const width = fitDayWidth(scroller, span);
      dayWidthRef.current = width;
      if (index >= 0) scroller.scrollLeft = index * width;
    });
  }, []);

  useEffect(
    () =>
      spectraBus.subscribe("side.open", () => {
        // Only the hours grid narrows; a month or a timetable keeps its shape.
        if (modeRef.current !== "grid") return;
        const open = Boolean(spectraBus.getQuery("side.open"));
        if (open && wideSpan.current === null && daySpanRef.current > BESIDE_SIDE_DAYS) {
          // Narrow around what was opened here; something opened from
          // elsewhere (a thread, a search) keeps today in view when it shows.
          const today = startOfLocalDay(Date.now());
          const first = focusedStartRef.current;
          const todayShows = today >= first && today < addLocalDays(first, daySpanRef.current);
          const around = openedOn.current ?? (todayShows ? today : undefined);
          openedOn.current = undefined;
          // The shell settles first (the rail gives way, a panel may float);
          // then the week keeps every day that still reads, never under three.
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              const scroller = scrollerRef.current;
              if (!scroller || !spectraBus.getQuery("side.open") || wideSpan.current !== null) return;
              const span = Math.max(BESIDE_SIDE_DAYS, Math.min(daySpanRef.current, daysThatFit(scroller.clientWidth)));
              if (span >= daySpanRef.current) return;
              wideSpan.current = daySpanRef.current;
              changeDaySpan(span, around);
            }),
          );
        } else if (!open && wideSpan.current !== null) {
          // Widening keeps today when it was in view, else the day in from the left.
          const today = startOfLocalDay(Date.now());
          const first = focusedStartRef.current;
          const todayShows = today >= first && today < addLocalDays(first, daySpanRef.current);
          changeDaySpan(wideSpan.current, todayShows ? today : addLocalDays(first, daySpanRef.current > 1 ? 1 : 0));
          wideSpan.current = null;
        }
      }),
    [changeDaySpan],
  );

  async function extendDays(direction: "before" | "after") {
    if (loadLockRef.current) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const current = daysRef.current;
    const edge =
      direction === "before"
        ? addLocalDays(current[0]!, -EXTEND_DAYS)
        : addLocalDays(current[current.length - 1]!, 1);
    const incoming = Array.from({ length: EXTEND_DAYS }, (_, index) =>
      addLocalDays(edge, index),
    );
    loadLockRef.current = true;
    const dayWidth = dayWidthRef.current;
    const overflow = current.length + incoming.length - MAX_LOADED_DAYS;
    const trimmed = overflow > 0 ? overflow : 0;
    if (trimmed) {
      daysLeaving = true;
      requestAnimationFrame(() => requestAnimationFrame(() => (daysLeaving = false)));
    }
    setDays((existing) => {
      const next =
        direction === "before" ? [...incoming, ...existing] : [...existing, ...incoming];
      return next.length > MAX_LOADED_DAYS
        ? direction === "before"
          ? next.slice(0, MAX_LOADED_DAYS)
          : next.slice(next.length - MAX_LOADED_DAYS)
        : next;
    });
    try {
      await load(
        "merge",
        incoming[0]!,
        endOfLocalDay(incoming[incoming.length - 1]!),
      );
      ignoreScrollRef.current = true;
      requestAnimationFrame(() => {
        if (direction === "before") scroller.scrollLeft += incoming.length * dayWidth;
        else if (trimmed > 0) scroller.scrollLeft -= trimmed * dayWidth;
        requestAnimationFrame(() => {
          ignoreScrollRef.current = false;
          // A scroll made while the days were added still moves the range named above.
          onScrollerScroll();
        });
      });
    } finally {
      loadLockRef.current = false;
    }
  }

  function onScrollerScroll() {
    if (openedRef.current) setOpened(null);
    const scroller = scrollerRef.current;
    if (!scroller || ignoreScrollRef.current) return;
    const width = dayWidthRef.current || 140;
    const index = Math.max(
      0,
      Math.min(daysRef.current.length - 1, Math.round(scroller.scrollLeft / width)),
    );
    const next = daysRef.current[index];
    // The title and the side follow the day in from the left without holding up the scroll.
    if (next !== undefined && next !== focusedStartRef.current) startTransition(() => setFocusedStart(next));
    if (scroller.scrollLeft < SCROLL_LOAD_PX) void extendDays("before");
    if (scroller.scrollWidth - scroller.scrollLeft - scroller.clientWidth < SCROLL_LOAD_PX)
      void extendDays("after");
  }

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || still) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomAccumRef.current += event.deltaY;
      if (Math.abs(zoomAccumRef.current) < 70) return;
      const direction = zoomAccumRef.current > 0 ? 1 : -1;
      zoomAccumRef.current = 0;
      changeDaySpan(daySpanRef.current + direction);
    };
    scroller.addEventListener("wheel", onWheel, { passive: false });
    const stopPinch = pinchAsWheel(scroller);
    return () => {
      scroller.removeEventListener("wheel", onWheel);
      stopPinch();
    };
  }, [changeDaySpan, error, overview, still, mode]);

  const importCalendar = async (file: File) => {
    const toastId = toast(`Bringing in ${file.name}`);
    try {
      const report = await importCalendarFile(file, timezone, (event) => calendarPost({ action: "createPersonalItem", ...event, plain: true }));
      const parts = [
        report.added ? `Added ${report.added} ${report.added === 1 ? "event" : "events"}.` : "Nothing new to add.",
        report.alreadyThere ? `${report.alreadyThere} already on your calendar.` : "",
        report.failed ? `${report.failed} couldn't be saved: import the file again to add them.` : "",
        report.leftOut ? `${report.leftOut} more left out: import a shorter file for those.` : "",
      ];
      (report.failed ? toast.warning : toast.success)(parts.filter(Boolean).join(" "), { id: toastId });
      if (report.added) void load("merge", visibleRange.from, visibleRange.to, true);
    } catch (nextError) {
      toast.error(describeFailure(nextError, { fallback: "That file couldn't be read. Try an .ics or .csv file." }).message, { id: toastId });
    }
  };

  const exportCalendar = async () => {
    try {
      const count = await exportCalendarFile(timezone);
      toast.success(`Exported ${count} ${count === 1 ? "event" : "events"}.`);
    } catch (nextError) {
      toast.error(describeFailure(nextError, { fallback: "Check your connection, then try exporting again." }).message);
    }
  };

  const commands: BarCommand[] = [
    { id: "add", command: "calendar.add_event", icon: "add", label: "Add", pinned: true, onSelect: () => { setComposerAt(null); setComposerOpen(true); } },
    { id: "import", icon: "upload", label: "Import", onSelect: () => importInputRef.current?.click() },
    { id: "export", icon: "download", label: "Export", onSelect: () => void exportCalendar() },
    {
      id: "refresh",
      icon: "retry",
      label: "Refresh calendar",
      labelPolicy: "never",
      disabled: refreshing,
      onSelect: () => void load("merge", visibleRange.from, visibleRange.to, true),
    },
  ];

  const viewOptions = [
    { value: "day" as const, label: "Day" },
    { value: "week" as const, label: few ? "3 days" : "Week" },
    { value: "month" as const, label: "Month" },
    // The timetable is offered when the school has one (or it was asked for by address).
    ...(lessonsWeek || mode === "timetable" ? [{ value: "timetable" as const, label: "Timetable" }] : []),
  ];
  const monthItems = mode === "month" ? shownItems.filter((item) => item.startAt !== undefined && item.status !== "removed") : [];
  const timetableDays = mode === "timetable" ? Array.from({ length: 7 }, (_, index) => addLocalDays(startOfLocalWeek(focusedStart), index)) : [];
  const timetableItems =
    // Whatever is on in the week, a long event that began before it included.
    mode === "timetable"
      ? shownItems.filter(
          (item) =>
            item.startAt !== undefined &&
            item.startAt < addLocalDays(timetableDays[0]!, 7) &&
            Math.max(item.endAt ?? item.startAt, item.startAt + 1) > timetableDays[0]!,
        )
      : [];
  const sidebarClasses = useMemo(
    () =>
      book.classes
        .filter((cls) => !cls.archived && cls.selected)
        .map((cls) => book.of(cls.providerClassId, cls.title)!)
        .filter((identity) => identity.subject)
        .map((identity) => ({ name: identity.name, ink: identity.ink }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [book],
  );
  // On a phone the strip under it says which day, so the title keeps to the month.
  const title = phone && shownView === "day" ? rangeTitle("month", focusedStart, 1) : slim && !phone ? shortMonths(focusedStart, mode === "month" ? 1 : daySpan) : rangeTitle(mode, mode === "timetable" ? startOfLocalWeek(focusedStart) : focusedStart, daySpan);
  const sidebar = (
    <CalendarSidebar
      focusedStart={mode === "timetable" ? startOfLocalWeek(focusedStart) : mode === "month" ? days[0]! : focusedStart}
      span={mode === "month" ? days.length : mode === "timetable" ? 7 : daySpan}
      busyDays={busyDays}
      onJump={(day) => {
        setCalendarsUp(false);
        goTo(day);
      }}
      picked={picked}
      onPick={pick}
      classes={sidebarClasses}
      layers={layers}
      onSpotlight={setSpotlight}
      feedUrl={(token) => `${window.location.origin}/api/spectra/public/calendar/${token}.ics`}
      hasSchool={hasSchool}
    />
  );

  return (
    <div className="spectra-wave-y relative flex h-full min-h-0 overflow-hidden text-[var(--text-primary)]">
      <div className="cal-page spectra-calendar-page flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-spectra-app-surface="true">
        <div className="cal-head page-title-lane">
          <PageHeader title="Calendar" commands={commands} plan={CALENDAR_BAR_PLAN} barLabel="Calendar commands" />
          {still ? null : <CalendarTabs current="calendar" />}
        </div>

        <div ref={bodyRef} className="cal-body" data-side={still || phone ? "none" : sideOpen ? "open" : "closed"} data-settled={settled || undefined}>
          {still ? null : phone ? (
            <>
              <PhonePanelTab id="calendars" icon="layers" title="Calendars" open={calendarsUp} onOpen={() => setCalendarsUp(true)} />
              <BottomSheet open={calendarsUp} onOpenChange={setCalendarsUp} label="Calendars" tall>
                {sidebar}
              </BottomSheet>
            </>
          ) : (
            <div className="cal-side-shell" aria-hidden={!sideOpen || undefined} inert={!sideOpen || undefined} data-spectra-section="layers">
              {sideOpen ? <PanelResizer target={bodyRef} variable="--cal-side-open" storageKey="spectra.calendar.sideWidth" min={220} max={380} initial={252} label="Resize calendars" /> : null}
              {sidebar}
            </div>
          )}

          <section className="cal-sheet" aria-label={title}>
            <div className="cal-toolbar" data-view={shownView}>
              {still || phone ? null : (
                <IconButton icon="sidebar" size="compact" label={sideOpen ? "Hide calendars" : "Show calendars"} onClick={toggleSide} className="cal-side-toggle" data-open={sideOpen || undefined} />
              )}
              <button type="button" className="cal-today" data-here={showsToday || undefined} onClick={() => goTo(mode === "month" ? firstOfMonth(Date.now()) : startOfLocalDay(Date.now()))}>
                Today
              </button>
              <div className="cal-steps">
                <IconButton icon="chevronLeft" size="compact" label={`Previous ${shownView === "timetable" ? "week" : shownView}`} onClick={() => step(-1)} />
                <IconButton icon="chevronRight" size="compact" label={`Next ${shownView === "timetable" ? "week" : shownView}`} onClick={() => step(1)} />
              </div>
              <div className="cal-title" data-dir={stepDir || undefined}>
                <CalendarDatePicker value={focusedStart} label={title} onChange={(date) => goTo(startOfLocalDay(date))} />
                {lessonsWeek?.label && mode !== "month" ? (
                  <span className="cal-week-chip" title={lessonsWeek.cycleDay ? `Day ${lessonsWeek.cycleDay} of ${lessonsWeek.cycleLength}` : undefined}>
                    {lessonsWeek.label}
                  </span>
                ) : null}
              </div>
              <span className="cal-toolbar-gap" />
              {refreshing ? <span className="cal-refreshing" role="status" aria-label="Updating" /> : null}
              <Segmented value={shownView} onChange={changeView} options={viewOptions} label="View" className="cal-views" />
              <DropdownMenu>
                <DropdownMenuTrigger className="cal-view-menu">
                  {viewOptions.find((option) => option.value === shownView)?.label}
                  <Icon name="chevronDown" size={14} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-[160px]">
                  <DropdownMenuRadioGroup value={shownView} onValueChange={(next) => changeView(next as CalendarView)}>
                    {viewOptions.map((option) => (
                      <DropdownMenuRadioItem key={option.value} value={option.value}>
                        {option.label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {shownView === "day" ? <WeekStrip day={focusedStart} busyDays={busyDays} onPick={goTo} /> : null}
            <CalendarSchoolChanges timeZone={timezone} onOpen={openWork} />
            {continuation && !error ? (
              <div className="cal-more" role="status">
                <span>There&apos;s more in this range.</span>
                <Button variant="secondary" size="sm" disabled={refreshing} onClick={() => load("merge", continuation.from, continuation.to, true, continuation)}>
                  {refreshing ? "Loading…" : "Show it"}
                </Button>
              </div>
            ) : null}

            <div ref={stageRef} className="cal-stage relative min-h-0 min-w-0 flex-1" data-scroll-memory="off" data-view={shownView} data-spotlight={spotlight ? "" : undefined}>
          {error && needsSchool ? (
            <div className="p-4">
              <ProductEmptyState
                icon={School}
                title="Join your school to see your calendar"
                detail="You are signed in, but not part of a school in Spectra yet. Open the invitation your school sent you, or ask a teacher or your school's Spectra administrator to invite you."
                action={
                  <Button variant="primary" size="sm" asChild>
                    <Link href="/join">Open my invitation</Link>
                  </Button>
                }
              />
            </div>
          ) : error ? (
            <div className="p-4">
              <ProductErrorState
                title="Calendar could not be loaded"
                detail={error}
                action={
                  <Button variant="primary" size="sm" onClick={() => load("replace", visibleRange.from, visibleRange.to, true)}>
                    Try again
                  </Button>
                }
              />
            </div>
          ) : mode === "month" ? (
            <div key={`month:${focusedStart}`} className="cal-page-in" data-dir={stepDir || undefined}>
              <MonthGrid
                days={days}
                month={new Date(focusedStart).getMonth()}
                items={monthItems}
                timezone={timezone}
                inkOf={inkOf}
                onOpen={openItem}
                onDetails={(item, from) => {
                  taskPeek.close();
                  showDetails(item, from);
                }}
                onCreateAt={createAt}
                onOpenDay={(day) => {
                  writeViewToAddress("day");
                  openedOnHoursRef.current = false;
                  daySpanRef.current = 1;
                  setDaySpanState(1);
                  setMode("grid");
                  setStepDir(0);
                  jumpTo(new Date(day));
                }}
              />
            </div>
          ) : mode === "timetable" ? (
            <div key={`tt:${timetableDays[0]}`} className="cal-page-in cal-timetable-scroll" data-dir={stepDir || undefined}>
              {overview ? (
                <TimetableGrid
                  days={timetableDays}
                  items={timetableItems}
                  timezone={timezone}
                  inkOf={inkOf}
                  lessonInkOf={lessonInkOf}
                  onOpen={openItem}
                  onDetails={(item, from) => {
                    taskPeek.close();
                    showDetails(item, from);
                  }}
                  onCreateAt={createAt}
                />
              ) : (
                <CalendarWeekGhost span={5} />
              )}
            </div>
          ) : (
            <div ref={scrollerRef} className="spectra-calendar-scroll" onScroll={onScrollerScroll}>
              {/* The week appears with what is in it, never empty first and filled after. */}
              {days.length && overview ? (
                <WeekGrid
                  days={days}
                  caption={MONTH_SHORT.format(new Date(focusedStart))}
                  timezone={timezone}
                  timedItems={timedItems}
                  dayItems={dayItems}
                  gesturePreview={gesturePreview ?? draftPreview}
                  pendingItemIds={pendingItemIds}
                  resizeGesture={Boolean(resizeGesture)}
                  onPreview={previewDrop}
                  onDrop={dropOnDay}
                  onDropAllDay={dropOnAllDay}
                  onCreateAt={createAt}
                  onOpen={openItem}
                  onDetails={(item, from) => {
                    taskPeek.close();
                    showDetails(item, from);
                  }}
                  onRest={(item, element) => (item.outside ? undefined : taskPeek.rest(item, element))}
                  merge={mergeTarget}
                  planOf={planOfDeadline}
                  schoolClassOf={schoolClassOf}
                  lessonInkOf={lessonInkOf}
                  inkOf={inkOf}
                  onPlanDragStart={beginPlanDrag}
                  onBlockDragStart={(item, offset) => {
                    dragRef.current = { type: "block", item, grabOffsetMinutes: offset };
                  }}
                  onBlockDragEnd={() => {
                    dragRef.current = null;
                    setGesturePreview(null);
                  }}
                  onResizeStart={beginResize}
                />
              ) : (
                <CalendarWeekGhost span={daySpan} />
              )}
            </div>
          )}
            </div>
          </section>
        </div>

        <input
          ref={importInputRef}
          type="file"
          accept=".ics,.csv,text/calendar,text/csv"
          className="sr-only"
          tabIndex={-1}
          aria-label="Import a calendar file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void importCalendar(file);
          }}
        />

        <CalendarComposer
          open={composerOpen}
          at={composerAt}
          onDraft={setComposerDraft}
          onClose={() => setComposerOpen(false)}
          places={layers.state?.layers}
          onCreate={async ({ layerId, ...draft }) => {
            await createIn(layerId, draft, timezone);
            setComposerOpen(false);
            void load("merge", visibleRange.from, visibleRange.to, true);
          }}
        />
      </div>

      {taskPeek.peek ? (
        <TaskPeek
          key={taskPeek.peek.item.id}
          anchor={taskPeek.peek.anchor}
          schoolRecordId={planWorkId(taskPeek.peek.item) ? undefined : recordOf(taskPeek.peek.item)}
          // The task is the calendar's entry: a new day or time moves it here as soon as it is saved.
          onSaved={() => void load("merge", visibleRange.from, visibleRange.to, true)}
          resolveWork={() => {
            const item = taskPeek.peek!.item;
            const workId = planWorkId(item);
            const recordId = recordOf(item);
            if (workId) return Promise.resolve(workId);
            if (recordId) return Promise.resolve(null);
            return Promise.resolve(null);
          }}
          onOpenFull={(workId) => {
            taskPeek.close();
            openWork(workId);
          }}
          onPointerEnter={taskPeek.hold}
          onPointerLeave={taskPeek.release}
          onClose={taskPeek.close}
        />
      ) : null}

      <CalendarItemCard
        opened={opened}
        schoolClass={opened ? schoolClassOf(opened.item) : null}
        timezone={timezone}
        onCommit={commit}
        onRemove={removeItem}
        onChangeOutside={changeOutside}
        onRemoveOutside={removeOutside}
        onMerge={mergeBack}
        onPlan={makePlan}
        onClose={() => setOpened(null)}
      />
    </div>
  );
}

const CALENDAR_BAR_PLAN = [{ toMenu: "export" }, { toMenu: "import" }, { toMenu: "refresh" }] as const;

/**
 * A deadline the block of time dragged out of it can be dropped back on: the
 * block goes, and the task is whole again. `accepts` says whether the block
 * being dragged is one of its own.
 */
type MergeTarget = { accepts: () => boolean; onMerge: () => void };

function mergeHandlers(target: MergeTarget, onOver?: (over: boolean) => void) {
  return {
    onDragOver(event: React.DragEvent<HTMLElement>) {
      if (!target.accepts()) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      onOver?.(true);
    },
    onDragLeave() {
      onOver?.(false);
    },
    onDrop(event: React.DragEvent<HTMLElement>) {
      onOver?.(false);
      if (!target.accepts()) return;
      event.preventDefault();
      event.stopPropagation();
      target.onMerge();
    },
  };
}

/** Days scrolled far out of view are let go: their blocks leave without parting, and without measuring each one. */
let daysLeaving = false;

const MONTH_SHORT = new Intl.DateTimeFormat(undefined, { month: "short" });
const WEEKDAY_SHORT = new Intl.DateTimeFormat(undefined, { weekday: "short" });

type WeekGridProps = Omit<Parameters<typeof WeekGridBody>[0], "helpers">;

/*
 * The week redraws only when what it shows changes. Scrolling moves the
 * focused day many times a second, and every handler is a fresh closure on
 * each render of the calendar, so the grid gets steady stand-ins that call
 * the latest ones instead of redrawing all its days for each.
 */
function WeekGrid(props: WeekGridProps) {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const handlers = useMemo(() => {
    const call =
      <K extends keyof WeekGridProps>(key: K) =>
      (...args: unknown[]) =>
        (latest.current[key] as (...inner: unknown[]) => unknown)(...args);
    return {
      onPreview: call("onPreview"),
      onDrop: call("onDrop"),
      onDropAllDay: call("onDropAllDay"),
      onCreateAt: call("onCreateAt"),
      onOpen: call("onOpen"),
      onDetails: call("onDetails"),
      onRest: call("onRest"),
      merge: call("merge"),
      planOf: call("planOf"),
      schoolClassOf: call("schoolClassOf"),
      lessonInkOf: call("lessonInkOf"),
      inkOf: call("inkOf"),
      onPlanDragStart: call("onPlanDragStart"),
      onBlockDragStart: call("onBlockDragStart"),
      onBlockDragEnd: call("onBlockDragEnd"),
      onResizeStart: call("onResizeStart"),
    } as unknown as Pick<WeekGridProps, "onPreview" | "onDrop" | "onDropAllDay" | "onCreateAt" | "onOpen" | "onDetails" | "onRest" | "merge" | "planOf" | "schoolClassOf" | "lessonInkOf" | "inkOf" | "onPlanDragStart" | "onBlockDragStart" | "onBlockDragEnd" | "onResizeStart">;
  }, []);
  // What the item helpers answer changes with the data they read; this token
  // makes the days redraw when those change, not when only the closure does.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const helpers = useMemo(() => ({}), [props.planOf, props.schoolClassOf, props.lessonInkOf, props.inkOf]);
  return <MemoWeekGrid {...props} {...handlers} helpers={helpers} />;
}

const MemoWeekGrid = memo(WeekGridBody);

/** How many rows a day's things without a time take over the hours, the line for the rest included. */
const UNDATED_SHOWN = 4;

function WeekGridBody({
  days,
  caption,
  timezone,
  timedItems,
  dayItems,
  gesturePreview,
  pendingItemIds,
  resizeGesture,
  onPreview,
  onDrop,
  onDropAllDay,
  onOpen,
  onDetails,
  onRest,
  merge,
  planOf,
  schoolClassOf,
  inkOf,
  onPlanDragStart,
  onBlockDragStart,
  onBlockDragEnd,
  onResizeStart,
  onCreateAt,
  helpers,
}: {
  /** Changes when what the item helpers answer does. */
  helpers: object;
  days: number[];
  /** The month in from the left, over the hours. */
  caption: string;
  timezone: string;
  timedItems: CalendarItem[];
  dayItems: CalendarItem[];
  gesturePreview: GesturePreview | null;
  pendingItemIds: Set<string>;
  resizeGesture: boolean;
  onPreview: (event: React.DragEvent<HTMLDivElement>, day: Date) => void;
  onDrop: (event: React.DragEvent<HTMLDivElement>, day: Date) => void;
  onDropAllDay: (event: React.DragEvent<HTMLDivElement>, day: Date) => void;
  /** A right-click on an empty part of a day: a new task there, at the time pressed (null: the day itself). */
  onCreateAt: (day: Date, minutes: number | null) => void;
  onOpen: (item: CalendarItem, from: HTMLElement) => void;
  /** Its details and actions, on a right-click. */
  onDetails: (item: CalendarItem, from: HTMLElement) => void;
  /** The pointer rests on an item (its element), or leaves it (null): a task opens beside it. */
  onRest: (item: CalendarItem, element: HTMLElement | null) => void;
  /** How a deadline takes back the time given to it when that block is dropped on it. */
  merge: (item: CalendarItem) => MergeTarget;
  /** The plan a deadline's task has, which dragging the deadline places. */
  planOf: (item: CalendarItem) => CalendarItem | undefined;
  schoolClassOf: (item: CalendarItem) => DeadlineClass | null;
  lessonInkOf: (item: CalendarItem) => string | undefined;
  /** The colour an item is drawn in: its calendar, its class, or its layer. */
  inkOf: (item: CalendarItem) => string;
  onPlanDragStart: (plan: CalendarItem) => void;
  onBlockDragStart: (item: CalendarItem, grabOffsetMinutes: number) => void;
  onBlockDragEnd: () => void;
  onResizeStart: (
    event: React.PointerEvent<HTMLSpanElement>,
    item: CalendarItem,
    edge: "start" | "end",
  ) => void;
}) {
  // A deadline sits inside a lesson only when both are the same class.
  const book = useClassBook();
  const dayDates = days.map((stamp) => new Date(stamp));
  // The now line moves with the minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const todayShown = days.includes(startOfLocalDay(now));
  /** One full day would push the hours out of sight on all of them, so a day shows its first few until asked. */
  const [allUndated, setAllUndated] = useState(false);
  // Each day's timed blocks, grouped once rather than filtered per day.
  const timedByDay = useMemo(() => {
    const groups = new Map<string, CalendarItem[]>();
    for (const item of timedItems) {
      if (item.startAt === undefined) continue;
      const key = zonedDayKey(item.startAt, timezone);
      const group = groups.get(key);
      if (group) group.push(item);
      else groups.set(key, [item]);
    }
    return groups;
  }, [timedItems, timezone]);
  const hoursHeight = HOURS * HOUR_PX;
  return (
    <article className="spectra-calendar-week" data-spectra-section="grid">
      <div
        className="spectra-calendar-grid"
        style={{ ["--loaded-days" as string]: String(days.length) }}
      >
        <div className="spectra-calendar-gutter spectra-calendar-week-caption">
          {caption}
        </div>
        {dayDates.map((day) => {
          const today = localDayKey(day.getTime()) === zonedDayKey(now, timezone);
          const weekend = day.getDay() === 0 || day.getDay() === 6;
          return (
            <div
              key={day.toISOString()}
              className={cn("spectra-calendar-day-head", today && "is-today")}
              data-weekend={weekend || undefined}
              data-past={day.getTime() < startOfLocalDay(now) || undefined}
            >
              <span>{WEEKDAY_SHORT.format(day)}</span>
              <strong>{day.getDate()}</strong>
            </div>
          );
        })}
        <div className="spectra-calendar-gutter spectra-calendar-allday-label" />
        {dayDates.map((day) => {
          const items = dayItems.filter(
            (item) => item.startAt !== undefined && (item.allDay && item.endAt !== undefined && item.endAt > item.startAt
              ? zonedDayKey(item.startAt, timezone) <= localDayKey(day.getTime()) && zonedDayKey(item.endAt - 1, timezone) >= localDayKey(day.getTime())
              : zonedDayKey(item.startAt, timezone) === localDayKey(day.getTime())),
          );
          const crowded = items.length > UNDATED_SHOWN;
          return (
            <div
              key={`${day.toISOString()}-allday`}
              className="spectra-calendar-allday-cell"
              data-weekend={day.getDay() === 0 || day.getDay() === 6 || undefined}
              data-life-receive
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => onDropAllDay(event, day)}
              onContextMenu={(event) => {
                if (event.defaultPrevented) return;
                event.preventDefault();
                onCreateAt(day, null);
              }}
            >
              {(crowded && !allUndated ? items.slice(0, UNDATED_SHOWN - 1) : items).map((item) => {
                const continues = item.allDay && item.startAt !== undefined && zonedDayKey(item.startAt, timezone) < localDayKey(day.getTime());
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={item.outside ? `${item.title} (${item.outside.layerName})` : item.title}
                    data-layer={item.outside?.layerId ?? layerFor(item)}
                    data-continues={continues || undefined}
                    data-life-launch
                    {...objectAttrs("event", item.id)}
                    onClick={(event) => onOpen(item, event.currentTarget)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      onDetails(item, event.currentTarget);
                    }}
                    onPointerEnter={(event) => onRest(item, event.currentTarget)}
                    onPointerLeave={() => onRest(item, null)}
                    {...mergeHandlers(merge(item))}
                    draggable={isReschedulable(item) && !pendingItemIds.has(item.id)}
                    onDragStart={() => onBlockDragStart(item, 0)}
                    onDragEnd={onBlockDragEnd}
                    className="spectra-calendar-chip"
                    style={{ ["--block-ink" as string]: inkOf(item) }}
                  >
                    {item.outside?.provider ? <Icon name={item.outside.provider === "google" ? "google" : "outlook"} size={11} className="cal-chip-source" /> : null}
                    <span className="truncate">{item.title}</span>
                  </button>
                );
              })}
              {crowded ? (
                <button type="button" className="cal-month-more text-left" aria-expanded={allUndated} onClick={() => setAllUndated((all) => !all)}>
                  {allUndated ? "Show less" : `${items.length - UNDATED_SHOWN + 1} more`}
                </button>
              ) : null}
            </div>
          );
        })}
        <div className="spectra-calendar-gutter relative" style={{ height: hoursHeight }} data-calendar-hours>
          {todayShown ? (
            <span className="cal-now-pill" style={{ top: (minutesOnDay(now, timezone) / 60) * HOUR_PX }} aria-hidden>
              {formatClock(now, timezone)}
            </span>
          ) : null}
          {Array.from({ length: HOURS }, (_, hour) =>
            hour === 0 ? null : (
              <span
                key={hour}
                className="absolute right-2 -translate-y-1/2 text-micro tabular-nums text-[var(--text-tertiary)]"
                style={{ top: hour * HOUR_PX }}
              >
                {hourLabel(hour)}
              </span>
            ),
          )}
        </div>
        {days.map((stamp) => {
          const key = localDayKey(stamp);
          const today = key === zonedDayKey(now, timezone);
          return (
            <DayColumn
              key={`${stamp}-hours`}
              day={stamp}
              columnItems={timedByDay.get(key) ?? NO_ITEMS}
              preview={gesturePreview && zonedDayKey(gesturePreview.startAt, timezone) === key ? gesturePreview : null}
              previewingId={gesturePreview?.itemId}
              nowTop={today ? (minutesOnDay(now, timezone) / 60) * HOUR_PX : null}
              timezone={timezone}
              pendingItemIds={pendingItemIds}
              resizeGesture={resizeGesture}
              book={book}
              helpers={helpers}
              onPreview={onPreview}
              onDrop={onDrop}
              onCreateAt={onCreateAt}
              onOpen={onOpen}
              onDetails={onDetails}
              onRest={onRest}
              merge={merge}
              planOf={planOf}
              schoolClassOf={schoolClassOf}
              inkOf={inkOf}
              onPlanDragStart={onPlanDragStart}
              onBlockDragStart={onBlockDragStart}
              onBlockDragEnd={onBlockDragEnd}
              onResizeStart={onResizeStart}
            />
          );
        })}
      </div>
    </article>
  );
}

const NO_ITEMS: CalendarItem[] = [];

/** One day's hours and what is timed in it; it redraws only when that day's things change. */
const DayColumn = memo(function DayColumn({
  day: stamp,
  columnItems,
  preview,
  previewingId,
  nowTop,
  timezone,
  pendingItemIds,
  resizeGesture,
  book,
  onPreview,
  onDrop,
  onCreateAt,
  onOpen,
  onDetails,
  onRest,
  merge,
  planOf,
  schoolClassOf,
  inkOf,
  onPlanDragStart,
  onBlockDragStart,
  onBlockDragEnd,
  onResizeStart,
}: {
  day: number;
  columnItems: CalendarItem[];
  preview: GesturePreview | null;
  previewingId: string | undefined;
  nowTop: number | null;
  timezone: string;
  pendingItemIds: Set<string>;
  resizeGesture: boolean;
  book: ReturnType<typeof useClassBook>;
  helpers: object;
} & Pick<
  WeekGridProps,
  "onPreview" | "onDrop" | "onCreateAt" | "onOpen" | "onDetails" | "onRest" | "merge" | "planOf" | "schoolClassOf" | "inkOf" | "onPlanDragStart" | "onBlockDragStart" | "onBlockDragEnd" | "onResizeStart"
>) {
  const day = new Date(stamp);
  const hoursHeight = HOURS * HOUR_PX;
  // What is due during a lesson sits inside it, so the lesson keeps its width.
  const held = deadlinesInLessons(columnItems, (deadline, lesson) => {
    const due = schoolClassOf(deadline)?.identity;
    const taught = lesson.classId ? book.of(lesson.classId, lesson.title) : null;
    return Boolean(due && taught) && (due!.name === taught!.name || (due!.code !== undefined && due!.code !== null && due!.code === taught!.code));
  });
  const inLesson = new Map(
    [...held].flatMap(([lessonId, due]) => {
      const lesson = columnItems.find((item) => item.id === lessonId)!;
      return due.map((item, index) => [item.id, { lesson, index, of: due.length }] as const);
    }),
  );
  const lanes = layoutTimedLanes(
    columnItems.filter((item) => !inLesson.has(item.id)).map((item) => ({
      id: item.id,
      start: item.startAt!,
      end: item.startAt! + timedBlockDuration(item),
    })),
  );
  return (
    <div
      onDragOver={(event) => onPreview(event, day)}
      onDrop={(event) => onDrop(event, day)}
      onContextMenu={(event) => {
        // A block's own right-click shows its details.
        if (event.defaultPrevented) return;
        event.preventDefault();
        const top = event.currentTarget.getBoundingClientRect().top;
        const minutes = Math.round((((event.clientY - top) / HOUR_PX) * 60) / 15) * 15;
        onCreateAt(day, Math.max(0, Math.min(HOURS * 60 - 15, minutes)));
      }}
      data-life-receive
      data-today={nowTop !== null || undefined}
      data-weekend={day.getDay() === 0 || day.getDay() === 6 || undefined}
      // Its own stacking context: blocks layer within their day and pass under the hour gutter.
      className="cal-day-column relative isolate border-r border-[var(--border-subtle)] last:border-r-0"
      style={{ height: hoursHeight }}
    >
      {Array.from({ length: HOURS }, (_, hour) => (
        <div
          key={hour}
          className="absolute inset-x-0 border-t border-[color-mix(in_oklab,var(--border-subtle)_60%,transparent)]"
          style={{ top: hour * HOUR_PX }}
        />
      ))}
      {nowTop !== null ? (
        <span
          aria-hidden
          className="spectra-calendar-now pointer-events-none absolute inset-x-0 h-px"
          style={{ top: nowTop }}
        />
      ) : null}
      {preview ? <PreviewBlock preview={preview} timezone={timezone} /> : null}
      {columnItems.map((item) => {
        const plan = resizeGesture ? undefined : planOf(item);
        return (
          <TimedBlock
            key={item.id}
            item={item}
            ink={inkOf(item)}
            lane={lanes.get(inLesson.get(item.id)?.lesson.id ?? item.id) ?? { lane: 0, lanes: 1 }}
            inLesson={inLesson.get(item.id)}
            holds={held.get(item.id)?.length ?? 0}
            timezone={timezone}
            previewing={previewingId === item.id}
            pending={pendingItemIds.has(item.id)}
            canMove={isReschedulable(item) && !pendingItemIds.has(item.id) && !resizeGesture}
            givesTime={Boolean(plan)}
            merge={merge(item)}
            onOpen={(from) => onOpen(item, from)}
            onDetails={(from) => onDetails(item, from)}
            onRest={(element) => onRest(item, element)}
            onDragStart={(offset) => (plan ? onPlanDragStart(plan) : onBlockDragStart(item, offset))}
            onDragEnd={onBlockDragEnd}
            onResizeStart={(event, edge) => onResizeStart(event, item, edge)}
          />
        );
      })}
    </div>
  );
});

function PreviewBlock({
  preview,
  timezone,
}: {
  preview: GesturePreview;
  timezone: string;
}) {
  const layer = CALENDAR_LAYERS.find((candidate) => candidate.key === preview.layer)!;
  const top = (minutesOnDay(preview.startAt, timezone) / 60) * HOUR_PX;
  // A deadline has no length: tall enough for its time and title.
  const height = Math.max(preview.endAt > preview.startAt ? 24 : 44, ((preview.endAt - preview.startAt) / HOUR) * HOUR_PX);
  return (
    <div
      className="pointer-events-none absolute inset-x-1 z-chrome overflow-hidden rounded-lg border-2 border-dashed px-2 py-1.5 text-left shadow-lg"
      style={{
        top,
        height,
        borderColor: layer.color,
        background: `color-mix(in oklab, ${layer.color} 20%, var(--bg-elevated))`,
        color: layer.color,
      }}
    >
      <span className="block text-micro font-bold">
        {preview.endAt > preview.startAt
          ? `${formatTime(preview.startAt, timezone)} – ${formatTime(preview.endAt, timezone)}`
          : `Due ${formatTime(preview.startAt, timezone)}`}
      </span>
      <span className="mt-0.5 block truncate text-micro font-semibold text-[var(--text-primary)]">
        {preview.title}
      </span>
    </div>
  );
}

/** How much of the grid a timed block covers: never less than 30 minutes. */
function timedBlockDuration(item: CalendarItem) {
  return Math.max(30 * 60_000, item.endAt! - item.startAt!);
}

function TimedBlock({
  item,
  ink,
  lane,
  inLesson,
  holds,
  timezone,
  previewing,
  pending,
  canMove,
  givesTime,
  merge,
  onOpen,
  onDetails,
  onRest,
  onDragStart,
  onDragEnd,
  onResizeStart,
}: {
  item: CalendarItem;
  /** Its colour: its calendar's, its class's, or its layer's. */
  ink: string;
  lane: TimedLane;
  /** The lesson a deadline falls in, and its place among what is due there. */
  inLesson?: { lesson: CalendarItem; index: number; of: number };
  /** How many deadlines sit inside this lesson. */
  holds: number;
  timezone: string;
  previewing: boolean;
  pending: boolean;
  canMove: boolean;
  /** A deadline whose plan can be dragged out of it into the week. */
  givesTime: boolean;
  merge: MergeTarget;
  onOpen: (from: HTMLElement) => void;
  onDetails: (from: HTMLElement) => void;
  onRest: (element: HTMLElement | null) => void;
  onDragStart: (grabOffsetMinutes: number) => void;
  onDragEnd: () => void;
  onResizeStart: (
    event: React.PointerEvent<HTMLSpanElement>,
    edge: "start" | "end",
  ) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const placed = !item.id.startsWith("pending:");
  // A new event forms where it was placed; a removed one parts there.
  useLifeArrival(ref, placed ? item.id : undefined, "human");
  useLifeDeparture(ref, () => placed && !daysLeaving, undefined, placed ? item.id : undefined);
  const top = (minutesOnDay(item.startAt!, timezone) / 60) * HOUR_PX;
  const duration = timedBlockDuration(item);
  // A block never runs past midnight: what goes on into the next day (or a source's broken end) stops at the day's foot.
  const height = Math.max(24, Math.min((duration / HOUR) * HOUR_PX, HOURS * HOUR_PX - top));
  // Blocks sharing time sit side by side, so each one stays clickable.
  const laneWidth = 100 / lane.lanes;
  /* A deadline is a moment, so it is a pin: when it is due and what, on one
     line in its class's ink. A short block keeps its title on one line too. */
  const due = isDeadline(item);
  const short = due || height < 40;
  const [merging, setMerging] = useState(false);
  // In a lesson the pin runs along its foot (a short one's right half), sharing the line with the rest due there.
  const place = (() => {
    if (!inLesson) return { top, height: due ? 24 : height, left: `calc(${lane.lane * laneWidth}% + 4px)`, width: `calc(${laneWidth}% - 8px)` };
    const lessonTop = (minutesOnDay(inLesson.lesson.startAt!, timezone) / 60) * HOUR_PX;
    const lessonHeight = Math.max(24, (timedBlockDuration(inLesson.lesson) / HOUR) * HOUR_PX);
    const beside = lessonHeight < 46;
    const pin = beside ? Math.min(20, lessonHeight - 4) : 21;
    const from = beside ? 50 : 0;
    const share = (laneWidth * (100 - from)) / 100 / inLesson.of;
    return {
      top: lessonTop + (beside ? (lessonHeight - pin) / 2 : lessonHeight - pin - 4),
      height: pin,
      left: `calc(${lane.lane * laneWidth + (laneWidth * from) / 100 + share * inLesson.index}% + 11px)`,
      width: `calc(${share}% - 19px)`,
    };
  })();
  return (
    <button
      ref={ref}
      {...mergeHandlers(merge, setMerging)}
      data-merge-target={merging || undefined}
      type="button"
      title={
        due
          ? `Due ${formatTime(item.startAt!, timezone)}: ${item.title}${givesTime ? ". Drag to give it time" : ""}`
          : `${formatTime(item.startAt!, timezone)}${item.endAt ? ` – ${formatTime(item.endAt, timezone)}` : ""}: ${item.title}${item.kind === "scheduled_work_block" ? `. Right-click to change or finish it${item.officialDeadlineItemId ? ", or drop it on its deadline to merge it back" : ""}` : ""}`
      }
      data-life-launch
      {...objectAttrs("event", item.id)}
      draggable={canMove || givesTime}
      onDragStart={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        onDragStart(Math.round((((event.clientY - bounds.top) / HOUR_PX) * 60) / 15) * 15);
      }}
      onDragEnd={onDragEnd}
      onClick={(event) => onOpen(event.currentTarget)}
      onContextMenu={(event) => {
        event.preventDefault();
        onDetails(event.currentTarget);
      }}
      onPointerEnter={(event) => onRest(event.currentTarget)}
      onPointerLeave={() => onRest(null)}
      data-due={due || undefined}
      data-holds={holds || undefined}
      data-layer={item.outside?.layerId ?? layerFor(item)}
      data-outside={item.outside ? "" : undefined}
      data-done={item.status === "completed" || undefined}
      className={cn(
        "spectra-calendar-block group absolute z-chrome overflow-hidden text-left",
        short && "spectra-calendar-block--short",
        inLesson && "spectra-calendar-block--in-lesson",
        previewing && "opacity-25",
        pending && "animate-pulse",
      )}
      style={{
        ...place,
        ["--block-ink" as string]: ink,
      }}
    >
      {canMove && !due ? (
        <span
          role="presentation"
          onPointerDown={(event) => onResizeStart(event, "start")}
          className="absolute inset-x-1 top-0 z-chrome h-2 cursor-ns-resize rounded-t opacity-0 transition-opacity hover:bg-[var(--bg-hover)] group-hover:opacity-100"
        />
      ) : null}
      <BlockFace
        from={formatTime(item.startAt!, timezone)}
        until={item.endAt && !due && !short ? formatTime(item.endAt, timezone) : null}
        title={item.title}
        provider={short ? null : item.outside?.provider}
        mark={item.sourceLocked && !short && !item.outside ? <LockKeyhole className="ml-1 inline size-2.5" /> : null}
      />
      {item.outside?.also.length ? <span className="cal-stack-mark" title={`Also in ${item.outside.also.map((other) => other.layerName).join(", ")}`}>{item.outside.also.length + 1}</span> : null}
      {canMove && !due ? (
        <span
          role="presentation"
          onPointerDown={(event) => onResizeStart(event, "end")}
          className="absolute inset-x-1 bottom-0 z-chrome h-2 cursor-ns-resize rounded-b opacity-0 transition-opacity hover:bg-[var(--bg-hover)] group-hover:opacity-100"
        />
      ) : null}
    </button>
  );
}

