// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cardGoes, lightAt, wayOf } from "../card-light";

const bar = { left: 400, right: 1080, top: 787, bottom: 843, radius: 16 };
const card = { left: 532, right: 972, top: 500, bottom: 731, radius: 12 };

/** The ends of a path's pieces, which are lines and quarter circles. */
function ends(d: string) {
  let x = 0;
  let y = 0;
  return [...d.matchAll(/([MHVA])([^MHVA]*)/g)].map(([, kind, rest]) => {
    const numbers = rest!.trim().split(/\s+/).map(Number);
    if (kind === "H") x = numbers[0]!;
    else if (kind === "V") y = numbers[0]!;
    else [x, y] = numbers.slice(-2) as [number, number];
    return [x, y] as const;
  });
}

describe("the light that draws a card", () => {
  it("sets off from both ends of the island's top border and meets under the card", () => {
    const way = wayOf(bar, card);
    const [left, right] = [ends(way.left.d), ends(way.right.d)];
    expect([left[0]![0], right[0]![0]]).toEqual([400, 1080]);
    expect(left.at(-1)).toEqual(right.at(-1));
    expect(left.at(-1)![0]).toBe(752);
    expect(left.at(-1)![1]).toBeLessThan(787);
    expect(ends(way.climb.d)[0]).toEqual(left.at(-1));
  });

  it("goes round the card anticlockwise and closes its border", () => {
    const points = ends(wayOf(bar, card).ring.d);
    expect(points.at(-1)).toEqual(points[0]);
    // Shoelace, with y downwards: below zero is anticlockwise as it is seen.
    const area = points.reduce((sum, [x, y], index) => {
      const [nextX, nextY] = points[(index + 1) % points.length]!;
      return sum + x * nextY - nextX * y;
    }, 0);
    expect(area).toBeLessThan(0);
    expect(Math.min(...points.map(([, y]) => y))).toBe(500.5);
    expect(Math.max(...points.map(([x]) => x))).toBe(971.5);
  });

  it("goes up under the card as far as the island reaches, also from the small icon", () => {
    const beside = { ...card, left: 420, right: 740 };
    expect(ends(wayOf(bar, beside).left.d).at(-1)![0]).toBe(580);
    const icon = { left: 700, right: 740, top: 800, bottom: 840, radius: 20 };
    const way = wayOf(icon, card);
    expect(ends(way.left.d).at(-1)).toEqual(ends(way.right.d).at(-1));
    for (const { length } of [way.left, way.right, way.climb, way.ring]) expect(length).toBeGreaterThan(0);
  });

  it("only goes forwards, and round only once the two have met", () => {
    expect([lightAt(0), lightAt(1)]).toEqual([{ met: 0, round: 0 }, { met: 1, round: 1 }]);
    for (let t = 0.01; t <= 1; t += 0.01) {
      expect(lightAt(t).round).toBeGreaterThanOrEqual(lightAt(t - 0.01).round);
      if (lightAt(t).round > 0) expect(lightAt(t).met).toBe(1);
    }
  });
});

describe("a card that goes", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("leaves nothing behind", () => {
    vi.useFakeTimers();
    document.body.innerHTML = `<div data-island-dock><div id="card" role="dialog" data-island-question><textarea></textarea></div></div>`;
    const element = document.getElementById("card")!;
    element.getBoundingClientRect = () => ({ x: 400, y: 500, left: 400, right: 800, top: 500, bottom: 600, width: 400, height: 100 }) as DOMRect;
    cardGoes(element);
    expect(document.querySelectorAll("textarea")).toHaveLength(2);
    vi.advanceTimersByTime(400);
    expect(document.querySelectorAll("textarea")).toHaveLength(1);
  });
});
