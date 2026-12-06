import { describe, expect, it } from "vitest";
import { pendingRetryDelay, PENDING_RETRY_MAX_MS } from "./nativeOutbox";
import { recoveryDue, MAX_RECOVERIES } from "./semanticIndex";
import { rateLimitDelay } from "./cloudSync";
import { nextScanDelay, SCAN_MIN_GAP_MS } from "./cloudSyncShared";

const MIN = 60_000;

// Each guard below replaced a retry or refresh that ran at a fixed pace for
// as long as its cause lasted, which is where most of the bill came from.
describe("loop guards", () => {
  it("re-checks a write that never lands less and less often", () => {
    const changedAt = 0;
    expect(pendingRetryDelay(changedAt, 5_000)).toBe(30_000);
    expect(pendingRetryDelay(changedAt, 4 * MIN)).toBe(4 * MIN);
    expect(pendingRetryDelay(changedAt, 24 * 60 * MIN)).toBe(PENDING_RETRY_MAX_MS);
  });

  it("recovers an item that can't be embedded a few times, further apart, then stops", () => {
    expect(recoveryDue(0, 0, 29 * MIN)).toBe(false);
    expect(recoveryDue(0, 0, 30 * MIN)).toBe(true);
    expect(recoveryDue(1, 0, 30 * MIN)).toBe(false);
    expect(recoveryDue(1, 0, 2 * 60 * MIN)).toBe(true);
    expect(recoveryDue(MAX_RECOVERIES, 0, 365 * 24 * 60 * MIN)).toBe(false);
  });

  it("waits longer each time a provider keeps saying too many requests", () => {
    expect(rateLimitDelay(0, 0, 1_000)).toBe(30_000);
    expect(rateLimitDelay(0, 0, 10 * MIN)).toBe(10 * MIN);
    expect(rateLimitDelay(0, 0, 10 * 60 * MIN)).toBe(30 * MIN);
    // The provider's own window always wins.
    expect(rateLimitDelay(45 * MIN, 0, MIN)).toBe(45 * MIN);
  });

  it("keeps change scans a minute apart while a file is edited live", () => {
    expect(nextScanDelay(undefined, 1_000_000, 10_000)).toBe(10_000);
    expect(nextScanDelay(1_000_000, 1_000_000 + 5_000, 0)).toBe(SCAN_MIN_GAP_MS - 5_000);
    expect(nextScanDelay(0, 10 * MIN, 0)).toBe(0);
  });
});

describe("background job loop check", () => {
  it("names jobs that run like a loop or keep failing", async () => {
    const { tallyJobs, loopingJobs, JOB_RUNS_PER_DAY, JOB_FAILURES_PER_DAY } = await import("./ops");
    const runs = (name: string, count: number, failed = 0) =>
      Array.from({ length: count }, (_, index) => ({
        name,
        state: index < failed ? { kind: "failed", error: "WRITE_REQUEST_NOT_OWNED_BY_DEVICE" } : { kind: "success" },
      }));
    const tallies = tallyJobs([
      ...runs("nativeOutbox.js:claim", JOB_RUNS_PER_DAY + 1),
      ...runs("cloudSync.js:send", 40, JOB_FAILURES_PER_DAY),
      ...runs("dailyBriefs.js:dispatchDue", 144),
    ]);
    expect(tallies[0]).toMatchObject({ name: "nativeOutbox:claim", runs: JOB_RUNS_PER_DAY + 1, failures: 0 });
    expect(loopingJobs(tallies).map((tally) => tally.name)).toEqual(["cloudSync:send", "nativeOutbox:claim"]);
    expect(loopingJobs(tallies)[0]!.lastError).toBe("WRITE_REQUEST_NOT_OWNED_BY_DEVICE");
  });
});
