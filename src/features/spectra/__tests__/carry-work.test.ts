// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { carryWork } from "../collaboration/carry-work";
import { __resetHands } from "../hand/hand";

// jsdom has no CSS.escape; the ids here need none.
beforeEach(() => {
  if (!globalThis.CSS?.escape) vi.stubGlobal("CSS", { escape: (value: string) => value });
});

afterEach(() => {
  __resetHands();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function box(element: Element, left: number, top: number, width: number, height: number) {
  element.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
}

it("the one cursor comes to the card, picks it up by the corner and sets it down in its place", () => {
  let now = 0;
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  const advance = (to: number) => {
    now = to;
    frames.splice(0).forEach((callback) => callback(now));
  };
  const card = document.createElement("div");
  card.setAttribute("data-work-source", "sim");
  card.textContent = "Spring–mass simulation";
  document.body.append(card);
  box(card, 40, 300, 280, 56);

  carryWork({
    workId: "sim",
    flightMs: 1_000,
    target: () => ({ left: 700, top: 200, width: 560, height: 220 }),
    hand: { actorId: "run", look: { name: "Pablo's AI" } },
  });
  const hand = document.querySelector<HTMLElement>(".spectra-hand")!;
  const ghost = document.querySelector<HTMLElement>(".spectra-carry-ghost")!;
  expect(document.querySelectorAll(".spectra-hand")).toHaveLength(1);
  expect(hand.textContent).toBe("Pablo's AI");
  // Coming to the card, nothing is carried yet.
  advance(150);
  expect(ghost.style.opacity).toBe("0");
  expect(card.getAttribute("data-carry-source")).toBeNull();
  // Picked up: the card is lifted, the copy hangs from the corner.
  advance(560);
  expect(card.getAttribute("data-carry-source")).toBe("lifted");
  expect(ghost.style.opacity).toBe("1");
  // Set down: the copy goes, the card is back.
  advance(1_000);
  expect(document.querySelector(".spectra-carry-ghost")).toBeNull();
  expect(card.getAttribute("data-carry-source")).toBeNull();
});

it("with no card on screen, nothing is drawn by hand", () => {
  carryWork({ workId: "missing", flightMs: 1_000, target: () => null });
  expect(document.querySelector(".spectra-hand")).toBeNull();
});
