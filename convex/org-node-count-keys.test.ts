import { describe, expect, it } from "vitest";
import type { Doc, Id } from "./_generated/dataModel";
import { orgNodeAggregates, orgNodeCountIdentity, type OrgNodeCountKind } from "./orgNodeAggregates";

const KINDS: OrgNodeCountKind[] = ["type", "workspace", "parent"];

const node = (patch: Partial<Doc<"orgNodes">> = {}) =>
  ({
    _id: "n1" as Id<"orgNodes">,
    _creationTime: 1,
    accountId: "a1" as Id<"accounts">,
    parentId: "p1" as Id<"orgNodes">,
    kind: "work",
    name: "Essay",
    orderKey: "a0",
    typeKey: "document",
    workspaceContextId: "w1" as Id<"spectraWorkspaces">,
    activityAt: 100,
    updatedAt: 100,
    ...patch,
  }) as Doc<"orgNodes">;

const keyOf = (index: number, doc: Doc<"orgNodes">) =>
  (orgNodeAggregates[index] as unknown as { options: { sortKey: (d: Doc<"orgNodes">) => unknown } }).options.sortKey(doc);

describe("org node count keys", () => {
  it("are the same whenever the trigger skips a patch, so a later move or delete finds them", () => {
    const before = node();
    const after = node({ activityAt: 999, updatedAt: 999, name: "Essay, retitled" });
    KINDS.forEach((kind, index) => {
      expect(orgNodeCountIdentity(kind, before)).toBe(orgNodeCountIdentity(kind, after));
      expect(keyOf(index, after)).toEqual(keyOf(index, before));
    });
  });

  it("still change when what is counted changes", () => {
    const before = node();
    expect(keyOf(1, node({ workspaceContextId: "w2" as Id<"spectraWorkspaces"> }))).not.toEqual(keyOf(1, before));
    expect(keyOf(2, node({ parentId: "p2" as Id<"orgNodes"> }))).not.toEqual(keyOf(2, before));
    expect(keyOf(0, node({ deletedAt: 5 }))).not.toEqual(keyOf(0, before));
  });
});
