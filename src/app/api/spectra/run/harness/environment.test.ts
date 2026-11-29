import { beforeEach, describe, expect, it, vi } from "vitest";
const io = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("./io", async (original) => ({ ...(await original<typeof import("./io")>()), query: io.query }));
import { environmentRefresher } from "./environment";

const app = { schoolAdmin: false, operator: false, hasSchool: true, desktop: false };

describe("the environment between the model's turns", () => {
  beforeEach(() => io.query.mockReset());

  it("reads the desktop app's state at most once a minute, and reports only a change", async () => {
    let now = 0;
    const refresh = environmentRefresher("actor", { bridge: "not set up", app }, () => now);
    expect(await refresh()).toBeNull();
    expect(io.query).not.toHaveBeenCalled();
    now = 61_000;
    io.query.mockResolvedValueOnce([]);
    expect(await refresh()).toBeNull();
    now = 122_000;
    io.query.mockResolvedValueOnce([{ name: "Laptop", lastSeenAt: now }]);
    expect(await refresh()).toEqual({ bridge: "online (Laptop)", app: { ...app, desktop: true } });
    expect(io.query).toHaveBeenCalledTimes(2);
  });
});
