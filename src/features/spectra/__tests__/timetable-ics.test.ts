import { describe, expect, it } from "vitest";
import { exportTimetableIcs, importTimetableFile } from "@/features/spectra/timetable/io";
import { expandTimetableEvents } from "@/features/spectra/timetable/model";

const ics = (...events: string[][]) =>
  new File(
    [["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((lines) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n")],
    "school.ics",
    { type: "text/calendar" },
  );

describe("iCalendar import", () => {
  it("reads escaped text, a DURATION and a floating time in the calendar's zone", async () => {
    const report = await importTimetableFile(
      ics([
        "UID:a",
        "DTSTART:20270115T090000",
        "DURATION:PT1H30M",
        "SUMMARY:Maths\\, room 4",
        "DESCRIPTION:Bring a calculator\\nand a ruler\\; pens",
        "LOCATION:Block B\\\\2",
      ]),
      "layer",
      { timezone: "Europe/Madrid" },
    );
    const [event] = report.events;
    expect(event!.title).toBe("Maths, room 4");
    expect(event!.notes).toBe("Bring a calculator\nand a ruler; pens");
    expect(event!.location).toBe("Block B\\2");
    // 09:00 in Madrid (UTC+1 in January) for an hour and a half.
    expect(event!.start).toBe("2027-01-15T08:00:00.000Z");
    expect(event!.end).toBe("2027-01-15T09:30:00.000Z");
  });

  it("skips every EXDATE, moved and cancelled occurrences, and adds RDATEs", async () => {
    const report = await importTimetableFile(
      ics(
        [
          "UID:series",
          "DTSTART:20270104T090000Z",
          "DTEND:20270104T100000Z",
          "RRULE:FREQ=DAILY;COUNT=6",
          "EXDATE:20270105T090000Z",
          "EXDATE:20270106T090000Z",
          "RDATE:20270120T090000Z",
          "SUMMARY:Standup",
        ],
        ["UID:series", "RECURRENCE-ID:20270107T090000Z", "DTSTART:20270107T150000Z", "DTEND:20270107T160000Z", "SUMMARY:Standup"],
        ["UID:series", "RECURRENCE-ID:20270108T090000Z", "STATUS:CANCELLED", "DTSTART:20270108T090000Z", "SUMMARY:Standup"],
        ["UID:gone", "STATUS:CANCELLED", "DTSTART:20270110T090000Z", "SUMMARY:Called off"],
      ),
      "layer",
    );
    const starts = expandTimetableEvents(report.events, new Date("2027-01-01Z"), new Date("2027-02-01Z"), "UTC").map((occurrence) => occurrence.start);
    expect(starts.sort()).toEqual([
      "2027-01-04T09:00:00.000Z",
      "2027-01-07T15:00:00.000Z",
      "2027-01-09T09:00:00.000Z",
      "2027-01-20T09:00:00.000Z",
    ]);
    expect(report.warnings.join(" ")).toMatch(/2 cancelled events were left out/);
  });

  it("writes whole-second times, even for a time with milliseconds", () => {
    const file = exportTimetableIcs(
      [{ id: "x", layerId: "l", title: "T", start: "2027-01-15T08:00:00.250Z", end: "2027-01-15T09:00:00.000Z", allDay: false }],
      "Cal",
    );
    expect(file).toMatch(/DTSTART:20270115T080000Z/);
    expect(file).not.toMatch(/\.\d+Z/);
  });

  it("folds long lines and reads them back whole", async () => {
    const notes = "Résumé ".repeat(40).trim();
    const file = exportTimetableIcs(
      [{ id: "x", layerId: "l", title: "T", start: "2027-01-15T08:00:00.000Z", end: "2027-01-15T09:00:00.000Z", allDay: false, notes }],
      "Cal",
    );
    for (const line of file.split(/\r?\n/)) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    const report = await importTimetableFile(new File([file], "back.ics"), "l");
    expect(report.events[0]!.notes).toBe(notes);
  });
});
