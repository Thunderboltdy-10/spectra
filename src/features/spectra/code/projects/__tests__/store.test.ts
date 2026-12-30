import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeAway, type askCode, type askWork, type CodeApp, type CodeEvent, type CodeProject } from "../protocol";
import { CodeStore, type CodeWorld } from "../store";

const project = (id: string, name = id): CodeProject => ({ id, name, path: `C:/${id}`, addedAt: 1 });
const app = (state: CodeApp["state"]): CodeApp => ({ state, command: null, address: null, port: null, framed: true, startedAt: 1, tail: "" });

type Fake = { sent: string[]; onopen: (() => void) | null; onmessage: ((event: { data: string }) => void) | null; onclose: (() => void) | null };

function setup(answers: Partial<Record<string, () => unknown>>) {
  const sockets: Fake[] = [];
  const asked: string[] = [];
  const answer = async (what: string) => {
    asked.push(what);
    if (!answers[what]) throw new CodeAway("Nothing there.");
    return answers[what]();
  };
  const world: CodeWorld = {
    session: () => "session",
    socket: () => {
      const fake = { sent: [] as string[], onopen: null, onmessage: null, onclose: null, close: () => undefined, send(words: string) { this.sent.push(words); } };
      sockets.push(fake);
      return fake as unknown as ReturnType<CodeWorld["socket"]>;
    },
    ask: answer as unknown as typeof askCode,
    work: answer as unknown as typeof askWork,
  };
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
    const { store, tell } = setup({ state: () => new Promise((resolve) => (give = resolve)) });
    store.follow();
    tell({ is: "ready" });
    tell({ is: "project", seq: 4, project: project("a", "old") }, { is: "project", seq: 6, project: project("b") });
    give({ projects: [project("a", "new")], seq: 5 });
    await settle();
    expect(store.now().projects.map((one) => one.name)).toEqual(["new", "b"]);
    tell({ is: "project-gone", seq: 7, projectId: "a" });
    expect(store.now().projects.map((one) => one.id)).toEqual(["b"]);
  });

  it("draws once for a message with many events", async () => {
    const { store, tell } = setup({ state: () => ({ projects: [], seq: 0 }) });
    store.follow();
    tell({ is: "ready" });
    await settle();
    const drawn = vi.fn();
    store.subscribe(drawn);
    tell({ is: "project", seq: 1, project: project("a") }, { is: "project", seq: 2, project: project("b") });
    expect(drawn).toHaveBeenCalledTimes(1);
  });

  it("knows what runs, and keeps what an app said last when it ended", async () => {
    let live: Record<string, CodeApp> = { a: app("running") };
    const { store, tell } = setup({ state: () => ({ projects: [project("a")], seq: 0 }), apps: () => ({ kinds: { a: { kind: "Website", start: null, page: "index.html" } }, live }) });
    store.follow();
    tell({ is: "ready" });
    await settle();
    expect(store.now().apps.a?.state).toBe("running");
    expect(store.now().kinds.a?.kind).toBe("Website");
    tell({ is: "app", seq: 1, projectId: "a", app: app("failed") });
    live = {};
    await store.readApps();
    expect(store.now().apps.a?.state).toBe("failed");
    tell({ is: "app", seq: 2, projectId: "a", app: null });
    expect(store.now().apps.a).toBeUndefined();
  });

  it("says so when the desktop app goes, and comes back by itself", async () => {
    let there = true;
    const { store, sockets, tell } = setup({ state: () => { if (!there) throw new CodeAway("gone"); return { projects: [project("a")], seq: 1 }; } });
    store.follow();
    tell({ is: "ready" });
    await settle();
    there = false;
    sockets.at(-1)!.onclose!();
    await vi.advanceTimersByTimeAsync(1_000);
    sockets.at(-1)!.onclose!();
    await settle();
    expect(store.now().phase).toBe("away");
    there = true;
    await vi.advanceTimersByTimeAsync(2_000);
    tell({ is: "ready" });
    await settle();
    expect(store.now()).toMatchObject({ phase: "ready", projects: [{ id: "a" }] });
  });

  it("reads again after it missed some, and says again which files are in front after it was cut off", async () => {
    const { store, sockets, asked, tell } = setup({ state: () => ({ projects: [], seq: 1 }) });
    store.follow();
    tell({ is: "ready" });
    await settle();
    store.show({ at: { project: "a" }, known: { "a.txt": "1" } });
    asked.length = 0;
    tell({ is: "missed" });
    await settle();
    expect(asked).toEqual(["state", "apps"]);
    sockets[0]!.onclose!();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onopen!();
    tell({ is: "ready" });
    expect(sockets[1]!.sent).toEqual([JSON.stringify({ session: "session" }), JSON.stringify({ files: { at: { project: "a" }, known: { "a.txt": "1" } } })]);
  });

  it("stops knocking once nothing shows it", async () => {
    const { store, sockets } = setup({ state: () => ({ projects: [], seq: 0 }) });
    const leave = store.follow();
    sockets[0]!.onclose!();
    leave();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sockets).toHaveLength(1);
  });
});
