// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetHands, handOf, handOut, setWatchedHand } from "../hand";
import { registerPanned, type PanView } from "../pan";
import { placeOf } from "../place";

vi.mock("../../life/use-life", () => ({ markCause: vi.fn() }));

const box = (left: number, top: number, width: number, height: number) => ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) }) as DOMRect;
const put = (tag: string, rect: () => DOMRect, parent: Element = document.body) => {
  const element = document.createElement(tag);
  element.getBoundingClientRect = rect;
  parent.append(element);
  return element;
};
const shown = () => document.querySelector<HTMLElement>(".spectra-hand")?.dataset.shown;
const at = () => document.querySelector<HTMLElement>(".spectra-hand")?.style.transform.match(/-?[\d.]+/g)?.slice(1, 3).map(Number);

describe("Spectra's cursor on the page", () => {
  let over: Element | null = null;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance", "Date"] });
    over = null;
    document.elementFromPoint = () => over;
  });
  afterEach(() => {
    __resetHands();
    vi.advanceTimersByTime(400);
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("reaches a control, shows the press, and leaves the person's focus and page alone", async () => {
    const field = put("input", () => box(0, 0, 100, 20));
    field.focus();
    const click = vi.fn();
    const button = put("button", () => box(400, 300, 80, 30));
    button.addEventListener("click", click);
    over = button;
    const hand = handOf("run");
    const reached = hand.aim("press", placeOf(button));
    await vi.advanceTimersByTimeAsync(600);
    expect(await reached).toBe("there");
    expect(shown()).toBe("true");
    const press = hand.press();
    expect(button.dataset.spectraHand).toBe("down");
    await vi.advanceTimersByTimeAsync(300);
    await press;
    expect(button.dataset.spectraHand).toBeUndefined();
    expect(click).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
  });

  it("still reaches the next control after it left the page in between", async () => {
    const button = put("button", () => box(400, 300, 80, 30));
    over = button;
    const hand = handOf("run");
    void hand.aim("one", placeOf(button));
    await vi.advanceTimersByTimeAsync(600);
    hand.leave();
    const reached = vi.fn();
    void hand.aim("two", placeOf(button)).then(reached);
    await vi.advanceTimersByTimeAsync(900);
    expect(reached).toHaveBeenCalledWith("there");
    expect(handOut("run")).toBe(hand);
  });

  it("is not shown over a header, a dialog or the page around a scrolled-away place", async () => {
    const page = put("div", () => box(0, 100, 800, 400));
    page.style.overflow = "auto";
    let top = 200;
    const row = put("button", () => box(50, top, 200, 30), page);
    over = row;
    const hand = handOf("run");
    void hand.aim("row", placeOf(row));
    await vi.advanceTimersByTimeAsync(600);
    expect(shown()).toBe("true");
    // Scrolled up under the header: outside the part of the window the page shows in.
    top = 40;
    await vi.advanceTimersByTimeAsync(40);
    expect(shown()).toBe("false");
    top = 260;
    await vi.advanceTimersByTimeAsync(40);
    expect(shown()).toBe("true");
    expect(at()![1]).toBeCloseTo(260 + 30 * 0.55 - 2, 0);
    // Something the person opened lies over it.
    over = put("div", () => box(0, 0, 800, 600));
    await vi.advanceTimersByTimeAsync(200);
    expect(shown()).toBe("false");
  });

  it("says a place out of sight is unseen, and only a watched hand goes there and brings the page", async () => {
    const page = put("div", () => box(0, 0, 800, 400));
    page.style.overflowY = "auto";
    Object.defineProperties(page, { scrollHeight: { value: 3_000 }, clientHeight: { value: 400 }, clientWidth: { value: 800 }, scrollWidth: { value: 800 } });
    const row: HTMLElement = put("button", () => box(50, 1_500 - page.scrollTop, 200, 30), page);
    over = row;
    expect(await handOf("run").aim("row", placeOf(row))).toBe("unseen");
    await vi.advanceTimersByTimeAsync(500);
    expect(page.scrollTop).toBe(0);
    setWatchedHand("run");
    void handOf("run").aim("again", placeOf(row));
    await vi.advanceTimersByTimeAsync(2_500);
    expect(page.scrollTop).toBeGreaterThan(1_100);
    expect(shown()).toBe("true");
    // The person takes the page back: it stays exactly where it is.
    setWatchedHand(null);
    page.scrollTop = 0;
    await vi.advanceTimersByTimeAsync(300);
    expect(page.scrollTop).toBe(0);
    expect(shown()).toBe("false");
  });

  it("shows all of a board once it has nothing to do there, also when the note it wrote was drawn anew", async () => {
    const board = put("div", () => box(0, 0, 800, 600));
    let view: PanView = { x: 0, y: 0, zoom: 1 };
    const whole = { x: -200, y: -100, zoom: 0.5 };
    registerPanned(board, { view: () => view, paint: (next) => (view = next), whole: () => whole });
    const note = put("article", () => box((300 - view.x) * view.zoom, (200 - view.y) * view.zoom, 120 * view.zoom, 60 * view.zoom), board);
    over = note;
    setWatchedHand("run");
    const hand = handOf("run");
    const place = placeOf(note);
    void hand.aim("note", { ...place, on: () => note });
    await vi.advanceTimersByTimeAsync(900);
    expect(view.zoom).toBe(1);
    note.remove();
    await vi.advanceTimersByTimeAsync(600);
    expect(view.zoom).toBe(1);
    hand.rest(20_000);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(view.zoom).toBeCloseTo(whole.zoom, 1);
    expect(Math.abs(view.x - whole.x)).toBeLessThan(8);
  });

  it("keeps its way when the same place is given again, and goes once it has nothing to do", async () => {
    const button = put("button", () => box(400, 300, 80, 30));
    over = button;
    const hand = handOf("run");
    void hand.aim("one", placeOf(button));
    await vi.advanceTimersByTimeAsync(40);
    void hand.aim("one", placeOf(button), "write");
    expect(document.querySelector<HTMLElement>(".spectra-hand-caret")?.dataset.shown).toBe("false");
    await vi.advanceTimersByTimeAsync(500);
    hand.rest(100);
    await vi.advanceTimersByTimeAsync(500);
    expect(handOut("run")).toBeUndefined();
    expect(document.querySelector(".spectra-hand")).toBeNull();
  });
});
