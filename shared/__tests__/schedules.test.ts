import { describe, expect, it } from "vitest";
import { aboutMail, BLANK, momentWords, nameFrom, nextRun, READY_MADE, readWhen, readyMadeFor, saysNothing, schedulePrompt, whenFrom, whenWords, type ScheduleWhen } from "../schedules";

const MADRID = "Europe/Madrid";
const at = (iso: string) => Date.parse(iso);
const clock = (moment: number | null, zone = MADRID) => moment && new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "short" }).format(moment);

describe("when a schedule runs next", () => {
  it("keeps the hour through both clock changes", () => {
    const daily: ScheduleWhen = { every: "day", time: "08:00" };
    // Summer time begins on 29 March 2026 and ends on 25 October.
    const before = nextRun(daily, MADRID, at("2026-03-28T06:00:00Z"))!;
    const after = nextRun(daily, MADRID, before)!;
    expect([clock(before), clock(after)]).toEqual(["2026-03-28 08:00", "2026-03-29 08:00"]);
    expect(after - before).toBe(23 * 3_600_000);
    const autumn = nextRun(daily, MADRID, at("2026-10-24T05:00:00Z"))!;
    const winter = nextRun(daily, MADRID, autumn)!;
    expect([clock(autumn), clock(winter)]).toEqual(["2026-10-24 08:00", "2026-10-25 08:00"]);
    expect(winter - autumn).toBe(25 * 3_600_000);
  });

  it("runs once on a day whose hour comes twice or never", () => {
    const night: ScheduleWhen = { every: "day", time: "02:30" };
    // 02:30 doesn't exist on 29 March, and comes twice on 25 October.
    for (const day of ["2026-03-28", "2026-10-24"]) {
      const runs: number[] = [];
      for (let from = at(`${day}T12:00:00Z`); runs.length < 3; from = runs.at(-1)!) runs.push(nextRun(night, MADRID, from)!);
      expect(new Set(runs.map((run) => String(clock(run)).slice(0, 10))).size).toBe(3);
    }
  });

  it("goes by the person's clock, not the server's", () => {
    const daily: ScheduleWhen = { every: "day", time: "08:00" };
    const from = at("2026-01-12T20:00:00Z");
    expect(clock(nextRun(daily, "Asia/Tokyo", from), "Asia/Tokyo")).toBe("2026-01-13 08:00");
    expect(clock(nextRun(daily, "America/New_York", from), "America/New_York")).toBe("2026-01-13 08:00");
  });

  it("runs on the chosen days, every few hours while they are up, and once", () => {
    const from = at("2026-01-12T12:00:00Z"); // A Monday, 13:00 in Madrid.
    expect(clock(nextRun({ every: "week", days: [0, 3], time: "09:00" }, MADRID, from))).toBe("2026-01-15 09:00");
    expect(clock(nextRun({ every: "week", days: [0], time: "13:00" }, MADRID, from))).toBe("2026-01-19 13:00");
    const often: ScheduleWhen = { every: "hours", hours: 3, time: "08:00" };
    const day: Array<string | null | 0> = [];
    for (let now = from; day.length < 5; now = nextRun(often, MADRID, now)!) day.push(clock(nextRun(often, MADRID, now)));
    expect(day).toEqual(["2026-01-12 14:00", "2026-01-12 17:00", "2026-01-12 20:00", "2026-01-13 08:00", "2026-01-13 11:00"]);
    const once: ScheduleWhen = { every: "once", day: "2026-01-12", time: "18:00" };
    expect(clock(nextRun(once, MADRID, from))).toBe("2026-01-12 18:00");
    expect(nextRun(once, MADRID, at("2026-01-12T17:00:00Z"))).toBeNull();
  });
});

describe("what comes from outside", () => {
  it("takes only a when it can keep", () => {
    expect(readWhen({ every: "week", days: [3, 0, 3, 9], time: "08:00" })).toEqual({ every: "week", days: [0, 3], time: "08:00" });
    expect(readWhen({ every: "week", days: [0, 1, 2, 3, 4, 5, 6], time: "08:00" })).toEqual({ every: "day", time: "08:00" });
    for (const bad of [null, {}, { every: "day" }, { every: "day", time: "25:00" }, { every: "hours", hours: 1, time: "08:00" }, { every: "week", days: [], time: "08:00" }, { every: "once", time: "08:00" }, { every: "minute", time: "08:00" }])
      expect(readWhen(bad)).toBeNull();
  });

  it("says it in words", () => {
    expect(whenWords({ every: "week", days: [0, 1, 2, 3, 4], time: "16:30" })).toBe("Every weekday at 16:30");
    expect(whenWords({ every: "week", days: [0, 2, 4], time: "08:00" })).toBe("Every Monday, Wednesday and Friday at 08:00");
    expect(whenWords({ every: "week", days: [0, 1, 2, 3, 6], time: "19:00" })).toBe("Every day except Friday and Saturday at 19:00");
    expect(whenWords({ every: "once", day: "2026-01-12", time: "18:00" })).toBe("Once, on Monday 12 January at 18:00");
    const now = at("2026-01-12T12:00:00Z");
    expect(momentWords(at("2026-01-12T17:00:00Z"), now, MADRID)).toBe("today at 18:00");
    expect(momentWords(at("2026-01-11T17:00:00Z"), now, MADRID)).toBe("yesterday at 18:00");
    expect(momentWords(at("2026-01-15T07:00:00Z"), now, MADRID)).toBe("Thursday at 08:00");
    expect(momentWords(at("2026-02-15T07:00:00Z"), now, MADRID)).toBe("15 Feb at 08:00");
  });

  it("names it from what it does", () => {
    expect(nameFrom("please check my notes. Then tell me")).toBe("Check my notes");
    expect(nameFrom("Look for new grants for young scientists in Spain and write them down").length).toBeLessThanOrEqual(44);
    expect(nameFrom("  ")).toBe("Schedule");
  });
});

describe("ready-made ones", () => {
  it("offers only what can work with what they have", () => {
    const keys = (has: Parameters<typeof readyMadeFor>[0]) => readyMadeFor(has).map(({ key }) => key);
    expect(keys({ mail: false, school: false, projects: [] })).toEqual(["plan-week", "revise", "quiz-week", "due-tomorrow", "news"]);
    expect(keys({ mail: true, school: true, projects: ["Game"] })).toEqual(READY_MADE.map(({ key }) => key));
    expect(readyMadeFor({ mail: false, school: false, projects: ["Game"] }).at(-1)!.words).toContain("“Game”");
    expect(readyMadeFor({ mail: false, school: false, projects: ["Game", "Site"] }).at(-1)!.words).toContain(BLANK);
  });

  it("has a when that holds, and only the email one is about email", () => {
    for (const each of READY_MADE) expect(readWhen(each.when)).toEqual(each.when);
    expect(READY_MADE.filter(({ words }) => aboutMail(words)).map(({ key }) => key)).toEqual(["sort-mail"]);
    expect(aboutMail("Summarise the chapter on email protocols")).toBe(true);
    expect(aboutMail("What is due tomorrow")).toBe(false);
  });
});

describe("a run", () => {
  it("knows an answer with nothing in it", () => {
    for (const said of ["NOTHING NEW", "Nothing new.", "**Nothing new**\n"]) expect(saysNothing(said)).toBe(true);
    expect(saysNothing("Nothing new in Biology, but History has a test on Thursday.")).toBe(false);
  });

  it("is told what was said last time, and what it may never do", () => {
    const run = { name: "News", words: "Find news", when: { every: "day", time: "08:00" } as const, mail: false, project: false };
    expect(schedulePrompt(run)).toMatch(/first time/);
    expect(schedulePrompt(run)).toMatch(/Never send, share or delete/);
    expect(schedulePrompt(run)).not.toMatch(/put email in order/);
    const again = schedulePrompt({ ...run, mail: true, last: { at: at("2026-01-12T07:00:00Z"), said: "A telescope.", timeZone: MADRID } });
    expect(again).toMatch(/Monday 12 January.*08:00[\s\S]*A telescope\./);
    expect(again).toMatch(/put email in order/);
    // Each result is read by itself: a plan or a list of what is due is whole every time.
    expect(again).toMatch(/answer in full as if it were the first time/);
  });
});

describe("reading when from a few words", () => {
  const monday = Date.UTC(2027, 0, 4, 12);
  it.each([
    ["Do this every Monday", { every: "week", days: [0], time: "08:00" }],
    ["Do this every weekday at 7:30", { every: "week", days: [0, 1, 2, 3, 4], time: "07:30" }],
    ["Haz esto cada domingo a las 18:00", { every: "week", days: [6], time: "18:00" }],
    ["Jeden Dienstag und Freitag", { every: "week", days: [1, 4], time: "08:00" }],
    ["Do this every morning", { every: "day", time: "08:00" }],
    ["Tell me this every evening", { every: "day", time: "19:00" }],
    ["Check every day at 6 pm", { every: "day", time: "18:00" }],
    ["Look every 3 hours", { every: "hours", hours: 3, time: "08:00" }],
    ["Do this again", { every: "week", days: [0], time: "08:00" }],
  ])("%s", (words, when) => expect(whenFrom(words, monday, "UTC")).toEqual(when));
});
