import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeAway, type askCode, type CodeEvent, type CodeItem, type CodeThread } from "../protocol";
import { CodeStore, withItem, type CodeWorld } from "../store";

const thread = (id: string, updatedAt = 1): CodeThread => ({
  id, projectId: "p", agent: "codex", title: id, model: null, effort: null, mode: "ask", place: "folder", branch: null, status: "idle", createdAt: 1, updatedAt,
});
const reply = (id: string, order: number, text = ""): CodeItem => ({ id, kind: "reply", state: "running", at: 1, order, text });

type Fake = { sent: string[]; onopen: (() => void) | null; onmessage: ((event: { data: string }) => void) | null; onclose: (() => void) | null };

function setup(answers: Partial<Record<string, () => unknown>>) {
  const sockets: Fake[] = [];
  const asked: string[] = [];
  const world = {
    session: () => "session",
    socket: () => {
      const fake = { sent: [] as string[], onopen: null, onmessage: null, onclose: null, close: () => undefined, send(words: string) { this.sent.push(words); } };
      sockets.push(fake);
      return fake;
    },
    ask: (async (what: string) => {
      asked.push(what);
      return answers[what]?.();
    }) as unknown as typeof askCode,
  } as unknown as CodeWorld;
  const store = new CodeStore(world);
  const tell = (...events: CodeEvent[]) => sockets.at(-1)!.onmessage!({ data: JSON.stringify(events) });
  return { store, sockets, asked, tell };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("what the Code page knows", () => {
  it("leaves out what was already in what it read, and keeps what came while it was reading", async () => {
    let give: (value: unknown) => void = () => undefined;
    const { store, tell } = setup({
      state: () => ({ projects: [], threads: [thread("t")], seq: 5 }),
      read: () => new Promise((resolve) => (give = resolve)),
    });
    store.follow();
    store.watch("t");
    tell({ is: "ready" });
    tell({ is: "watching", threadId: "t" });
    await settle();
    // Told while the thread is on its way: the first is in it already, the second is not.
    tell({ is: "more", seq: 9, threadId: "t", id: "r", text: "lo" }, { is: "more", seq: 11, threadId: "t", id: "r", text: " there" });
    give({ thread: thread("t"), items: [reply("r", 1, "Hello")], more: false, seq: 10 });
    await settle();
    expect(store.now().open?.items[0]?.text).toBe("Hello there");
    tell({ is: "more", seq: 12, threadId: "t", id: "r", text: "!" }, { is: "more", seq: 13, threadId: "other", id: "r", text: "?" });
    expect(store.now().open?.items[0]?.text).toBe("Hello there!");
  });

  it("draws once for a message with many events", async () => {
    const { store, tell } = setup({ state: () => ({ projects: [], threads: [], seq: 0 }) });
    store.follow();
    tell({ is: "ready" });
    await settle();
    const drawn = vi.fn();
    store.subscribe(drawn);
    tell({ is: "thread", seq: 1, thread: thread("a", 1) }, { is: "thread", seq: 2, thread: thread("b", 2) }, { is: "thread", seq: 3, thread: thread("a", 3) });
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(store.now().threads.map((row) => row.id)).toEqual(["a", "b"]);
  });

  it("says so when the desktop app goes, keeps the open thread, and comes back by itself", async () => {
    let there = true;
    const answer = <T,>(value: T) => () => { if (!there) throw new CodeAway("gone"); return value; };
    const { store, sockets, tell } = setup({ state: answer({ projects: [], threads: [thread("t")], seq: 1 }), read: answer({ thread: thread("t"), items: [], more: false, seq: 1 }) });
    store.follow();
    store.watch("t");
    tell({ is: "ready" });
    tell({ is: "watching", threadId: "t" });
    await settle();
    there = false;
    sockets.at(-1)!.onclose!();
    await vi.advanceTimersByTimeAsync(1_000);
    sockets.at(-1)!.onclose!();
    await settle();
    expect(store.now()).toMatchObject({ phase: "away", missing: null });
    there = true;
    await vi.advanceTimersByTimeAsync(2_000);
    tell({ is: "ready" });
    await settle();
    expect(store.now()).toMatchObject({ phase: "ready", open: { id: "t" } });
  });

  it("reads everything again after it was cut off or missed some", async () => {
    const { store, sockets, asked, tell } = setup({ state: () => ({ projects: [], threads: [thread("t")], seq: 1 }), read: () => ({ thread: thread("t"), items: [], more: false, seq: 1 }) });
    store.watch("t");
    store.follow();
    tell({ is: "ready" });
    tell({ is: "watching", threadId: "t" });
    await settle();
    asked.length = 0;
    tell({ is: "missed" });
    await settle();
    expect(asked.sort()).toEqual(["read", "state"]);
    sockets[0]!.onclose!();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onopen!();
    tell({ is: "ready" });
    // The thread in front is asked for again on the new line.
    expect(sockets[1]!.sent).toEqual([JSON.stringify({ session: "session" }), JSON.stringify({ watch: "t" })]);
  });

  it("stops knocking once nothing shows it", async () => {
    const { store, sockets } = setup({ state: () => ({ projects: [], threads: [], seq: 0 }) });
    const leave = store.follow();
    sockets[0]!.onclose!();
    leave();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sockets).toHaveLength(1);
  });

  it("puts an item in its place", () => {
    const items = withItem(withItem(withItem([], reply("b", 2)), reply("c", 3)), reply("a", 1));
    expect(items.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(withItem(items, reply("b", 2, "new"))[1]!.text).toBe("new");
  });
});
