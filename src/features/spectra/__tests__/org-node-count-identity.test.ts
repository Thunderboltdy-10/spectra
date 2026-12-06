import { describe, expect, it } from "vitest";
import { orgNodeTallyIdentity } from "../../../../convex/orgNodeTallies";

function node(patch: Record<string, unknown>) {
  return {
    _id: "node-1",
    accountId: "acct-1",
    kind: "work",
    typeKey: "document",
    parentId: "parent-1",
    workspaceContextId: "ws-1",
    activityAt: 100,
    updatedAt: 100,
    ...patch,
  } as never;
}

describe("orgNodeTallyIdentity", () => {
  it("ignores timestamps and parents so a stamp or a move inside a workspace touches no count", () => {
    const before = node({ updatedAt: 1, activityAt: 1 });
    expect(orgNodeTallyIdentity(before)).toBe(orgNodeTallyIdentity(node({ updatedAt: 2, activityAt: 2 })));
    expect(orgNodeTallyIdentity(before)).toBe(orgNodeTallyIdentity(node({ parentId: "parent-2" })));
  });

  it("changes when the workspace, type or liveness changes", () => {
    const before = node({});
    expect(orgNodeTallyIdentity(before)).not.toBe(orgNodeTallyIdentity(node({ workspaceContextId: "ws-2" })));
    expect(orgNodeTallyIdentity(before)).not.toBe(orgNodeTallyIdentity(node({ typeKey: "slides" })));
    expect(orgNodeTallyIdentity(node({ deletedAt: 5 }))).toBeNull();
    expect(orgNodeTallyIdentity(node({ kind: "folder" }))).toBeNull();
  });
});
