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

describe("what an earlier reply read", () => {
  beforeEach(() => io.query.mockReset());

  it("follows the reply in the history, so a follow-up knows what is already known", async () => {
    io.query.mockResolvedValue({
      messages: [
        { role: "user", content: "Where is my EE?", runId: "r1", createdAt: 1 },
        { role: "assistant", content: "Your first draft is done.", runId: "r1", createdAt: 2, readDigest: '- search_library {"query":"EE"}: Essay draft (id w1)' },
        { role: "user", content: "And the next step?", runId: "r2", createdAt: 3 },
      ],
    });
    const history = await readThreadHistory("u", "t1", "r2");
    const reply = history.messages.find((message) => message.role === "assistant");
    expect(reply?.content).toContain("Your first draft is done.");
    expect(reply?.content).toContain("What I read for this reply");
    expect(reply?.content).toContain("Essay draft (id w1)");
  });

  it("keeps the sources earlier replies found, so citing them again links them", async () => {
    io.query.mockResolvedValue({
      messages: [
        { role: "user", content: "Kyoto?", runId: "r1", createdAt: 1 },
        {
          role: "assistant", content: "It came in 2005.", runId: "r1", createdAt: 2,
          sources: [{ id: "s1", title: "UN", url: "https://un.org/kyoto" }],
          readDigest: '- web_search {"query":"Kyoto"}: [source s1] UN — https://un.org/kyoto; [source s2] BBC — https://bbc.co.uk/kyoto',
        },
        { role: "user", content: "Who left it?", runId: "r2", createdAt: 3 },
      ],
    });
    const history = await readThreadHistory("u", "t1", "r2");
    expect(history.earlierSources).toEqual([
      { id: "s1", title: "UN", url: "https://un.org/kyoto" },
      { id: "s2", title: "BBC", url: "https://bbc.co.uk/kyoto" },
    ]);
  });
});
