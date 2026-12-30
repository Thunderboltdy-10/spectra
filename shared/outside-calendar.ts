import { calendarLocalTimeToEpoch } from "./calendar-time";
import { piecesBetween, withoutElements, withoutLineEnds, withoutTags } from "./markup";

/*
 * Outside calendars (docs/workspace/04-calendar-tasks.md, "Keeping outside
 * calendars current"): reading a calendar link (.ics), expanding a repeating
 * series into its occurrences for the range on screen, and stacking the same
 * event seen in two calendars. Pure, shared by the browser and the server so
 * both always agree on what a week holds.
 *
 * Times: a timed event is epoch ms; an all-day event starts at UTC midnight of
 * its first day and ends at UTC midnight after its last, so it never shifts a
 * day in any time zone.
 */

const DAY_MS = 86_400_000;
/** Occurrences one series may produce in a range; a runaway rule stops here. */
const MAX_OCCURRENCES = 1_500;

export type OutsideEvent = {
  providerId: string;
  /** The iCalendar UID both Google and Outlook expose: how one event is matched across calendars. */
  icalUid?: string;
  title: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  timezone?: string;
  location?: string;
  description?: string;
  status?: "confirmed" | "tentative" | "cancelled";
  /** RRULE text, for a series kept once. */
  rule?: string;
  /** Dates (epoch ms of the original start) a series skips. */
  exdates?: number[];
  /** For a changed occurrence: its series and the original start it replaces. */
  seriesId?: string;
  originalStartAt?: number;
  version?: string;
};

export type Occurrence = OutsideEvent & { occurrenceKey: string };

// ----------------------------------------------------------------- reading .ics

function unescapeText(value: string) {
  return value.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();
}

type Property = { name: string; params: Record<string, string>; value: string };

function properties(block: string): Property[] {
  const out: Property[] = [];
  for (const line of block.split(/\r?\n/)) {
    const colon = findValueColon(line);
    if (colon < 0) continue;
    const [name, ...rawParams] = line.slice(0, colon).split(";");
    const params: Record<string, string> = {};
    for (const param of rawParams) {
      const eq = param.indexOf("=");
      if (eq > 0) params[param.slice(0, eq).toUpperCase()] = param.slice(eq + 1).replace(/^"|"$/g, "");
    }
    out.push({ name: name!.toUpperCase(), params, value: line.slice(colon + 1) });
  }
  return out;
}

/** The colon that starts the value, skipping colons inside quoted parameters (TZID="America/New_York:x"). */
function findValueColon(line: string) {
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) return i;
  }
  return -1;
}

/** Windows zone names some calendars send, mapped to IANA. */
const WINDOWS_ZONES: Record<string, string> = {
  "GMT Standard Time": "Europe/London",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest",
  "E. Europe Standard Time": "Europe/Bucharest",
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "Pacific Standard Time": "America/Los_Angeles",
  "China Standard Time": "Asia/Shanghai",
  "Singapore Standard Time": "Asia/Singapore",
  "Tokyo Standard Time": "Asia/Tokyo",
  "India Standard Time": "Asia/Kolkata",
  "AUS Eastern Standard Time": "Australia/Sydney",
  UTC: "UTC",
};

export function ianaZone(zone: string | undefined) {
  if (!zone) return undefined;
  const name = WINDOWS_ZONES[zone] ?? zone;
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return name;
  } catch {
    return undefined;
  }
}

/** One iCalendar date or date-time as epoch ms; all-day dates at UTC midnight. */
export function icsTime(value: string, zone?: string, fallbackZone = "UTC"): { at: number; allDay: boolean } | undefined {
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(value.trim());
  if (date) return { at: Date.UTC(+date[1]!, +date[2]! - 1, +date[3]!), allDay: true };
  const time = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(value.trim());
  if (!time) return undefined;
  const [, y, mo, d, h, mi, s = "00", z] = time;
  if (z) return { at: Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s), allDay: false };
  const tz = ianaZone(zone) ?? fallbackZone;
  try {
    return { at: calendarLocalTimeToEpoch(`${y}-${mo}-${d}T${h}:${mi}:${s}`, tz, "earlier"), allDay: false };
  } catch {
    return undefined;
  }
}

/** ISO 8601 duration ("PT1H30M", "P1D") in ms. */
function durationMs(value: string) {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!match) return undefined;
  const [, sign, w, d, h, m, s] = match;
  const ms = ((+(w ?? 0) * 7 + +(d ?? 0)) * 24 * 3600 + +(h ?? 0) * 3600 + +(m ?? 0) * 60 + +(s ?? 0)) * 1000;
  return sign === "-" ? -ms : ms;
}

const clip = (value: string | undefined, max: number) => (value ? value.slice(0, max) : undefined);

/** Every event of a calendar link. Series stay series; changed occurrences point at theirs. */
export function parseIcs(source: string, options: { fallbackZone?: string; limit?: number } = {}): { events: OutsideEvent[]; name?: string; truncated: boolean } {
  const unfolded = source.replace(/\r?\n[ \t]/g, "");
  const name = /^X-WR-CALNAME:(.*)$/im.exec(unfolded)?.[1]?.trim();
  const calendarZone = ianaZone(/^X-WR-TIMEZONE:(.*)$/im.exec(unfolded)?.[1]?.trim()) ?? options.fallbackZone ?? "UTC";
  const blocks = piecesBetween(unfolded, "BEGIN:VEVENT", "END:VEVENT");
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const events: OutsideEvent[] = [];
  for (const block of blocks) {
    if (events.length >= limit) return { events, name: clip(name, 200), truncated: true };
    const props = properties(block);
    const one = (key: string) => props.find((prop) => prop.name === key);
    const start = one("DTSTART");
    if (!start) continue;
    const zone = start.params.TZID ?? calendarZone;
    const begin = icsTime(start.value, start.params.VALUE === "DATE" ? undefined : zone, calendarZone);
    if (!begin) continue;
    const allDay = begin.allDay || start.params.VALUE === "DATE";
    const endProp = one("DTEND");
    const end = endProp ? icsTime(endProp.value, endProp.params.TZID ?? zone, calendarZone) : undefined;
    const duration = one("DURATION") ? durationMs(one("DURATION")!.value) : undefined;
    const endAt = end?.at ?? begin.at + (duration ?? (allDay ? DAY_MS : 0));
    const uid = one("UID")?.value.trim();
    const recurrenceId = one("RECURRENCE-ID");
    const original = recurrenceId ? icsTime(recurrenceId.value, recurrenceId.params.TZID ?? zone, calendarZone) : undefined;
    const status = one("STATUS")?.value.trim().toLowerCase();
    const exdates: number[] = [];
    for (const prop of props.filter((entry) => entry.name === "EXDATE"))
      for (const part of prop.value.split(",")) {
        const at = icsTime(part, prop.params.TZID ?? zone, calendarZone)?.at;
        if (at !== undefined) exdates.push(at);
      }
    const rule = one("RRULE")?.value.trim();
    const providerId = uid ? (original ? `${uid}@${original.at}` : uid) : `ics:${begin.at}:${one("SUMMARY")?.value ?? ""}`;
    events.push({
      providerId: providerId.slice(0, 300),
      ...(uid ? { icalUid: uid.slice(0, 300) } : {}),
      title: clip(unescapeText(one("SUMMARY")?.value ?? ""), 300) || "Busy",
      startAt: begin.at,
      endAt: Math.max(endAt, begin.at),
      allDay,
      ...(allDay ? {} : { timezone: ianaZone(zone) ?? calendarZone }),
      ...(one("LOCATION")?.value ? { location: clip(unescapeText(one("LOCATION")!.value), 300) } : {}),
      ...(one("DESCRIPTION")?.value ? { description: cleanDescription(unescapeText(one("DESCRIPTION")!.value)) } : {}),
      ...(status === "cancelled" || status === "tentative" || status === "confirmed" ? { status } : {}),
      ...(rule && !original ? { rule: rule.slice(0, 500) } : {}),
      ...(exdates.length ? { exdates: exdates.slice(0, 400) } : {}),
      ...(original && uid ? { seriesId: uid.slice(0, 300), originalStartAt: original.at } : {}),
      ...(one("SEQUENCE") || one("LAST-MODIFIED") ? { version: `${one("SEQUENCE")?.value ?? ""}:${one("LAST-MODIFIED")?.value ?? ""}` } : {}),
    });
  }
  return { events, name: clip(name, 200), truncated: false };
}

/** A description kept short and plain: no markup, no tracking links' noise. */
export function cleanDescription(value: string, max = 1_200) {
  const plain = withoutLineEnds(withoutTags(withoutElements(value, ["script", "style"])
    .replace(/<br\s{0,9}\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n"))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">"))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
}

// ------------------------------------------------------------ repeating series

const WEEKDAYS: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

type Rule = {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count?: number;
  until?: number;
  byDay: Array<{ day: number; nth?: number }>;
  byMonthDay: number[];
  byMonth: number[];
};

export function parseRule(text: string): Rule | undefined {
  const parts = Object.fromEntries(
    text.replace(/^RRULE:/i, "").split(";").map((part) => part.split("=", 2)).filter((entry) => entry[0] && entry[1]).map(([k, v]) => [k!.toUpperCase(), v!.toUpperCase()]),
  );
  const freq = parts.FREQ;
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") return undefined;
  const until = parts.UNTIL ? icsTime(parts.UNTIL)?.at : undefined;
  return {
    freq,
    interval: Math.max(1, Number(parts.INTERVAL) || 1),
    ...(parts.COUNT ? { count: Math.max(1, Number(parts.COUNT) || 1) } : {}),
    ...(until !== undefined ? { until: parts.UNTIL!.length === 8 ? until + DAY_MS - 1 : until } : {}),
    byDay: (parts.BYDAY ?? "").split(",").filter(Boolean).flatMap((token) => {
      const match = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(token);
      return match ? [{ day: WEEKDAYS[match[2]!]!, ...(match[1] ? { nth: Number(match[1]) } : {}) }] : [];
    }),
    byMonthDay: (parts.BYMONTHDAY ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n !== 0),
    byMonth: (parts.BYMONTH ?? "").split(",").map(Number).filter((n) => n >= 1 && n <= 12),
  };
}

type Civil = { y: number; m: number; d: number; h: number; mi: number; s: number };

function civilOf(at: number, zone: string | undefined): Civil {
  if (!zone) {
    const date = new Date(at);
    return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate(), h: date.getUTCHours(), mi: date.getUTCMinutes(), s: date.getUTCSeconds() };
  }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return { y: +parts.year!, m: +parts.month!, d: +parts.day!, h: +parts.hour!, mi: +parts.minute!, s: +parts.second! };
}

const pad = (n: number) => String(n).padStart(2, "0");

function epochOf(day: number, civil: Civil, zone: string | undefined) {
  const date = new Date(day);
  if (!zone) return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), civil.h, civil.mi, civil.s);
  try {
    return calendarLocalTimeToEpoch(`${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(civil.h)}:${pad(civil.mi)}:${pad(civil.s)}`, zone, "earlier");
  } catch {
    // A time skipped by a clock change moves an hour later, as calendars do.
    return calendarLocalTimeToEpoch(`${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad((civil.h + 1) % 24)}:${pad(civil.mi)}:00`, zone, "earlier");
  }
}

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The candidate days (UTC midnight of the civil date) of one period of the rule. */
function periodDays(rule: Rule, first: Civil, periodStart: number): number[] {
  const start = new Date(periodStart);
  const y = start.getUTCFullYear();
  const m = start.getUTCMonth() + 1;
  if (rule.freq === "DAILY") return [periodStart];
  if (rule.freq === "WEEKLY") {
    const days = rule.byDay.length ? rule.byDay.map((entry) => entry.day) : [new Date(Date.UTC(first.y, first.m - 1, first.d)).getUTCDay()];
    // Weeks start on Monday.
    return [...new Set(days)].map((day) => periodStart + ((day + 6) % 7) * DAY_MS).sort((a, b) => a - b);
  }
  const monthDays = (year: number, month: number) => {
    const total = daysInMonth(year, month);
    const out: number[] = [];
    if (rule.byMonthDay.length) {
      for (const n of rule.byMonthDay) {
        const day = n > 0 ? n : total + n + 1;
        if (day >= 1 && day <= total) out.push(Date.UTC(year, month - 1, day));
      }
    } else if (rule.byDay.length) {
      for (const entry of rule.byDay) {
        const matches: number[] = [];
        for (let day = 1; day <= total; day += 1) if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() === entry.day) matches.push(Date.UTC(year, month - 1, day));
        if (entry.nth === undefined) out.push(...matches);
        else {
          const pick = entry.nth > 0 ? matches[entry.nth - 1] : matches[matches.length + entry.nth];
          if (pick !== undefined) out.push(pick);
        }
      }
    } else if (first.d <= total) out.push(Date.UTC(year, month - 1, first.d));
    return out;
  };
  if (rule.freq === "MONTHLY") return monthDays(y, m).sort((a, b) => a - b);
  const months = rule.byMonth.length ? rule.byMonth : [first.m];
  return months.flatMap((month) => (rule.byDay.length || rule.byMonthDay.length ? monthDays(y, month) : first.d <= daysInMonth(y, month) ? [Date.UTC(y, month - 1, first.d)] : [])).sort((a, b) => a - b);
}

function nextPeriod(rule: Rule, periodStart: number) {
  const date = new Date(periodStart);
  if (rule.freq === "DAILY") return periodStart + rule.interval * DAY_MS;
  if (rule.freq === "WEEKLY") return periodStart + rule.interval * 7 * DAY_MS;
  if (rule.freq === "MONTHLY") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + rule.interval, 1);
  return Date.UTC(date.getUTCFullYear() + rule.interval, 0, 1);
}

/**
 * The occurrences of events between `from` and `to`. A series is expanded in
 * its own time zone (daylight saving never moves a 9:00 meeting); a changed
 * occurrence replaces the one it names; a cancelled one hides it.
 */
export function expandOccurrences(events: readonly OutsideEvent[], from: number, to: number): Occurrence[] {
  const out: Occurrence[] = [];
  const overrides = new Map<string, OutsideEvent>();
  for (const event of events) if (event.seriesId && event.originalStartAt !== undefined) overrides.set(`${event.seriesId}@${event.originalStartAt}`, event);
  const push = (event: OutsideEvent, key: string) => {
    if (event.status === "cancelled") return;
    if (event.endAt > from && event.startAt < to) out.push({ ...event, occurrenceKey: key });
    else if (event.endAt === event.startAt && event.startAt >= from && event.startAt < to) out.push({ ...event, occurrenceKey: key });
  };
  for (const event of events) {
    if (event.seriesId && event.originalStartAt !== undefined) {
      push(event, `${event.seriesId}@${event.originalStartAt}`);
      continue;
    }
    const rule = event.rule ? parseRule(event.rule) : undefined;
    if (!rule) {
      push(event, event.providerId);
      continue;
    }
    const zone = event.allDay ? undefined : event.timezone;
    const length = event.endAt - event.startAt;
    const first = civilOf(event.startAt, zone);
    const firstDay = Date.UTC(first.y, first.m - 1, first.d);
    const skip = new Set(event.exdates ?? []);
    let periodStart =
      rule.freq === "WEEKLY" ? firstDay - ((new Date(firstDay).getUTCDay() + 6) % 7) * DAY_MS
      : rule.freq === "MONTHLY" ? Date.UTC(first.y, first.m - 1, 1)
      : rule.freq === "YEARLY" ? Date.UTC(first.y, 0, 1)
      : firstDay;
    let made = 0;
    let produced = 0;
    for (let guard = 0; guard < 5_000; guard += 1) {
      let done = false;
      for (const day of periodDays(rule, first, periodStart)) {
        if (day < firstDay) continue;
        const at = epochOf(day, first, zone);
        if (rule.until !== undefined && at > rule.until) {
          done = true;
          break;
        }
        made += 1;
        if (rule.count !== undefined && made > rule.count) {
          done = true;
          break;
        }
        if (at >= to) {
          done = true;
          break;
        }
        if (skip.has(at)) continue;
        const override = overrides.get(`${event.providerId}@${at}`) ?? (event.icalUid ? overrides.get(`${event.icalUid}@${at}`) : undefined);
        if (override) continue; // drawn from its own row above
        if (at + length > from) {
          push({ ...event, startAt: at, endAt: at + length }, `${event.providerId}@${at}`);
          produced += 1;
          if (produced >= MAX_OCCURRENCES) done = true;
        }
      }
      if (done) break;
      periodStart = nextPeriod(rule, periodStart);
      if (periodStart > to + 31 * DAY_MS && rule.count === undefined) break;
    }
  }
  return out.sort((a, b) => a.startAt - b.startAt);
}

// ------------------------------------------------------------- the same event twice

export type Stackable = { key: string; layerId: string; icalUid?: string; title: string; startAt: number; endAt: number };

/**
 * Events that are the same thing in two calendars, matched by their shared
 * iCalendar id or by the same title, start and end. Each group keeps its first
 * member as the one shown; nothing is ever dropped.
 */
export function stackDuplicates<T extends Stackable>(items: readonly T[]): Array<{ shown: T; also: T[] }> {
  const groups = new Map<string, { shown: T; also: T[] }>();
  const order: Array<{ shown: T; also: T[] }> = [];
  for (const item of items) {
    const keys = [
      item.icalUid ? `uid:${item.icalUid}:${item.startAt}` : undefined,
      `same:${item.title.trim().toLowerCase()}:${item.startAt}:${item.endAt}`,
    ].filter((key): key is string => Boolean(key));
    const found = keys.map((key) => groups.get(key)).find(Boolean);
    if (found && found.shown.layerId !== item.layerId && !found.also.some((other) => other.layerId === item.layerId)) {
      found.also.push(item);
      for (const key of keys) groups.set(key, found);
      continue;
    }
    const group = { shown: item, also: [] as T[] };
    order.push(group);
    for (const key of keys) if (!groups.has(key)) groups.set(key, group);
  }
  return order;
}

// ------------------------------------------------------------- writing .ics

export type FeedEvent = { id: string; title: string; startAt: number; endAt: number; allDay: boolean; location?: string; notes?: string; updatedAt: number };

const icsText = (value: string) => value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsStamp = (at: number) => new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsDate = (at: number) => new Date(at).toISOString().slice(0, 10).replace(/-/g, "");

/** Lines past 75 octets continue on the next line after a space (RFC 5545 §3.1). */
function fold(line: string) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const width = new TextEncoder().encode(char).length;
    if (size + width > (out.length ? 74 : 75)) {
      out.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += width;
  }
  out.push(current);
  return out.join("\r\n ");
}

/** A person's Spectra events as a calendar another app can subscribe to. */
export function writeIcs(name: string, events: readonly FeedEvent[], now = Date.now()) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Spectra//Calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsText(name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT1H"];
  for (const event of events) {
    lines.push("BEGIN:VEVENT", `UID:${event.id}@spectra.ink`, `DTSTAMP:${icsStamp(event.updatedAt || now)}`, `SUMMARY:${icsText(event.title)}`);
    if (event.allDay) {
      const end = Math.max(event.endAt, event.startAt + DAY_MS);
      lines.push(`DTSTART;VALUE=DATE:${icsDate(event.startAt)}`, `DTEND;VALUE=DATE:${icsDate(end)}`);
    } else {
      lines.push(`DTSTART:${icsStamp(event.startAt)}`, `DTEND:${icsStamp(Math.max(event.endAt, event.startAt))}`);
    }
    if (event.location) lines.push(`LOCATION:${icsText(event.location)}`);
    if (event.notes) lines.push(`DESCRIPTION:${icsText(event.notes.slice(0, 1_000))}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
