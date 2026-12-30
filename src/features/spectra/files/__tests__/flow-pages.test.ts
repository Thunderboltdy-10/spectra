// @vitest-environment jsdom
import { expect, it } from "vitest";
import { flowPages } from "../paper-cut";

/** Items of these heights, one under the other, on pages with room for 1000. */
function pagesOf(...items: Array<number | { heading: number }>) {
  const list = document.createElement("div");
  let at = 0;
  for (const [index, item] of items.entries()) {
    const height = typeof item === "number" ? item : item.heading, top = at;
    const element = document.createElement("div");
    element.dataset.paperItem = "";
    if (typeof item !== "number") element.dataset.keep = "";
    element.textContent = String(index);
    element.getBoundingClientRect = () => ({ top, bottom: top + height }) as DOMRect;
    at += height;
    list.append(element);
  }
  return flowPages(list, document.createElement("div"), { width: 800, height: 1100, margin: 50 })
    .map(({ element }) => [...element.querySelectorAll<HTMLElement>("[data-paper-item]")].map((item) => (item.style.zoom ? `${item.textContent}@${Number(item.style.zoom).toFixed(2)}` : item.textContent)));
}

it("puts as many on a page as fit, and none of them cut", () => {
  expect(pagesOf(400, 400, 400)).toEqual([["0", "1"], ["2"]]);
});

it("keeps a heading with what it heads", () => {
  expect(pagesOf(900, { heading: 60 }, 300)).toEqual([["0"], ["1", "2"]]);
});

it("draws one taller than a page smaller, on a page of its own beside its heading", () => {
  expect(pagesOf({ heading: 100 }, 1200, 1250, 300)).toEqual([["0", "1@0.75"], ["2@0.80"], ["3"]]);
  expect(pagesOf({ heading: 100 }, 950, 100)).toEqual([["0", "1@0.95"], ["2"]]);
});
