import { describe, expect, it, vi } from "vitest";
import type { TakePages } from "../paper";

const sheet = (number: number) => ({ element: { number }, width: 100, height: 100 });

vi.mock("../paper-load", () => ({ loadPaperWork: async () => ({ title: "Results" }) }));
vi.mock("../paper-out", () => ({ pagePng: async (page: { element: { number: number } }) => new Uint8Array([page.element.number]) }));
// A sheet of eleven printed pages, handed over eight at a time as paper.tsx does.
vi.mock("../paper", () => ({
  withPaper: async (_work: unknown, take: TakePages) => {
    const all = Array.from({ length: 11 }, (_, index) => sheet(index + 1)) as never[];
    for (let at = 0; at < all.length; at += 8) await take(all.slice(at, at + 8), { before: at, total: all.length });
  },
}));

import { drawArtifactPage, drawArtifactPages } from "../draw-page";

const work = { artifactId: "a", title: "Results", kind: "sheets" } as never;

describe("the pages of a long sheet", () => {
  it("are counted and numbered over the whole of it", async () => {
    const choose = vi.fn(() => [10, 2]);
    const { drawn, pages } = await drawArtifactPages(work, choose);
    expect(choose.mock.calls).toEqual([[11]]);
    expect(pages).toBe(11);
    expect(drawn.map(({ page, png }) => [page, png[0]])).toEqual([[10, 10], [2, 2]]);
  });

  it("reach the last one", async () => {
    expect(await drawArtifactPage(work, 40)).toMatchObject({ page: 11, pages: 11 });
  });
});
