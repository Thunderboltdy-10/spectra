import { describe, expect, it } from "vitest";
import { briefMessages, isMonday, parseBrief, type BriefContext } from "../daily-brief";

const base: BriefContext = {
  day: "2026-12-10",
  timeZone: "Europe/Madrid",
  yesterdayThreads: [],
  yesterdayWorks: [],
  recentWorks: [],
  today: [],
  due: [],
  later: [],
  places: [],
  late: [],
  open: [],
  mail: [{ id: "mail:m1", title: "ms.ortiz@school.example: IA draft (unread)", note: "Please send your draft by Friday.", at: Date.UTC(2026, 11, 9, 8) }],
};

describe("email in the morning brief", () => {
  it("shows the model the kept email and keeps a reply only for an email from the list", () => {
    expect(briefMessages(base)[1]!.content).toContain("IA draft (unread)");
    const brief = parseBrief(
      JSON.stringify({
        ahead: "Ms Ortiz is waiting on your IA draft.",
        recap: "",
        suggestions: [
          { kind: "reply", title: "Answer Ms Ortiz", why: "She wants the draft by Friday.", targetId: "mail:m1", prompt: "Draft a reply to Ms Ortiz saying the draft comes Thursday" },
          { kind: "reply", title: "Answer someone", why: "Made up.", targetId: "mail:nope", prompt: "Draft a reply" },
        ],
      }),
      base,
    );
    expect(brief.suggestions).toEqual([
      { kind: "reply", title: "Answer Ms Ortiz", why: "She wants the draft by Friday.", targetId: "mail:m1", prompt: "Draft a reply to Ms Ortiz saying the draft comes Thursday" },
    ]);
  });
});

describe("Your week", () => {
  const monday: BriefContext = {
    ...base,
    day: "2026-12-07",
    week: {
      threads: [{ id: "t1", title: "Cell division questions" }],
      works: [{ id: "w1", title: "Biology flashcards" }],
      due: [{ id: "d1", title: "History essay", at: Date.UTC(2026, 11, 4) }],
      emailsReceived: 14,
      emailsSent: 3,
    },
  };

  it("knows Monday", () => {
    expect(isMonday("2026-12-07")).toBe(true);
    expect(isMonday("2026-12-10")).toBe(false);
  });

  it("asks for the week only on Monday, with last week's lists, and keeps it", () => {
    const [system, user] = briefMessages(monday);
    expect(system!.content).toContain('"week": string');
    expect(user!.content).toContain("Biology flashcards");
    expect(user!.content).toContain("14 received, 3 sent");
    expect(briefMessages(base)[0]!.content).not.toContain('"week"');
    const raw = JSON.stringify({ ahead: "Maths test Friday.", recap: "", week: "You made Biology flashcards and finished the History essay.", suggestions: [] });
    expect(parseBrief(raw, monday).week).toBe("You made Biology flashcards and finished the History essay.");
    expect(parseBrief(raw, base).week).toBeUndefined();
  });
});
