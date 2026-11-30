import { describe, expect, it } from "vitest";
import { cleanDescription, expandOccurrences, parseIcs, stackDuplicates, type OutsideEvent } from "./outside-calendar";

const ICS = [
  "BEGIN:VCALENDAR",
  "X-WR-CALNAME:School events",
  "X-WR-TIMEZONE:Europe/Madrid",
  "BEGIN:VEVENT",
  "UID:weekly-1",
  "SUMMARY:Choir\\, room 4",
  "DTSTART;TZID=Europe/Madrid:20261019T160000",
  "DTEND;TZID=Europe/Madrid:20261019T170000",
  "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=4",
  "EXDATE;TZID=Europe/Madrid:20261102T160000",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:weekly-1",
  "RECURRENCE-ID;TZID=Europe/Madrid:20261026T160000",
  "SUMMARY:Choir (moved)",
  "DTSTART;TZID=Europe/Madrid:20261027T160000",
  "DTEND;TZID=Europe/Madrid:20261027T170000",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:half-term",
  "SUMMARY:Half term",
  "DTSTART;VALUE=DATE:20261026",
  "DTEND;VALUE=DATE:20261031",
  "DESCRIPTION:<p>No school</p><script>x()</script>",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

const from = Date.parse("2026-10-01T00:00:00Z");
const to = Date.parse("2026-12-01T00:00:00Z");

describe("parseIcs", () => {
  it("reads events, series, changed occurrences and all-day ranges", () => {
    const { events, name } = parseIcs(ICS);
    expect(name).toBe("School events");
    expect(events).toHaveLength(3);
    const [series, moved, holiday] = events;
    expect(series).toMatchObject({ title: "Choir, room 4", rule: "FREQ=WEEKLY;BYDAY=MO;COUNT=4", timezone: "Europe/Madrid", allDay: false });
    expect(new Date(series!.startAt).toISOString()).toBe("2026-10-19T14:00:00.000Z");
    expect(moved).toMatchObject({ seriesId: "weekly-1", title: "Choir (moved)" });
    expect(holiday).toMatchObject({ allDay: true, startAt: Date.parse("2026-10-26T00:00:00Z"), endAt: Date.parse("2026-10-31T00:00:00Z"), description: "No school" });
  });

  it("stops at its limit and says so", () => {
    expect(parseIcs(ICS, { limit: 1 })).toMatchObject({ truncated: true });
  });
});

describe("expandOccurrences", () => {
  it("expands a series in its own zone, with skipped and moved occurrences", () => {
    const occurrences = expandOccurrences(parseIcs(ICS).events, from, to).filter((event) => event.title.startsWith("Choir"));
    expect(occurrences.map((event) => [event.title, new Date(event.startAt).toISOString()])).toEqual([
      ["Choir, room 4", "2026-10-19T14:00:00.000Z"],
      ["Choir (moved)", "2026-10-27T15:00:00.000Z"],
      // 2 Nov is skipped; COUNT=4 ends with 9 Nov, after the clock change (16:00 is now 15:00 UTC).
      ["Choir, room 4", "2026-11-09T15:00:00.000Z"],
    ]);
  });

  it("handles monthly rules by weekday and by month day", () => {
    const base = { providerId: "m", title: "Club", allDay: false, timezone: "UTC", startAt: Date.parse("2026-01-13T18:00:00Z"), endAt: Date.parse("2026-01-13T19:00:00Z") };
    const second = expandOccurrences([{ ...base, rule: "FREQ=MONTHLY;BYDAY=2TU" }], Date.parse("2026-02-01Z"), Date.parse("2026-04-01Z"));
    expect(second.map((event) => new Date(event.startAt).toISOString().slice(0, 10))).toEqual(["2026-02-10", "2026-03-10"]);
    const last = expandOccurrences([{ ...base, rule: "FREQ=MONTHLY;BYMONTHDAY=-1" }], Date.parse("2026-02-01Z"), Date.parse("2026-03-01Z"));
    expect(last.map((event) => new Date(event.startAt).toISOString().slice(0, 10))).toEqual(["2026-02-28"]);
  });

  it("ends at UNTIL and never runs away", () => {
    const daily: OutsideEvent = { providerId: "d", title: "Run", allDay: true, startAt: Date.parse("2026-01-01Z"), endAt: Date.parse("2026-01-02Z"), rule: "FREQ=DAILY;UNTIL=20260105" };
    expect(expandOccurrences([daily], Date.parse("2025-01-01Z"), Date.parse("2027-01-01Z"))).toHaveLength(5);
    const forever = { ...daily, rule: "FREQ=DAILY" };
    expect(expandOccurrences([forever], Date.parse("2026-06-01Z"), Date.parse("2026-06-08Z"))).toHaveLength(7);
  });

  it("hides cancelled events", () => {
    expect(expandOccurrences([{ providerId: "c", title: "Off", allDay: false, startAt: from + 1, endAt: from + 2, status: "cancelled" }], from, to)).toEqual([]);
  });
});

describe("stackDuplicates", () => {
  it("stacks the same event from two calendars, by shared id or by title and time", () => {
    const at = Date.parse("2026-10-05T10:00:00Z");
    const groups = stackDuplicates([
      { key: "a", layerId: "google", icalUid: "u1", title: "Trip", startAt: at, endAt: at + 1 },
      { key: "b", layerId: "outlook", icalUid: "u1", title: "Trip (Outlook)", startAt: at, endAt: at + 1 },
      { key: "c", layerId: "ics", title: "trip", startAt: at, endAt: at + 1 },
      { key: "d", layerId: "google", title: "Trip", startAt: at, endAt: at + 1 },
    ]);
    expect(groups.map((group) => [group.shown.key, group.also.map((item) => item.key)])).toEqual([
      ["a", ["b", "c"]],
      ["d", []],
    ]);
  });
});

describe("cleanDescription", () => {
  it("keeps text, drops markup and scripts", () => {
    expect(cleanDescription("<b>Bring</b> &amp; <script>steal()</script>shoes<br>Thanks")).toBe("Bring & shoes\nThanks");
  });
});
