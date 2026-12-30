import { describe, expect, it } from "vitest";
import { stillOpen, type PendingQuestion } from "../questions";

const asked = (key: string, runId: string): PendingQuestion => ({ key, runId, threadId: "t", threadTitle: "Etna", kind: "question", prompt: "Which one?", parts: [], allowText: true });

describe("questions still open", () => {
  it("doesn't bring an answered one back while its run is only saved as having asked", () => {
    expect(stillOpen([asked("tab:r1", "r1")], ["live:r1:call_1"])).toEqual([]);
  });

  it("keeps the next question of the same run, and those of others", () => {
    const next = [asked("live:r1:call_2", "r1"), asked("tab:r2", "r2")];
    expect(stillOpen([asked("live:r1:call_1", "r1"), ...next], ["live:r1:call_1"])).toEqual(next);
  });
});
