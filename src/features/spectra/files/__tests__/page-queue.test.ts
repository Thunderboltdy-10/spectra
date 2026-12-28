import { expect, it } from "vitest";
import { createPageQueue } from "../page-queue";

it("draws one page at a time, the nearest to the reader first, and forgets one that left", async () => {
  const queue = createPageQueue();
  const drawn: number[] = [];
  let reading = 0;
  let atOnce = 0;
  const draw = (page: number) => async () => {
    expect(++atOnce).toBe(1);
    await Promise.resolve();
    drawn.push(page);
    // Scrolled while the first page was being drawn.
    if (page === 0) reading = 3;
    atOnce -= 1;
    if (page === 3) throw new Error("A page that can't be drawn doesn't hold up the rest.");
  };
  const leave = [2, 1, 0, 3, 4].map((page) => queue.add(() => Math.abs(page - reading), draw(page)));
  leave[4]!();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(drawn).toEqual([0, 3, 2, 1]);
});
