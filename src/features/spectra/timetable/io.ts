import { piecesBetween } from "../../../../shared/markup";
import { inputToIso, localDateInput, type TimetableEvent } from "./model";

export type TimetableImportReport = {
  events: TimetableEvent[];
  imported: number;
  skipped: number;
  warnings: string[];
  originalName: string;
};

function unquote(value: string) {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replaceAll('""', '"');
  }
  return trimmed;
}

function csvRows(source: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]!;
    if (character === '"') {
      if (quoted && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = !quoted;
    } else if (character === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += character;
  }
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function parseIcsDate(value: string, timezone?: string) {
  const clean = value.trim();
  if (/^\d{8}$/.test(clean)) {
    return new Date(
      inputToIso(
        `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}T00:00:00`,
        timezone,
      ),
    );
  }
  const match = clean.match(
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/,
  );
  if (!match) return new Date(clean);
  const [, year, month, day, hour, minute, second, utc] = match;
  const normalized = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
  return new Date(utc ? `${normalized}Z` : inputToIso(normalized, timezone));
}

/** iCalendar's text escapes (RFC 5545 3.3.11): \\n is a new line, \\, \\; \\\\ the character itself. */
function unescapeIcs(value: string) {
  return value.replace(/\\([\\;,nN])/g, (_, character: string) => (character === "n" || character === "N" ? "\n" : character));
}

/** An iCalendar DURATION (P1DT2H30M) in milliseconds, or null when it isn't one. */
function icsDuration(value: string) {
  const match = value.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!match || value.trim().length <= 2) return null;
  const [, sign, weeks, days, hours, minutes, seconds] = match;
  const total =
    ((Number(weeks ?? 0) * 7 + Number(days ?? 0)) * 24 * 3600 + Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0)) * 1000;
  return sign === "-" ? -total : total;
}

type IcsLine = { name: string; params: string; value: string };

const tzidOf = (line: IcsLine | undefined) => line?.params.match(/TZID=([^;:]+)/i)?.[1]?.replace(/^"|"$/g, "");

/** Every date a property lists, across all its lines (EXDATE and RDATE may repeat). */
function icsDates(lines: IcsLine[], fallbackTimezone?: string) {
  return lines.flatMap((line) =>
    line.value
      .split(",")
      // A period (start/end) counts from its start.
      .map((value) => parseIcsDate(value.split("/")[0]!, tzidOf(line) || fallbackTimezone))
      .filter((date) => !Number.isNaN(date.getTime())),
  );
}

function readIcs(source: string, fileName: string, layerId: string, calendarTimezone?: string): TimetableImportReport {
  const unfolded = source.replace(/\r?\n[ \t]/g, "");
  const blocks = piecesBetween(unfolded, "BEGIN:VEVENT", "END:VEVENT");
  const warnings: string[] = [];
  const events: TimetableEvent[] = [];
  /* A moved or cancelled occurrence of a repeating event comes as its own
     VEVENT with the series' UID and a RECURRENCE-ID: the series skips that
     date, and the moved one stands alone. */
  const replaced = new Map<string, string[]>();
  let cancelled = 0;
  blocks.forEach((block, index) => {
    const lines: IcsLine[] = block.split(/\r?\n/).flatMap((line) => {
      const separator = line.indexOf(":");
      if (separator < 0) return [];
      const head = line.slice(0, separator);
      const cut = head.indexOf(";");
      return [{ name: (cut < 0 ? head : head.slice(0, cut)).toUpperCase(), params: cut < 0 ? "" : head.slice(cut + 1), value: line.slice(separator + 1) }];
    });
    const first = (name: string) => lines.find((line) => line.name === name);
    const all = (name: string) => lines.filter((line) => line.name === name);
    const text = (name: string) => {
      const line = first(name);
      return line ? unescapeIcs(line.value) : undefined;
    };
    const uid = first("UID")?.value.trim();
    const startLine = first("DTSTART");
    const recurrenceIdLine = first("RECURRENCE-ID");
    const startTimezone = tzidOf(startLine) || (startLine && /Z\s*$/.test(startLine.value) ? undefined : calendarTimezone);
    if (recurrenceIdLine && uid) {
      const original = parseIcsDate(recurrenceIdLine.value, tzidOf(recurrenceIdLine) || startTimezone);
      if (!Number.isNaN(original.getTime())) replaced.set(uid, [...(replaced.get(uid) ?? []), original.toISOString()]);
    }
    if (first("STATUS")?.value.trim().toUpperCase() === "CANCELLED") {
      cancelled += 1;
      return;
    }
    if (!startLine) {
      warnings.push(`Event ${index + 1} has no start and was skipped.`);
      return;
    }
    const allDay = /VALUE=DATE(?!-)/i.test(startLine.params) || /^\d{8}$/.test(startLine.value.trim());
    const start = parseIcsDate(startLine.value, startTimezone);
    const endLine = first("DTEND");
    const duration = first("DURATION");
    const lasting = duration ? icsDuration(duration.value) : null;
    const end = endLine
      ? parseIcsDate(endLine.value, tzidOf(endLine) || startTimezone)
      : lasting !== null && lasting > 0
        ? new Date(start.getTime() + lasting)
        : new Date(start.getTime() + (allDay ? 86_400_000 : 3_600_000));
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      warnings.push(`Event ${index + 1} has an invalid date and was skipped.`);
      return;
    }
    const safeEnd = end.getTime() > start.getTime() ? end : new Date(start.getTime() + 1_800_000);
    const id = `ics-${uid || `${Date.now().toString(36)}-${index}`}${recurrenceIdLine ? `-${recurrenceIdLine.value.trim()}` : ""}`;
    const rule = recurrenceIdLine ? undefined : first("RRULE")?.value;
    const exceptions = rule ? icsDates(all("EXDATE"), startTimezone).map((date) => date.toISOString()) : [];
    const location = text("LOCATION");
    const notes = text("DESCRIPTION");
    const event: TimetableEvent = {
      id,
      layerId,
      title: (text("SUMMARY")?.trim() || "Imported event").slice(0, 300),
      start: start.toISOString(),
      end: safeEnd.toISOString(),
      allDay,
      ...(startTimezone ? { timezone: startTimezone } : {}),
      ...(rule ? { recurrence: rule.slice(0, 500) } : {}),
      ...(exceptions.length ? { recurrenceExceptions: exceptions } : {}),
      ...(location ? { location: location.slice(0, 300) } : {}),
      ...(notes ? { notes: notes.slice(0, 250_000) } : {}),
      provenance: { actor: "source", source: fileName, importedAt: Date.now() },
    };
    events.push(event);
    // Dates added to the event one by one (RDATE) are copies of it on those days.
    const lastsFor = safeEnd.getTime() - start.getTime();
    icsDates(all("RDATE"), startTimezone)
      .filter((date) => date.getTime() !== start.getTime())
      .forEach((date, extra) => {
        const { recurrence: _recurrence, recurrenceExceptions: _exceptions, ...single } = event;
        events.push({ ...single, id: `${id}-rdate-${extra}`, start: date.toISOString(), end: new Date(date.getTime() + lastsFor).toISOString() });
      });
  });
  for (const event of events) {
    const uid = event.recurrence && event.id.startsWith("ics-") ? event.id.slice(4) : null;
    const moved = uid ? replaced.get(uid) : undefined;
    if (moved?.length) event.recurrenceExceptions = [...new Set([...(event.recurrenceExceptions ?? []), ...moved])];
  }
  if (cancelled) warnings.push(`${cancelled} cancelled ${cancelled === 1 ? "event was" : "events were"} left out.`);
  return { events, imported: events.length, skipped: blocks.length - events.length - cancelled, warnings, originalName: fileName };
}

function escapeIcs(value: string) {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll(",", "\\,")
    .replaceAll(";", "\\;");
}

function formatIcsDate(value: string, allDay: boolean, timezone?: string) {
  const date = new Date(value);
  if (allDay)
    return localDateInput(date.toISOString(), timezone)
      .slice(0, 10)
      .replaceAll("-", "");
  // iCalendar times have whole seconds: a fraction would make the line unreadable.
  return date
    .toISOString()
    .replace(/\.\d+Z$/, "Z")
    .replaceAll("-", "")
    .replaceAll(":", "");
}

export async function importTimetableFile(
  file: File,
  layerId: string,
  /** `timezone`: where a time written without a zone is read, as the calendar's own. */
  options: { timezone?: string } = {},
): Promise<TimetableImportReport> {
  if (file.size > 20 * 1024 * 1024) {
    throw new Error(
      "Calendar import exceeds the 20 MB technical safety ceiling.",
    );
  }
  const source = await file.text();
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "ics" || source.includes("BEGIN:VCALENDAR")) {
    if (/BEGIN:(VTODO|VJOURNAL|VFREEBUSY)/i.test(source)) {
      throw new Error(
        "This calendar contains unsupported active record types. It was quarantined without importing events.",
      );
    }
    return readIcs(source, file.name, layerId, options.timezone);
  }

  if (extension !== "csv") {
    throw new Error("Choose an ICS or CSV calendar file.");
  }
  const rows = csvRows(source);
  const header = (rows.shift() ?? []).map((cell) => cell.trim().toLowerCase());
  const field = (...names: string[]) =>
    names.map((name) => header.indexOf(name)).find((index) => index >= 0) ?? -1;
  const titleIndex = field("title", "summary", "event");
  const startIndex = field("start", "start date", "start time");
  const endIndex = field("end", "end date", "end time");
  if (titleIndex < 0 || startIndex < 0) {
    throw new Error("CSV needs at least Title and Start columns.");
  }
  const warnings: string[] = [];
  const events = rows.flatMap((row, index): TimetableEvent[] => {
    const start = new Date(unquote(row[startIndex] ?? ""));
    const end = new Date(unquote(row[endIndex] ?? ""));
    if (Number.isNaN(start.getTime())) {
      warnings.push(`Row ${index + 2} has an invalid start and was skipped.`);
      return [];
    }
    const safeEnd =
      !Number.isNaN(end.getTime()) && end.getTime() > start.getTime()
        ? end
        : new Date(start.getTime() + 3_600_000);
    return [
      {
        id: `csv-${Date.now().toString(36)}-${index}`,
        layerId,
        title: unquote(row[titleIndex] ?? "Imported event").slice(0, 300),
        start: start.toISOString(),
        end: safeEnd.toISOString(),
        allDay: false,
        provenance: {
          actor: "source",
          source: file.name,
          importedAt: Date.now(),
        },
      },
    ];
  });
  return {
    events,
    imported: events.length,
    skipped: rows.length - events.length,
    warnings,
    originalName: file.name,
  };
}

export function exportTimetableIcs(
  events: TimetableEvent[],
  calendarName: string,
) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Spectra//Timetable//EN",
    `X-WR-CALNAME:${escapeIcs(calendarName)}`,
  ];
  events.forEach((event) => {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${escapeIcs(event.id)}@spectra`,
      `DTSTAMP:${formatIcsDate(new Date().toISOString(), false)}`,
      `DTSTART${event.allDay ? ";VALUE=DATE" : ""}:${formatIcsDate(event.start, event.allDay, event.timezone)}`,
      `DTEND${event.allDay ? ";VALUE=DATE" : ""}:${formatIcsDate(event.end, event.allDay, event.timezone)}`,
      `SUMMARY:${escapeIcs(event.title)}`,
    );
    if (event.location) lines.push(`LOCATION:${escapeIcs(event.location)}`);
    if (event.notes || event.overlay?.note)
      lines.push(
        `DESCRIPTION:${escapeIcs(event.overlay?.note || event.notes || "")}`,
      );
    if (event.recurrence) lines.push(`RRULE:${event.recurrence}`);
    if (event.recurrenceExceptions?.length)
      lines.push(
        `EXDATE:${event.recurrenceExceptions
          .map((value) => formatIcsDate(value, event.allDay, event.timezone))
          .join(",")}`,
      );
    lines.push("END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  return lines.map(foldIcsLine).join("\r\n");
}

/** Lines past 75 bytes continue on the next line after a space (RFC 5545 3.1), never mid-character. */
function foldIcsLine(line: string) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    // The first line holds 75 bytes; the ones after it 74, after their leading space.
    if (bytes + size > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = "";
      bytes = 0;
    }
    current += character;
    bytes += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}
