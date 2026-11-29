// @vitest-environment jsdom

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScrollMemory } from "./scroll-memory";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

function Place() {
  return (
    <div data-spectra-app-surface="true">
      <ul>
        <li data-spectra-object="node:biology">Biology</li>
        <li data-spectra-object="node:chemistry">Chemistry</li>
      </ul>
    </div>
  );
}

const frames = async (count = 4) => {
  for (let index = 0; index < count; index += 1) await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))));
};

/* 01-map.md, "Moving around": the row you opened lights up briefly when you come back to it. */
describe("scroll memory and the opened row", () => {
  it("lights the opened row on the way back, and not on a fresh load", async () => {
    window.history.replaceState(null, "", "/library");
    const view = render(
      <>
        <ScrollMemory />
        <Place />
      </>,
    );
    await frames();
    const row = () => view.container.querySelector<HTMLElement>('[data-spectra-object="node:biology"]')!;
    expect(row().dataset.returned).toBeUndefined();
    fireEvent.click(row());
    act(() => window.history.pushState(null, "", "/library?nodeId=biology"));
    await frames();
    act(() => {
      window.history.back();
      // jsdom's back() is asynchronous and quiet: say what a browser would.
      window.history.replaceState(null, "", "/library");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await frames();
    expect(row().dataset.returned).toBe("");
    expect(view.container.querySelector<HTMLElement>('[data-spectra-object="node:chemistry"]')!.dataset.returned).toBeUndefined();
  });
});
