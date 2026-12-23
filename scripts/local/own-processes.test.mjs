import { expect, it } from "vitest";
import { ownRuntimeState } from "./own-processes.mjs";

it("keeps the stack's own processes and lets go of numbers that now belong to other programs", async () => {
  const now = new Date().toISOString();
  const running = { launcherPid: process.pid, startedAt: now, pids: { Convex: process.ppid, Gone: 2 ** 22 + 1 } };
  expect(await ownRuntimeState(running)).toMatchObject({ launcherPid: process.pid, pids: { Convex: process.ppid } });
  expect((await ownRuntimeState(running)).pids.Gone).toBeUndefined();
  const beforeRestart = { ...running, startedAt: "2020-01-01T00:00:00.000Z" };
  expect(await ownRuntimeState(beforeRestart)).toMatchObject({ launcherPid: undefined, pids: {} });
}, 30_000);

it("leaves a record without a time as it is", async () => {
  expect(await ownRuntimeState(null)).toBeNull();
  expect(await ownRuntimeState({ launcherPid: 5 })).toEqual({ launcherPid: 5 });
});
