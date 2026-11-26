// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../life/life", () => ({ life: { on: true } }));

vi.mock("../life/figure-dom", () => ({
  figureOf: () => ({ strokes: [] }),
}));

import { beginCreation, useLifeArrival, useLifeLanding, usePendingCreation } from "../life/use-life";

function Studio({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLifeLanding(ref, id);
  return <div ref={ref}>{id}</div>;
}

function begin<T>(make: () => T) {
  let made: T;
  act(() => {
    made = make();
  });
  return made!;
}

function Place() {
  return <output>{usePendingCreation() ?? "nothing"}</output>;
}

function Row({ id }: { id: string }) {
  const ref = useRef<HTMLLIElement>(null);
  useLifeArrival(ref, id, "human");
  return <li ref={ref}>{id}</li>;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(performance, "now").mockReturnValue(50_000);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    callback(50_000);
    return 1;
  });
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("creating by hand", () => {
  it("holds the place it opens in until the surface lands there", () => {
    const place = render(<Place />);
    expect(place.container.textContent).toBe("nothing");
    const creation = begin(() => beginCreation({ type: "document" }));
    expect(place.container.textContent).toBe("document");
    act(() => creation.land());
    expect(place.container.textContent).toBe("document");
    const view = render(<Studio id="work-1" />);
    expect(place.container.textContent).toBe("nothing");
    expect(view.getByText("work-1").getAttribute("data-life-working")).toBe("arrival");
  });

  it("gives the place back when nothing was made, or nothing opens from it", () => {
    const place = render(<Place />);
    const failed = begin(() => beginCreation({ type: "quiz" }));
    act(() => failed.cancel());
    expect(place.container.textContent).toBe("nothing");
    const made = begin(() => beginCreation({ type: "quiz" }));
    act(() => {
      made.land();
      vi.advanceTimersByTime(8001);
    });
    expect(place.container.textContent).toBe("nothing");
  });

  it("brings an item made by hand in where it arrives, and never holds a place for it", () => {
    const place = render(<Place />);
    act(() => beginCreation({ into: "item" }).land("node:n1"));
    expect(place.container.textContent).toBe("nothing");
    const Plain = ({ id }: { id: string }) => {
      const ref = useRef<HTMLDivElement>(null);
      useLifeArrival(ref, id, undefined);
      return <div ref={ref}>{id}</div>;
    };
    const view = render(<><Plain id="node:other" /><Plain id="node:n1" /><Row id="event-1" /></>);
    expect(view.getByText("node:other").getAttribute("data-life-working")).toBeNull();
    expect(view.getByText("node:n1").getAttribute("data-life-working")).toBe("arrival");
    expect(view.getByText("event-1").getAttribute("data-life-working")).toBe("arrival");
  });
});
