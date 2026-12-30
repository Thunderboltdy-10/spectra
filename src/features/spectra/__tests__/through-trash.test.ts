import { expect, it, vi } from "vitest";
import { throughTrash } from "../organization/tree-client";

const sixty = () => Array.from({ length: 60 }, (_, at) => `old-${at}`);
function trash(ids: string[]) {
  const held = new Map(ids.map((id, at) => [id, at + 1]));
  return { held, ask: async (until = Math.max(0, ...held.values())) => ({ nodeIds: [...held].filter(([, at]) => at <= until).map(([id]) => id), until }) };
}

it("goes through what was in the Trash when it began, and leaves what is trashed meanwhile", async () => {
  const { held, ask } = trash(sixty());
  const done = await throughTrash(ask, async (ids) => {
    for (const id of ids) held.delete(id);
    held.set("new", 1_000);
  });
  expect(done).toBe(60);
  expect([...held.keys()]).toEqual(["new"]);
});

it("does the others when one can't be done, says so, and stops when none can", async () => {
  const { held, ask } = trash(sixty());
  await expect(throughTrash(ask, async (ids) => {
    if (ids.includes("old-3")) throw new Error("not in the Trash");
    for (const id of ids) held.delete(id);
  })).rejects.toThrow("not in the Trash");
  expect([...held.keys()]).toEqual(["old-3"]);

  const act = vi.fn(async () => { throw new Error("offline"); });
  await expect(throughTrash(trash(sixty()).ask, act)).rejects.toThrow("offline");
  expect(act.mock.calls.length).toBeLessThan(30);
});
