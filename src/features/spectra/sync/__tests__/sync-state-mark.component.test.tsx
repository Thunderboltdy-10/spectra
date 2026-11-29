// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SyncStateMark, cueWords } from "../sync-state-mark";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a synced thing's mark", () => {
  it("draws nothing when synced and nothing has a source", () => {
    const { container } = render(<SyncStateMark cue={{ state: "synced" }} />);
    expect(container.innerHTML).toBe("");
  });

  it("draws one glyph and names the state for a screen reader", () => {
    const { getByRole } = render(<SyncStateMark cue={{ state: "needs-you", why: "Edited in both places." }} />);
    const mark = getByRole("img", { name: "Needs you: Edited in both places." });
    expect(mark.querySelector('[data-icon="needsYou"]')).not.toBeNull();
  });

  it("keeps the source muted beside a synced state", () => {
    const { getByRole, container } = render(<SyncStateMark cue={{ state: "synced" }} source="drive" />);
    expect(getByRole("img", { name: "Google Drive" })).toBeTruthy();
    expect(container.querySelector('[data-icon="syncing"]')).toBeNull();
  });

  it("waits two seconds before showing Syncing, with its count", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const { container } = render(<SyncStateMark cue={{ state: "syncing", since: 10_000, count: 3 }} />);
    expect(container.querySelector('[data-icon="syncing"]')).toBeNull();
    act(() => {
      vi.setSystemTime(12_000);
      vi.advanceTimersByTime(2_000);
    });
    expect(container.querySelector('[data-icon="syncing"]')).not.toBeNull();
    expect(container.textContent).toContain("3");
    expect(cueWords({ state: "syncing", count: 3 })).toBe("Syncing 3");
  });
});
