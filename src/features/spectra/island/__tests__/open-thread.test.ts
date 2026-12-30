import { describe, expect, it, vi } from "vitest";
import { pendingRunTab } from "../island-model";
import { openThreadFrom } from "../open-thread";

const ways = (side = true) => ({ seen: vi.fn(), side: vi.fn(() => side), full: vi.fn() });

describe("opening a tab's thread", () => {
  it("does nothing for one that isn't made yet", () => {
    const sent = pendingRunTab({ id: "1", prompt: "Hi", startedAt: 1 });
    const all = { ...ways(), card: vi.fn(), page: vi.fn() };
    openThreadFrom({ runId: sent.runId, threadId: sent.threadId, title: "Hi" }, all);
    for (const way of Object.values(all)) expect(way).not.toHaveBeenCalled();
  });

  it("goes beside the page, and to its own page where nothing takes it", () => {
    const thread = { runId: "r", threadId: "t", title: "Etna" };
    const beside = ways();
    openThreadFrom(thread, beside);
    expect(beside.seen).toHaveBeenCalledWith("r");
    expect(beside.full).not.toHaveBeenCalled();
    const alone = ways(false);
    openThreadFrom(thread, alone);
    expect(alone.full).toHaveBeenCalledWith("t");
    const own = { ...ways(), page: vi.fn() };
    openThreadFrom(thread, own);
    expect(own.page).toHaveBeenCalledWith("r", "t", "Etna");
    expect(own.side).not.toHaveBeenCalled();
  });
});
