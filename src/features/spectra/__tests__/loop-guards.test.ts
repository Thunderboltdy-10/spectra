import { describe, expect, it } from "vitest";
import { publicRefreshDelay } from "../pages/public-share-shell";
import { chatPollDelay } from "../pages/chat-shell";
import { accessRecheckDelay } from "../collaboration/hocuspocus-transport";

const MIN = 60_000;

// Each of these replaced a browser refresh that ran at a fixed pace for as
// long as a page stayed open, hidden or not.
describe("browser refresh guards", () => {
  it("asks for an open public share less often while nothing changes", () => {
    expect(publicRefreshDelay(0)).toBe(15_000);
    expect(publicRefreshDelay(2)).toBe(60_000);
    expect(publicRefreshDelay(20)).toBe(5 * MIN);
  });

  it("follows a run by asking less often while nothing changes, and rarely while it waits on the person", () => {
    expect(chatPollDelay({ working: true, streamedHere: false, quiet: 0 })).toBe(750);
    expect(chatPollDelay({ working: true, streamedHere: false, quiet: 20 })).toBe(10_000);
    expect(chatPollDelay({ working: true, streamedHere: true, quiet: 0 })).toBe(5_000);
    expect(chatPollDelay({ working: false, streamedHere: false, quiet: 0 })).toBe(15_000);
    expect(chatPollDelay({ working: false, streamedHere: false, quiet: 9 })).toBe(60_000);
  });
  it("spaces out a read-only viewer's access checks", () => {
    expect(accessRecheckDelay(0, false)).toBe(10_000);
    expect(accessRecheckDelay(3, false)).toBe(60_000);
    expect(accessRecheckDelay(0, true)).toBe(2_000);
    expect(accessRecheckDelay(10, true)).toBe(60_000);
  });
});
