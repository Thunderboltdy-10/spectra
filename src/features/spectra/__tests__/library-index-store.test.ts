import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import type { ConvexReactClient } from "convex/react";
import { LibraryIndex } from "../library-index/library-index";
import type { IndexRow } from "../library-index/index-query";
import { ACCOUNT_SCOPE_KEY } from "@/lib/account-storage-scope";

function row(nodeId: string, name = nodeId): IndexRow {
  return { nodeId, parentId: null, kind: "folder", name, orderKey: nodeId, pinned: false, isContainer: true, createdAt: 0, updatedAt: 0, activityAt: 0 };
}

type Answer = { page: IndexRow[]; removed: string[]; reload: boolean; at: number; isDone: boolean; continueCursor: string };
function server(answers: Answer[]) {
  const asked: unknown[] = [];
  const client = { query: vi.fn(async (_ref: unknown, args: unknown) => { asked.push(args); return answers.shift(); }) };
  return { client: client as unknown as ConvexReactClient, asked };
}

let storage: Map<string, string>;
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  storage = new Map([[ACCOUNT_SCOPE_KEY, "account-a"]]);
  vi.stubGlobal("window", { localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) } });
});
afterEach(() => vi.unstubAllGlobals());

describe("The Library index kept on the device", () => {
  it("builds from a full catch-up, keeps it, and reads it back on the next visit", async () => {
    const first = new LibraryIndex();
    await first.open();
    const { client, asked } = server([
      { page: [row("a", "Biology")], removed: [], reload: true, at: 100_000, isDone: false, continueCursor: "c1" },
      { page: [row("b", "History")], removed: [], reload: true, at: 100_000, isDone: true, continueCursor: "c2" },
    ]);
    await first.catchUp(client);
    expect(asked).toEqual([
      { since: undefined, paginationOpts: { cursor: null, numItems: 500 } },
      { since: undefined, paginationOpts: { cursor: "c1", numItems: 500 } },
    ]);
    expect(first.answerNow({ kind: "children", parentId: null }).map((r) => r.name)).toEqual(["Biology", "History"]);

    const next = new LibraryIndex();
    await next.open();
    expect(next.size).toBe(2);
    const later = server([{ page: [row("a", "Biology HL")], removed: ["b"], reload: false, at: 200_000, isDone: true, continueCursor: "" }]);
    await next.catchUp(later.client);
    // The cursor is when the last catch-up began, less the overlap.
    expect(later.asked[0]).toEqual({ since: 90_000, paginationOpts: { cursor: null, numItems: 500 } });
    expect(next.answerNow({ kind: "children", parentId: null }).map((r) => r.name)).toEqual(["Biology HL"]);
  });

  it("starts over for another account", async () => {
    const mine = new LibraryIndex();
    await mine.open();
    await mine.catchUp(server([{ page: [row("a")], removed: [], reload: true, at: 1, isDone: true, continueCursor: "" }]).client);
    storage.set(ACCOUNT_SCOPE_KEY, "account-b");
    const theirs = new LibraryIndex();
    await theirs.open();
    expect(theirs.size).toBe(0);
  });

  it("takes live rows in and lets a whole folder drop what left it", async () => {
    const index = new LibraryIndex();
    await index.open();
    index.upsert([{ ...row("a"), parentPath: ["Somewhere"] }, row("b")]);
    expect(index.answerNow({ kind: "children", parentId: null })[0]).not.toHaveProperty("parentPath");
    index.remove(["b"]);
    expect(index.size).toBe(1);
  });

  it("forgets everything when cleared", async () => {
    const index = new LibraryIndex();
    await index.open();
    await index.catchUp(server([{ page: [row("a")], removed: [], reload: true, at: 1, isDone: true, continueCursor: "" }]).client);
    index.clear();
    expect(index.size).toBe(0);
    const again = new LibraryIndex();
    await again.open();
    expect(again.size).toBe(0);
  });

  it("stays out of the way on a weak device", async () => {
    vi.stubGlobal("navigator", { deviceMemory: 2 });
    const index = new LibraryIndex();
    await index.open();
    const { client } = server([]);
    await index.catchUp(client);
    expect(client.query).not.toHaveBeenCalled();
    index.upsert([row("a")]);
    expect(index.size).toBe(1);
  });
});
