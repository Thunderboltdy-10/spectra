import { describe, expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({ useMutation: vi.fn(), useQuery: vi.fn(), useConvexAuth: vi.fn() }));
const { dueAt } = await import("../shared-online");

describe("when a page sends something in a shared place online itself", () => {
  const row = { at: 100_000 };
  it("gives the desktop app its time first", () => expect(dueAt(row, undefined, false, 0)).toBe(120_000));
  it("waits until nobody has touched one that is open here", () => {
    expect(dueAt(row, undefined, true, 0)).toBe(115_000);
    expect(dueAt(row, undefined, true, 140_000)).toBe(155_000);
  });
  it("waits longer after each try, and stops after a few", () => {
    expect(dueAt(row, { count: 1, at: 200_000 }, false, 0)).toBe(260_000);
    expect(dueAt(row, { count: 3, at: 200_000 }, false, 0)).toBe(440_000);
    expect(dueAt(row, { count: 4, at: 200_000 }, false, 0)).toBe(Infinity);
  });
});
