import { beforeEach, describe, expect, it, vi } from "vitest";
const io = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("./io", async (original) => ({ ...(await original<typeof import("./io")>()), query: io.query }));
import { environmentRefresher, readThreadHistory } from "./environment";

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

describe("a reply that broke off", () => {
  beforeEach(() => io.query.mockReset());

  it("stands in the history with the steps it took and the words it wrote", async () => {
    io.query.mockResolvedValue({
      messages: [
        { role: "user", content: "Summarise my biology notes", runId: "r1", createdAt: 1, brokeOff: { text: "Cells are", work: ["read_item({\"id\":\"n1\"}) done"] } },
        { role: "user", content: "continue", runId: "r2", createdAt: 2 },
      ],
    });
    const history = await readThreadHistory("u", "t1", "r2");
    expect(history.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    const note = String(history.messages[1]!.content);
    expect(note).toContain("broke off");
    expect(note).toContain("read_item");
    expect(note).toContain("Cells are");
  });
});
