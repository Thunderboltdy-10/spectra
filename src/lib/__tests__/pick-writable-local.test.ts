import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/convex-server", () => ({}));
vi.mock("server-only", () => ({}));

const { pickWritableLocal } = await import("../native-materialization-server");

describe("pickWritableLocal", () => {
  const cloud = { _id: "c", kind: "cloud", state: "current", revision: "r2", contentHash: "r2", updatedAt: 1 };
  it("writes to the computer whose copy is in step, even when another scanned later", () => {
    const behind = { _id: "a", kind: "local", state: "behind", revision: "r1", contentHash: "r1", updatedAt: 30 };
    const inStep = { _id: "b", kind: "local", state: "current", revision: "r2", contentHash: "r2", updatedAt: 10 };
    expect(pickWritableLocal([cloud, behind, inStep])?._id).toBe("b");
  });
  it("takes the newest when none or all are in step, and never one that is away", () => {
    const a = { _id: "a", kind: "local", state: "current", revision: "r1", contentHash: "r1", updatedAt: 5 };
    const b = { _id: "b", kind: "local", state: "behind", revision: "r0", contentHash: "r0", updatedAt: 9 };
    const away = { _id: "z", kind: "local", state: "unavailable", revision: "r2", contentHash: "r2", updatedAt: 99 };
    expect(pickWritableLocal([cloud, a, b, away])?._id).toBe("b");
    expect(pickWritableLocal([cloud, away])).toBeUndefined();
  });
});
