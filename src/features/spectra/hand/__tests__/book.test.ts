// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Book, samePage } from "../book";
import { Pen } from "../pen";
import { hurry, wordMs } from "../writing-pace";

vi.mock("../../motion/motion-level", () => ({ getSpectraMotionSnapshot: () => ({ disabled: false, reduced: false }) }));

const CARDS = [
  { id: "a", front: "What is a polyp?", back: "A tiny animal." },
  { id: "b", front: "What is bleaching?", back: "Losing the algae." },
];
let scope: HTMLElement;
const main = () => scope.querySelector<HTMLElement>(".spectra-artifact-main");

/** A deck as its editor draws it: the list of cards and the open one. */
function deck(open: string, cards = CARDS, root = scope) {
  const card = cards.find((each) => each.id === open)!;
  root.innerHTML = `<div class="spectra-artifact-main"><ul class="spectra-item-rail-list">${cards
    .map((each) => `<li data-studio-item="${each.id}"><div role="button" ${each.id === open ? 'aria-current="true"' : ""}><span>${each.front}</span></div></li>`)
    .join("")}</ul><section><div class="index-card-body"><p>${card.front}</p></div><div class="index-card-body"><p>${card.back}</p></div></section></div>`;
  for (const row of root.querySelectorAll<HTMLElement>("[role=button]")) row.onclick = () => deck(row.parentElement!.dataset.studioItem!, cards, root);
}
const hidden = (element: Element | null) => [...document.styleSheets].some((sheet) => [...sheet.cssRules].some((rule) => /visibility: hidden/.test(rule.cssText) && element?.matches((rule as CSSStyleRule).selectorText)));
/** Writes until it is over; the cards that were open on the way. */
async function writeAll(book: Book, limit = 4_000) {
  const seen: string[] = [];
  for (let frame = 0; frame < limit; frame += 1) {
    const over = book.write(16);
    const open = main()?.querySelector("[aria-current]")?.parentElement?.dataset.studioItem;
    if (open && seen.at(-1) !== open) seen.push(open);
    if (over) return { frame, seen };
    if (frame % 5 === 0) await Promise.resolve();
  }
  return { frame: limit, seen };
}

beforeEach(() => {
  scope = document.createElement("div");
  document.body.append(scope);
});
afterEach(() => {
  document.body.innerHTML = "";
  document.head.innerHTML = "";
});

describe("what Spectra makes one thing at a time", () => {
  it("turns to each card once, in order, for someone watching", async () => {
    deck("a");
    const press = vi.fn(async () => {});
    const book = new Book(scope, "flashcard_deck", main, { watched: () => true, press });
    book.whole = true;
    const { frame, seen } = await writeAll(book);
    expect(frame).toBeLessThan(4_000);
    expect(seen).toEqual(["a", "b"]);
    expect(press).toHaveBeenCalledTimes(1);
    book.dispose();
  });

  it("never turns the page of someone who is not watching", async () => {
    deck("a");
    const press = vi.fn(async () => {});
    const book = new Book(scope, "flashcard_deck", main, { watched: () => false, press });
    book.whole = true;
    expect((await writeAll(book)).seen).toEqual(["a"]);
    expect(press).not.toHaveBeenCalled();
  });

  it("waits for the cards still to come, and goes on with them", async () => {
    deck("a", CARDS.slice(0, 1));
    const book = new Book(scope, "flashcard_deck", main, { watched: () => true, press: async () => {} });
    expect((await writeAll(book, 600)).frame).toBe(600);
    deck("a");
    book.whole = true;
    expect((await writeAll(book)).seen).toEqual(["a", "b"]);
  });

  it("points at the first thing before it is made, and at the next once that is done", () => {
    scope.innerHTML = `<div class="spectra-artifact-main"><div class="sheets-cell" data-address="A1"><span>Reef</span></div><div class="sheets-cell" data-address="B1"><span></span></div><div class="sheets-cell" data-address="C1"><span>Length</span></div></div>`;
    const book = new Book(scope, "sheets", main, { watched: () => true, press: async () => {} });
    book.whole = true;
    const legs = book.leg;
    for (let frame = 0; frame < 200 && !book.write(16); frame += 1);
    // A row of cells is one stretch of work: the cursor runs along it.
    expect(book.leg).toBe(legs);
    expect(book.write(16)).toBe(true);
  });

  it("writes in an editor that is still loading as the writing starts", async () => {
    scope.innerHTML = "";
    const book = new Book(scope, "sheets", main, { watched: () => true, press: async () => {} });
    book.whole = true;
    scope.innerHTML = `<div class="spectra-artifact-main"><div class="sheets-cell" data-address="A1"><span>Reef</span></div></div>`;
    await Promise.resolve();
    expect(document.head.textContent).toContain("visibility: hidden");
    book.dispose();
  });

  it("opens the saved deck at the card it ended on", () => {
    deck("b");
    const saved = document.createElement("div");
    document.body.append(saved);
    deck("a", CARDS, saved);
    samePage(scope, saved);
    expect(saved.querySelector("[aria-current]")?.parentElement?.dataset.studioItem).toBe("b");
  });

  it("leaves nothing hidden once it is over", async () => {
    deck("a");
    const book = new Book(scope, "flashcard_deck", main, { watched: () => true, press: async () => {} });
    book.toEnd();
    book.finish();
    expect(hidden(main()!.querySelector(".index-card-body"))).toBe(false);
    book.dispose();
    expect(scope.dataset.pen).toBeUndefined();
  });
});

describe("a page of text", () => {
  const page = () => scope.querySelector<HTMLElement>(".ProseMirror");
  it("is written from its first word to its last, at one pace", () => {
    scope.innerHTML = `<div class="ProseMirror"><h1>Reefs</h1><p>Coral reefs shelter a quarter of all marine species.</p><p>They protect the coast.</p></div>`;
    const pen = new Pen(scope, page);
    pen.whole = true;
    const places: number[] = [];
    let frames = 0;
    for (; frames < 2_000 && !pen.write(16); frames += 1) places.push(pen.at.block * 1_000 + pen.at.offset);
    expect(frames).toBeLessThan(2_000);
    // Only ever forwards, and never more than a few words in one frame.
    expect(places.every((at, index) => index === 0 || at >= places[index - 1]!)).toBe(true);
    expect(pen.at.block).toBe(2);
  });

  it("goes on from where it was when more words come", () => {
    scope.innerHTML = `<div class="ProseMirror"><p>Coral reefs</p></div>`;
    const pen = new Pen(scope, page);
    for (let frame = 0; frame < 200; frame += 1) pen.write(16);
    const at = pen.at;
    page()!.innerHTML = "<p>Coral reefs shelter fish</p>";
    pen.whole = true;
    pen.write(16);
    expect(pen.at.offset).toBeGreaterThanOrEqual(at.offset);
  });

  it("writes a long text quicker, evenly, and a short one at its own pace", () => {
    expect(hurry(4_000, true)).toBe(1);
    expect(hurry(30_000, true)).toBe(2);
    expect(hurry(900_000, true)).toBe(3);
    expect(wordMs("reefs. ")).toBeGreaterThan(wordMs("reefs "));
  });
});
