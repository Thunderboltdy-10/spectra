import { describe, expect, it } from "vitest";
import { briefMessages, parseBrief, type BriefContext } from "../daily-brief";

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
