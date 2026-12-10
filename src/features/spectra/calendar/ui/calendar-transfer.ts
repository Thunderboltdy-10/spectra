import { downloadDocumentText } from "@/features/spectra/components/artifact-studio-file-utils";
import { exportTimetableIcs, importTimetableFile } from "@/features/spectra/timetable/io";
import { expandTimetableEvents, type TimetableEvent } from "@/features/spectra/timetable/model";
import { fetchCalendarOverview, mergeCalendarPages } from "../data/overview-client";
import type { CalendarItem } from "../domain/model";

const DAY = 24 * 60 * 60 * 1_000;
/** A repeating event becomes its next year of days, and a file can't flood the calendar. */
const IMPORT_AHEAD_DAYS = 365;
const MOST_IMPORTED = 400;
const AT_ONCE = 4;

/** Same name and times: the same event, whoever wrote its notes. */
const slotKey = (title: string, startAt: number, endAt: number) => `${title.trim().toLowerCase()}|${startAt}|${endAt}`;
/** A file's own copies of an event are only the same when nothing about them differs. */
const fullKey = (slot: string, location = "", notes = "") => `${slot}|${location.trim()}|${notes.trim()}`;
/** A calendar is read in rounds of pages; past this many the range is far bigger than any person's. */
const MOST_ROUNDS = 12;

/** Every item in the range, following the read past its first batch of pages. */
async function readWholeRange(from: number, to: number) {
  let { overview, continuation } = await fetchCalendarOverview(from, to, { maxPages: 16 });
  for (let round = 1; continuation && round < MOST_ROUNDS; round += 1) {
    const next = await fetchCalendarOverview(from, to, { maxPages: 16, continuation });
    overview = mergeCalendarPages(overview, next.overview);
    continuation = next.continuation;
  }
  return overview.items;
}

/**
 * An .ics or .csv file onto the calendar. What is already there is left alone, so
 * bringing in the same file twice changes nothing; an event that couldn't be saved
 * doesn't stop the rest, and importing the file again adds only what's missing.
 */
export async function importCalendarFile(
  file: File,
  timezone: string,
  create: (event: { title: string; notes?: string; startAt: number; endAt: number; allDay: boolean; timezone: string }) => Promise<unknown>,
) {
  const report = await importTimetableFile(file, "imported", { timezone });
  const from = Date.now() - 365 * DAY;
  const to = Date.now() + IMPORT_AHEAD_DAYS * DAY;
  const occurrences = expandTimetableEvents(report.events, new Date(from), new Date(to), timezone);
  // How many of each event the calendar holds: two real meetings at one time
  // in the file stay two, and only the ones beyond what's there are added.
  const there = new Map<string, number>();
  for (const item of await readWholeRange(from, to)) {
    if (!item.startAt || item.status === "removed" || item.status === "cancelled") continue;
    const key = slotKey(item.title, item.startAt, item.endAt ?? item.startAt);
    there.set(key, (there.get(key) ?? 0) + 1);
  }
  const seen = new Set<string>();
  let alreadyThere = 0;
  const fresh = occurrences.flatMap((occurrence) => {
    const startAt = new Date(occurrence.start).getTime();
    const endAt = new Date(occurrence.end).getTime();
    if (!Number.isFinite(startAt) || !Number.isFinite(endAt)) return [];
    const slot = slotKey(occurrence.title, startAt, endAt);
    const whole = fullKey(slot, occurrence.location, occurrence.notes);
    if (seen.has(whole)) return [];
    seen.add(whole);
    const left = there.get(slot) ?? 0;
    if (left > 0) {
      there.set(slot, left - 1);
      alreadyThere += 1;
      return [];
    }
    return [{ occurrence, startAt, endAt }];
  });
  const chosen = fresh.slice(0, MOST_IMPORTED);
  let added = 0;
  let failed = 0;
  let firstFailure: unknown;
  for (let index = 0; index < chosen.length; index += AT_ONCE) {
    await Promise.all(
      chosen.slice(index, index + AT_ONCE).map(async ({ occurrence, startAt, endAt }) => {
        const notes = [occurrence.location, occurrence.notes].filter(Boolean).join("\n");
        try {
          await create({
            title: occurrence.title,
            ...(notes ? { notes } : {}),
            startAt,
            endAt,
            allDay: occurrence.allDay,
            timezone: occurrence.timezone || timezone,
          });
          added += 1;
        } catch (error) {
          failed += 1;
          firstFailure ??= error;
        }
      }),
    );
  }
  if (failed && !added) throw firstFailure;
  return { added, failed, alreadyThere, leftOut: fresh.length - chosen.length, warnings: report.warnings };
}

function asEvent(item: CalendarItem, timezone: string): TimetableEvent[] {
  if (!item.startAt || item.status === "removed" || item.status === "cancelled") return [];
  return [
    {
      id: item.id,
      layerId: "calendar",
      title: item.title,
      start: new Date(item.startAt).toISOString(),
      end: new Date(item.endAt ?? item.startAt).toISOString(),
      allDay: item.allDay,
      timezone: item.timezone || timezone,
      ...(item.location ? { location: item.location } : {}),
      ...(item.notes ? { notes: item.notes } : {}),
    },
  ];
}

/** The last three months and the coming year, as a file other calendars can open. */
export async function exportCalendarFile(timezone: string) {
  const items = await readWholeRange(Date.now() - 90 * DAY, Date.now() + 365 * DAY);
  const events = items.flatMap((item) => asEvent(item, timezone));
  downloadDocumentText("spectra-calendar.ics", "text/calendar", exportTimetableIcs(events, "Spectra calendar"));
  return events.length;
}
