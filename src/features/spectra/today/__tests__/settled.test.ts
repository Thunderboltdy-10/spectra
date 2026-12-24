import { describe, expect, it } from "vitest";
import type { CalendarItem } from "../../calendar/domain/model";
import { briefMessages, parseBrief, type BriefContext } from "../daily-brief";
import { daySentence, withoutSettled, type TodayAgenda } from "../today-model";

const context: BriefContext = {
  day: "2026-11-27",
  timeZone: "Europe/Madrid",
  yesterdayThreads: [],
  yesterdayWorks: [],
  recentWorks: [],
  today: [],
  due: [
    { id: "school:ia", title: "Biology IA", at: Date.UTC(2026, 10, 28) },
    { id: "cal-1", title: "Maths test", at: Date.UTC(2026, 10, 30) },
  ],
  later: [],
  places: [],
  late: [],
  open: [],
  memory: "Biology IA: handed in, 26 Nov.",
};

describe("what memory says is settled", () => {
  it("asks the model for it and keeps only ids from the lists", () => {
    expect(briefMessages(context)[0]!.content).toContain("settled: the ids from the lists");
    const brief = parseBrief(JSON.stringify({ ahead: "Maths test on Monday.", recap: "", suggestions: [], settled: ["school:ia", "made-up", "school:ia"] }), context);
    expect(brief.settled).toEqual([{ id: "school:ia", title: "Biology IA" }]);
    expect(parseBrief(JSON.stringify({ ahead: "Quiet.", suggestions: [] }), context).settled).toBeUndefined();
  });

  it("leaves Home's line and week without it, matching school tasks by title", () => {
    const now = Date.UTC(2026, 10, 27, 9);
    const item = (id: string, title: string, at: number): CalendarItem => ({ id, title, kind: "official_deadline", status: "active", startAt: at }) as CalendarItem;
    const ia = item("calendar:ia", "Biology IA", Date.UTC(2026, 10, 28, 12));
    const maths = item("cal-1", "Maths test", Date.UTC(2026, 10, 30, 12));
    const agenda: TodayAgenda = { today: [], upcoming: [ia, maths], week: [ia, maths], open: [] };
    expect(daySentence({ moving: 0, agenda, now })).toContain("Biology IA is due");
    const left = withoutSettled(agenda, [{ id: "school:ia", title: "Biology IA" }])!;
    expect(left.upcoming.map((entry) => entry.id)).toEqual(["cal-1"]);
    expect(left.week!.map((entry) => entry.id)).toEqual(["cal-1"]);
    expect(daySentence({ moving: 0, agenda: left, now })).toContain("Maths test is due");
    expect(withoutSettled(agenda, undefined)).toBe(agenda);
  });

  it("says which threads wait for an answer, apart from those being worked on", () => {
    const now = Date.UTC(2026, 10, 27, 9);
    expect(daySentence({ moving: 1, asking: 2, agenda: null, now })).toBe("Spectra is working on a thread for you. 2 threads are waiting for your answer.");
    expect(daySentence({ moving: 0, asking: 1, agenda: null, now })).toBe("One thread is waiting for your answer.");
  });
});
