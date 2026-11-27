// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudioNote, StudioNoteSlot, StudioNoteTray } from "../components/studio-note";

afterEach(cleanup);

describe("artifact sync notice dismissal", () => {
  it("hides repeated feedback without resolving or discarding a conflict", () => {
    const resolve = vi.fn();
    const notice = (identity = "native-revision-a") => (
      <StudioNote artifactId="paper" identity={identity} role="alert">
        <span>Both copies changed.</span>
        <button onClick={resolve}>Keep Spectra version</button>
      </StudioNote>
    );
    const { rerender } = render(notice());
    fireEvent.click(screen.getByRole("button", { name: "Close this note" }));
    rerender(notice());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(resolve).not.toHaveBeenCalled();

    rerender(notice("native-revision-b"));
    expect(screen.getByRole("alert").textContent).toContain("Both copies changed.");
    fireEvent.click(screen.getByRole("button", { name: "Keep Spectra version" }));
    expect(resolve).toHaveBeenCalledOnce();
  });

  it("does not carry dismissal to another artifact or a new occurrence after recovery", () => {
    const notice = (artifactId: string) => (
      <StudioNote artifactId={artifactId} identity="offline">
        Reconnecting while keeping your draft.
      </StudioNote>
    );
    const { rerender } = render(notice("paper"));
    fireEvent.click(screen.getByRole("button", { name: "Close this note" }));
    rerender(notice("deck"));
    expect(screen.getByRole("status")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close this note" }));
    rerender(<></>);
    rerender(notice("deck"));
    expect(screen.getByRole("status")).toBeTruthy();
  });
});

describe("a note settles beside the title", () => {
  it("floats for a moment, then lives in the title mark with its actions", () => {
    vi.useFakeTimers();
    try {
      const fix = vi.fn();
      render(
        <StudioNoteSlot slot={undefined}>
          <StudioNoteTray />
          <StudioNote artifactId="settle" identity="away" tone="warning" actions={<button onClick={fix}>Open Devices</button>}>
            Spectra for desktop isn&apos;t running.
          </StudioNote>
        </StudioNoteSlot>,
      );
      expect(screen.getByRole("status").textContent).toContain("isn't running");
      expect(screen.queryByRole("button", { name: "A note about this work" })).toBeNull();
      act(() => void vi.advanceTimersByTime(6_100));
      expect(screen.queryByRole("status")).toBeNull();
      const mark = screen.getByRole("button", { name: "A note about this work" });
      expect(mark.dataset.tone).toBe("warning");
      act(() => void fireEvent.click(mark));
      expect(document.body.textContent).toContain("isn't running");
      fireEvent.click(screen.getByRole("button", { name: "Open Devices" }));
      expect(fix).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
