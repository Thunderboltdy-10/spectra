import { describe, expect, it } from "vitest";
import { answerFromIndex, type IndexRow } from "../library-index/index-query";

function row(nodeId: string, patch: Partial<IndexRow> = {}): IndexRow {
  return {
    nodeId, parentId: null, kind: "work", name: nodeId, orderKey: nodeId, pinned: false, isContainer: false,
    createdAt: 0, updatedAt: 0, activityAt: 0, ...patch,
  };
}

const rows = new Map<string, IndexRow>(
  [
    row("bio", { kind: "folder", isContainer: true, name: "Biology", orderKey: "a2" }),
    row("hist", { kind: "folder", isContainer: true, name: "History", orderKey: "a1" }),
    row("essay", { parentId: "bio", name: "Cell essay", orderKey: "b1", activityAt: 30, typeKey: "document" }),
    row("deck", { parentId: "bio", name: "Cells deck", orderKey: "b0", activityAt: 50, typeKey: "slides", pinned: true }),
    row("chat", { parentId: "bio", kind: "thread", name: "Cell chat", orderKey: "b2", activityAt: 70 }),
    row("old", { parentId: "bio", name: "Old cell notes", orderKey: "b3", activityAt: 90, trashedAt: 5 }),
    row("shared", { parentId: "hist", name: "War essay", activityAt: 10, source: { updatedAt: 0, available: true, owned: false, shared: true } }),
  ].map((r) => [r.nodeId, r]),
);
const names = (list: IndexRow[]) => list.map((r) => r.name);

describe("Lists from the Library index on the device", () => {
  it("orders a folder the way the server does", () => {
    expect(names(answerFromIndex(rows, { kind: "children", parentId: null }))).toEqual(["History", "Biology"]);
    expect(names(answerFromIndex(rows, { kind: "children", parentId: "bio", withoutThreads: true }))).toEqual(["Cells deck", "Cell essay"]);
    expect(names(answerFromIndex(rows, { kind: "children", parentId: "bio", sortKey: "updated", direction: "desc" }))).toEqual(["Cell chat", "Cells deck", "Cell essay"]);
    expect(names(answerFromIndex(rows, { kind: "children", parentId: "bio", sortKey: "name" }))).toEqual(["Cell chat", "Cell essay", "Cells deck"]);
    expect(names(answerFromIndex(rows, { kind: "children", parentId: "bio", sortKey: "type", withoutThreads: true }))).toEqual(["Cell essay", "Cells deck"]);
  });

  it("leaves out trashed rows, hidden types and other types when filtered", () => {
    expect(names(answerFromIndex(rows, { kind: "children", parentId: "bio", hiddenTypes: ["slides"], withoutThreads: true }))).toEqual(["Cell essay"]);
    expect(names(answerFromIndex(rows, { kind: "children", parentId: "bio", typeFilter: "slides" }))).toEqual(["Cells deck"]);
  });

  it("finds names by their words, starts first, with where each lives", () => {
    const found = answerFromIndex(rows, { kind: "search", term: "cell" });
    expect(names(found)).toEqual(["Cell chat", "Cells deck", "Cell essay"]);
    expect(found[0]?.parentPath).toEqual(["Biology"]);
    expect(names(answerFromIndex(rows, { kind: "search", term: "essay", scopeNodeId: "hist" }))).toEqual(["War essay"]);
    expect(answerFromIndex(rows, { kind: "search", term: "  " })).toEqual([]);
  });

  it("answers quick views, leaving works owned by others to the live check", () => {
    expect(names(answerFromIndex(rows, { kind: "quick", view: "recent", kinds: ["work"] }))).toEqual(["Cells deck", "Cell essay"]);
    expect(names(answerFromIndex(rows, { kind: "quick", view: "favorites" }))).toEqual(["Cells deck"]);
    expect(answerFromIndex(rows, { kind: "quick", view: "shared" })).toEqual([]);
  });

  it("stops at the first paint's size", () => {
    expect(answerFromIndex(rows, { kind: "search", term: "cell" }, 1)).toHaveLength(1);
  });
});
