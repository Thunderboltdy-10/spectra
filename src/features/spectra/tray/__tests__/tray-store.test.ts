import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeNode } from "../../organization/tree-client";
import { cannotWords, stayedWords, trayTakes, type TrayRow } from "../tray-model";
import type { TrayItem } from "../tray-items";

const kept = new Map<string, string>();
vi.stubGlobal("window", {
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  addEventListener: () => undefined,
});

let store: typeof import("../tray-store");
beforeAll(async () => {
  store = await import("../tray-store");
});
beforeEach(() => {
  store.clearTray();
  kept.clear();
});

const artifact = (id: string, extra: Partial<TrayItem> = {}): TrayItem => ({ key: `artifact:${id}`, kind: "artifact", id, title: id, type: "document", ...extra });
const node = (value: Partial<TreeNode>) => ({ nodeId: "n", parentId: null, kind: "work", name: "Notes", orderKey: "a", pinned: false, isContainer: false, createdAt: 0, updatedAt: 0, activityAt: 0, ...value }) as TreeNode;

describe("The tray", () => {
  it("holds each thing once, however it was picked", () => {
    expect(store.addToTray([artifact("a"), artifact("b"), null])).toBe(2);
    expect(store.addToTray([artifact("a", { nodeId: "row" })])).toBe(0);
    expect(store.useTray.getState().items.map((item) => [item.id, item.nodeId])).toEqual([["a", "row"], ["b", undefined]]);
  });

  it("is written down as it changes, and gone when it is empty", () => {
    store.addToTray([artifact("a"), artifact("b")]);
    expect(JSON.parse(kept.get("spectra.tray.v1")!)).toHaveLength(2);
    store.removeFromTray(["artifact:a"]);
    expect(store.useTray.getState().items.map((item) => item.id)).toEqual(["b"]);
    expect(store.clearTray()).toHaveLength(1);
    expect(kept.has("spectra.tray.v1")).toBe(false);
  });

  it("stops at its limit without losing what is there", () => {
    store.addToTray(Array.from({ length: store.TRAY_LIMIT + 5 }, (_, index) => artifact(`a${index}`)));
    expect(store.useTray.getState().items).toHaveLength(store.TRAY_LIMIT);
    store.addToTray([artifact("a0", { nodeId: "row" })]);
    expect(store.useTray.getState().items[0]?.nodeId).toBe("row");
  });

  it("takes a reference as what it stands for, at the row it was picked", () => {
    const reference = node({ nodeId: "link", kind: "link", target: { available: true, kind: "work", nodeId: "home", sourceId: "a", typeKey: "document" } as TreeNode["target"] });
    expect(store.trayItemOf(reference)).toMatchObject({ key: "artifact:a", nodeId: "link", type: "document" });
    expect(store.trayItemOf(node({ kind: "link", target: { available: false } as TreeNode["target"] }))).toBeNull();
    expect(store.trayItemOf(node({ nodeId: "f", kind: "folder", isContainer: true }))).toMatchObject({ key: "folder:f", id: "f" });
  });

  it("shows a thing as picked at the row it was picked at, or anywhere when it was found by name", () => {
    const at = store.trayHolds([artifact("a", { nodeId: "one" })]);
    expect([at(node({ nodeId: "one", sourceId: "a" })), at(node({ nodeId: "two", sourceId: "a" }))]).toEqual([true, false]);
    const anywhere = store.trayHolds([artifact("a")]);
    expect(anywhere(node({ nodeId: "two", sourceId: "a" }))).toBe(true);
  });
});

describe("What the tray's actions take", () => {
  const folder: TrayRow = { item: { key: "folder:f", kind: "folder", id: "f", title: "Biology" }, node: node({ kind: "folder" }) };
  const work: TrayRow = { item: artifact("a"), node: node({ source: { owned: true } as TreeNode["source"] }) };
  const shared: TrayRow = { item: artifact("b"), node: null };

  it("takes what it can and says what stayed", () => {
    const tiles = trayTakes("tile", [folder, work, shared]);
    expect(tiles.taken).toEqual([work, shared]);
    expect(stayedWords("tile", tiles)).toBe("1 stayed: only artifacts open side by side.");
    expect(trayTakes("move", [folder, work, shared]).taken).toEqual([folder, work]);
  });

  it("says why when it can take none of it", () => {
    expect(trayTakes("tile", [folder]).taken).toEqual([]);
    expect(cannotWords("tile")).toBe("Only artifacts open side by side.");
  });

  it("opens no more than fit in one go", () => {
    const many = Array.from({ length: 30 }, (_, index): TrayRow => ({ item: artifact(`a${index}`), node: null }));
    const tiles = trayTakes("tile", many);
    expect(tiles.taken).toHaveLength(24);
    expect(stayedWords("tile", tiles)).toBe("6 stayed: 24 at a time.");
  });
});
