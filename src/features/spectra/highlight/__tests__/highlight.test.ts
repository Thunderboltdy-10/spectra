// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HIGHLIGHT_MS, clearHighlight, highlight, highlightPlace } from "../highlight";

const seen = (element: Element, box: Partial<DOMRect> = {}) => {
  const rect = { left: 10, top: 10, right: 210, bottom: 50, width: 200, height: 40, x: 10, y: 10, ...box };
  element.getBoundingClientRect = () => rect as DOMRect;
  element.scrollIntoView = vi.fn();
};
const light = () => document.querySelector<HTMLElement>(".spectra-highlight");

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = `<main id="main-content">
    <button data-spectra-target="work.create">New</button>
    <div data-setting-row><div class="text-ui">Theme</div></div>
    <section id="kept"><h2>Where your artifacts are kept</h2></section>
    <div data-spectra-object="workspace:w1">Economics</div>
  </main>`;
  document.querySelectorAll("main *").forEach((element) => seen(element));
  seen(document.querySelector("main")!, { left: 0, top: 0, right: 900, bottom: 700, width: 900, height: 700 });
});
afterEach(() => {
  clearHighlight();
  vi.useRealTimers();
});

it("finds a place by its id, an item's id, a setting's name or the words on it", () => {
  expect(highlightPlace("work.create")?.textContent).toBe("New");
  expect(highlightPlace("w1")?.textContent).toBe("Economics");
  expect(highlightPlace("theme")?.hasAttribute("data-setting-row")).toBe(true);
  expect(highlightPlace("Where your artifacts are kept")?.id).toBe("kept");
  expect(highlightPlace("nowhere")).toBeNull();
});

it("lights it over the page and goes by itself", async () => {
  const found = highlight("work.create");
  await vi.advanceTimersByTimeAsync(1);
  expect(await found).toBe(true);
  expect(light()?.style.width).toBe("212px");
  expect(document.querySelector("main .spectra-highlight")).toBeNull();
  await vi.advanceTimersByTimeAsync(HIGHLIGHT_MS + 20);
  expect(light()).toBeNull();
});

it("waits for a page that is still opening, and the newest request wins", async () => {
  const first = highlight("late");
  const second = highlight("later");
  await vi.advanceTimersByTimeAsync(300);
  const row = document.createElement("div");
  row.dataset.spectraTarget = "later";
  seen(row, { bottom: 5000 });
  document.getElementById("main-content")!.append(row);
  await vi.advanceTimersByTimeAsync(200);
  expect(await first).toBe(false);
  expect(await second).toBe(true);
  expect(document.querySelectorAll(".spectra-highlight")).toHaveLength(1);
});

it("gives up quietly when it isn't there", async () => {
  const missing = highlight("nowhere", { waitMs: 500 });
  await vi.advanceTimersByTimeAsync(800);
  expect(await missing).toBe(false);
  expect(light()).toBeNull();
});
