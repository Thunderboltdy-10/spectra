import { describe, expect, it } from "vitest";
import { reviewedWeek } from "../../../../../shared/week-review";
import { briefMessages, parseBrief, plainBrief, type BriefContext } from "../daily-brief";

/* The Sunday review (docs/product/HOME.md, "The Sunday review"). */

const day = "2026-12-13";
const base: BriefContext = {
  day,
  timeZone: "Europe/Madrid",
  yesterdayThreads: [],
  yesterdayWorks: [],
  recentWorks: [{ id: "w1", title: "Biology flashcards", type: "flashcard_deck" }],
  today: [],
  due: [{ id: "school:h", title: "History essay", at: Date.UTC(2026, 11, 18, 9) }],
  later: [],
  places: ["Biology"],
  late: [],
  open: [],
};
const sunday: BriefContext = {
  ...base,
  week: {
    threads: [{ id: "t1", title: "Cell division questions" }],
    works: [{ id: "w1", title: "Biology flashcards", type: "flashcard_deck" }],
    due: [],
    finished: [{ id: "unit:u0", title: "Pendulum report" }],
    going: [{ id: "unit:u1", title: "Physics IA" }],
    emailsReceived: 14,
    emailsSent: 3,
  },
};

it("looks back on the week Sunday closes, still on Monday, and on no other day", () => {
  expect(reviewedWeek("2026-12-13")).toBe("2026-12-07");
  expect(reviewedWeek("2026-12-14")).toBe("2026-12-07");
  expect(["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "nonsense"].map(reviewedWeek)).toEqual([null, null, null, null, null, null]);
});

describe("the review in the brief", () => {
  const read = (review: unknown, context = sunday) => parseBrief(JSON.stringify({ ahead: "History is next.", recap: "", suggestions: [], review }), context).review;

  it("is asked for, with the week's lists, only when the week was gathered", () => {
    const [system, user] = briefMessages(sunday);
    expect(system!.content).toContain('"review"');
    for (const held of ["Pendulum report", "Physics IA", "Cell division questions", "14 received, 3 sent"]) expect(user!.content).toContain(held);
    expect(briefMessages(base)[0]!.content).not.toContain('"review"');
    expect(read({ done: "x", goals: [] }, base)).toBeUndefined();
  });

  it("keeps only artifacts and works from the lists, and days still to come", () => {
    expect(
      read({
        done: "You finished the Pendulum report.",
        made: ["w1", "made-up"],
        goals: [
          { title: "Have a first draft of the History essay", why: "It is due on Friday.", dueDay: "2026-12-17", first: "Write the first paragraph", uses: ["w1", "nope"] },
          { title: "Finish the Physics IA", why: "Only the end is left.", dueDay: "2026-12-01", targetId: "unit:u1" },
          { title: "Something", why: "", targetId: "unit:unknown" },
          { title: "A fourth", why: "" },
        ],
      }),
    ).toEqual({
      week: "2026-12-07",
      done: "You finished the Pendulum report.",
      made: [{ id: "w1", title: "Biology flashcards", type: "flashcard_deck" }],
      goals: [
        { title: "Have a first draft of the History essay", why: "It is due on Friday.", dueDay: "2026-12-17", first: "Write the first paragraph", uses: ["w1"] },
        { title: "Finish the Physics IA", why: "Only the end is left.", workUnitId: "u1" },
        { title: "Something", why: "" },
      ],
    });
  });

  it("is still written from the lists when the model leaves it out or can't be reached", () => {
    const plain = plainBrief(sunday);
    expect(plain.review?.done).toBe("You finished Pendulum report. You worked on Biology flashcards.");
    expect(plain.review?.goals).toEqual([
      { title: "Get History essay ready", why: "It's on Friday 18 December.", dueDay: "2026-12-18" },
      { title: "Move Physics IA on", why: "You've already started it.", workUnitId: "u1" },
    ]);
    expect(plain.suggestions.length).toBeLessThanOrEqual(3);
    expect(read(undefined)).toEqual(plain.review);
    expect(plainBrief(base).review).toBeUndefined();
  });
});
