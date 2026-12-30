// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cardInUse, homeOf, stayMs, useCardLife } from "../card-life";

beforeEach(() => void vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

function Card({ ms, held, onOver }: { ms: number | null; held: () => boolean; onOver: () => void }) {
  useCardLife("card", ms, held, onOver);
  return null;
}
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe("a card over the island", () => {
  it("goes by itself after its time, once", () => {
    const over = vi.fn();
    render(<Card ms={stayMs("15")} held={() => false} onOver={over} />);
    pass(14_500);
    expect(over).not.toHaveBeenCalled();
    pass(1_000);
    expect(over).toHaveBeenCalledTimes(1);
    pass(60_000);
    expect(over).toHaveBeenCalledTimes(1);
  });

  it("waits while someone is with it, and gives them a moment after", () => {
    const over = vi.fn();
    let held = false;
    render(<Card ms={stayMs("5")} held={() => held} onOver={over} />);
    pass(4_500);
    held = true;
    pass(120_000);
    expect(over).not.toHaveBeenCalled();
    held = false;
    pass(2_500);
    expect(over).not.toHaveBeenCalled();
    pass(1_000);
    expect(over).toHaveBeenCalledTimes(1);
  });

  it("stays for good when that is what was chosen", () => {
    const over = vi.fn();
    render(<Card ms={stayMs("stay")} held={() => false} onOver={over} />);
    pass(600_000);
    expect(over).not.toHaveBeenCalled();
    expect(stayMs("never")).toBe(0);
  });

  it("is in use with words or a choice in it", () => {
    document.body.innerHTML = `<div id="a"><textarea></textarea></div>`;
    const card = document.getElementById("a")!;
    expect(cardInUse(card)).toBe(false);
    card.querySelector("textarea")!.value = "Next week";
    expect(cardInUse(card)).toBe(true);
    card.innerHTML = `<button role="radio" aria-checked="true">A</button>`;
    expect(cardInUse(card)).toBe(true);
  });
});

describe("where a card goes back to", () => {
  const box = (x: number, width: number, height = 34) => ({ x, y: 700, left: x, right: x + width, top: 700, bottom: 700 + height, width, height }) as DOMRect;
  const dock = (inner: string) => {
    document.body.innerHTML = `<div id="dock">${inner}</div>`;
    return document.getElementById("dock")!;
  };
  const rail = `<div class="island-rail" data-raised><div class="island-rail-scroller" data-overflow-end><button id="tab"></button></div></div>`;
  const at = (tabX: number) => {
    const root = dock(rail);
    root.querySelector(".island-rail-scroller")!.getBoundingClientRect = () => box(100, 600);
    const tab = root.querySelector<HTMLElement>("#tab")!;
    tab.getBoundingClientRect = () => box(tabX, 120);
    return homeOf(root, tab);
  };

  it("its tab, while that can be seen", () => expect(at(200)).toMatchObject({ kind: "tab", box: { x: 200 } }));
  it("the side its tab is past", () => {
    expect(at(900)).toMatchObject({ kind: "edge", box: { x: 674 } });
    expect(at(-300)).toMatchObject({ kind: "edge", box: { x: 100 } });
  });
  it("Spectra's icon, while the island is folded into it", () => {
    const root = dock(`<button class="island-seal"></button>${rail}`);
    root.querySelector(".island-seal")!.getBoundingClientRect = () => box(500, 46, 46);
    expect(homeOf(root, null)).toMatchObject({ kind: "icon", box: { x: 500 } });
  });
});
