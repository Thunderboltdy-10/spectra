import { describe, expect, it } from "vitest";
import { BUSY_WAIT_MS, FRESH, afterRound, comingWords, nextDue, retryAfter, type Backoff } from "./background-imports";

describe("imports that go on in the background", () => {
  it("a failing round waits 1m, 5m, 15m, 1h, 3h, and the sixth failure in a row stops it", () => {
    let entry: Backoff = FRESH;
    const waits: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      entry = afterRound(entry, i % 2 ? "stuck" : "failed", 1_000);
      expect(entry.stopped).toBe(false);
      waits.push(entry.nextAt - 1_000);
    }
    expect(waits).toEqual([60_000, 300_000, 900_000, 3_600_000, 10_800_000]);
    entry = afterRound(entry, "failed", 1_000);
    expect(entry).toMatchObject({ failures: 6, stopped: true });
    expect(retryAfter(6)).toBeNull();
  });

  it("a round that goes through starts the count again", () => {
    const failed = afterRound(afterRound(FRESH, "failed", 0), "failed", 0);
    expect(afterRound(failed, "more", 5)).toEqual(FRESH);
    expect(afterRound(failed, "done", 5)).toEqual(FRESH);
  });

  it("another page on the same walk is waited out, not counted as a failure", () => {
    const entry = afterRound(afterRound(FRESH, "failed", 0), "busy", 10);
    expect(entry).toEqual({ failures: 1, nextAt: 10 + BUSY_WAIT_MS, stopped: false });
  });

  it("runs the thing due longest, else says when to wake, and never a stopped one", () => {
    const items = [
      { key: "later", at: 5_000 },
      { key: "due", at: 900 },
      { key: "overdue", at: 100 },
      { key: "stopped", at: 0, stopped: true },
    ];
    expect(nextDue(items, 1_000)).toEqual({ run: "overdue", wakeAt: 5_000 });
    expect(nextDue(items.filter((item) => item.at > 1_000 || item.stopped), 1_000)).toEqual({ run: null, wakeAt: 5_000 });
    expect(nextDue([{ key: "stopped", at: 0, stopped: true }], 1_000)).toEqual({ run: null, wakeAt: null });
  });

  it("one word follows everything coming in, with how far each got", () => {
    expect(comingWords([])).toBeNull();
    expect(comingWords([{ key: "a", title: "IBDP1", count: 0, noun: "file", nodeId: "n" }])).toEqual({
      title: "Bringing in “IBDP1”", description: "Looking through the folder.",
    });
    expect(comingWords([{ key: "a", title: "IBDP1", count: 1, noun: "file", nodeId: "n" }])?.description).toBe("1 file so far.");
    expect(comingWords([
      { key: "a", title: "IBDP1", count: 34, noun: "file", nodeId: "n" },
      { key: "b", title: "Notes", count: 3, noun: "page", nodeId: null },
    ])).toEqual({ title: "Bringing in 2 folders", description: "IBDP1: 34 files, Notes: 3 pages so far." });
    expect(comingWords([
      { key: "a", title: "A", count: 0, noun: "page", nodeId: null },
      { key: "b", title: "B", count: 0, noun: "page", nodeId: null },
    ])).toEqual({ title: "Bringing in 2 page trees", description: "A, B" });
  });
});
