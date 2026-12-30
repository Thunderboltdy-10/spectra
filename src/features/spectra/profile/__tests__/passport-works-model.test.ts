import { describe, expect, it } from "vitest";
import type { WorkUnitRead } from "../../work-units/work-unit-model";
import { passportWorks, workDays } from "../passport-works-model";

const work = (workUnitId: string, status: "active" | "completed", at: string) => ({ workUnitId, title: workUnitId, status, workedAt: new Date(at).getTime(), updatedAt: new Date(at).getTime(), links: [] }) as unknown as WorkUnitRead;
const noon = (day: string) => new Date(`${day}T12:00:00`).getTime();

describe("the works on the passport", () => {
  it("says when each was started, and when it was finished once it is", () => {
    const now = noon("2026-12-29");
    const said = (from: string, to: string | null) => workDays(noon(from), to ? noon(to) : null, now, "en-GB").replace(/\s/g, " ");
    // Newer browsers and Node put a space on each side of the dash here, older ones none.
    expect(said("2026-11-03", null)).toBe("Started 3 Nov");
    expect(said("2026-11-03", "2026-12-12")).toBe("3 Nov – 12 Dec");
    expect(said("2026-12-03", "2026-12-12")).toMatch(/^3 ?– ?12 Dec$/);
    expect(said("2026-12-12", "2026-12-12")).toBe("12 Dec");
    expect(said("2025-12-20", "2026-01-08")).toBe("20 Dec 2025 – 8 Jan 2026");
  });

  it("puts what goes on first, last worked on first, then the finished ones by month", () => {
    const { going, months, finished } = passportWorks(
      [work("a", "active", "2026-12-01T12:00"), work("b", "active", "2026-12-20T12:00"), work("c", "completed", "2026-12-20T12:00"), work("d", "completed", "2026-12-21T12:00"), work("e", "completed", "2026-12-22T12:00")],
      [{ workUnitId: "c", finishedAt: noon("2026-11-30"), words: "You went to Rome." }, { workUnitId: "d", finishedAt: noon("2026-12-10") }],
      "en-GB",
    );
    expect(going.map((unit) => unit.workUnitId)).toEqual(["b", "a"]);
    expect(finished).toBe(3);
    expect(months.map(({ label, works }) => [label, works.map((entry) => entry.unit.workUnitId)])).toEqual([["December 2026", ["e", "d"]], ["November 2026", ["c"]]]);
    expect(months[1]!.works[0]!.words).toBe("You went to Rome.");
  });
});
