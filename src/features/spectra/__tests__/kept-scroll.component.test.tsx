// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { keptPlace, useKeptScroll } from "../components/use-kept-scroll";

/*
 * Each open work keeps its place: leave it scrolled, come back, and it is
 * where it was, even when the work lays itself out again after opening.
 */

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function tall(element: HTMLElement | null, height: number) {
  if (!element) return;
  Object.defineProperty(element, "scrollHeight", { configurable: true, value: height });
  Object.defineProperty(element, "clientHeight", { configurable: true, value: 400 });
}

function Work({ id }: { id: string }) {
  const root = useRef<HTMLDivElement>(null);
  useKeptScroll(root, id);
  return (
    <div ref={root}>
      <div className="document-desk" ref={(element) => tall(element, 2000)} />
    </div>
  );
}

describe("useKeptScroll", () => {
  it("comes back to where the reader was, and holds it through a late re-layout", async () => {
    vi.useFakeTimers();
    const first = render(<Work id="essay" />);
    const desk = first.container.querySelector<HTMLElement>(".document-desk")!;
    desk.scrollTop = 640;
    act(() => {
      desk.dispatchEvent(new Event("scroll"));
      vi.advanceTimersByTime(20);
    });
    expect(keptPlace("essay")).toEqual({ scroller: "document-desk", top: 640 });
    first.unmount();

    const again = render(<Work id="essay" />);
    const back = again.container.querySelector<HTMLElement>(".document-desk")!;
    expect(back.scrollTop).toBe(640);
    // The editor settles and drops to the top: the place is put back.
    back.scrollTop = 0;
    act(() => vi.advanceTimersByTime(200));
    expect(back.scrollTop).toBe(640);
  });

  it("lets the reader's own scroll win", () => {
    vi.useFakeTimers();
    const first = render(<Work id="notes" />);
    const desk = first.container.querySelector<HTMLElement>(".document-desk")!;
    desk.scrollTop = 300;
    act(() => {
      desk.dispatchEvent(new Event("scroll"));
      vi.advanceTimersByTime(20);
    });
    first.unmount();

    const again = render(<Work id="notes" />);
    const back = again.container.querySelector<HTMLElement>(".document-desk")!;
    act(() => {
      back.dispatchEvent(new Event("wheel", { bubbles: true }));
    });
    back.scrollTop = 20;
    act(() => vi.advanceTimersByTime(300));
    expect(back.scrollTop).toBe(20);
  });
});
