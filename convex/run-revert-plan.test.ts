/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { hydrateVersion, retainSnapshotObject } from "./artifactSnapshots";
import { commitChangeGroup } from "./changeGroups";
import { slimChangeGroupSnapshot } from "../shared/collaboration-change-group-capacity";
import { bridgeKey, calendarFixture } from "../scripts/test-fixtures/managebac-calendar";

const modules = import.meta.glob("./**/*.ts");
const copy = (content: string) => ({ title: "Essay", content, tags: [] as string[] });

beforeEach(() => vi.stubEnv("SPECTRA_CONNECTOR_BRIDGE_KEY", bridgeKey));
afterEach(() => vi.unstubAllEnvs());

/** An essay a run changed once for each pair, long enough or not to keep its copies elsewhere. */
async function edited(steps: Array<[before: string, after: string]>, long = false) {
  const f = await calendarFixture(modules);
  const { schoolId, accountId } = f.seed;
  const start = Date.now() - 60_000;
  const ids = await f.t.run(async (ctx) => {
    const artifactId = await ctx.db.insert("spectraArtifacts", {
      ownerAccountId: accountId, schoolId, blueprintKey: "document", title: "Essay", content: steps.at(-1)![1], tags: [], status: "active", createdAt: start, updatedAt: start,
    } as never);
    const runId = await ctx.db.insert("spectraAiRuns", { ownerAccountId: accountId, schoolId, sourceSurface: "chat", userPrompt: "Edit", status: "completed", phase: "completed", createdAt: start, updatedAt: start });
    for (const [index, [before, after]] of steps.entries()) {
      const at = start + index * 1_000;
      const versionId = await ctx.db.insert("spectraArtifactVersions", {
        artifactId, ownerAccountId: accountId, schoolId, source: "ai", runId, createdAt: at,
        snapshotRef: (await retainSnapshotObject(ctx, schoolId, copy(after), "content_addressed")).snapshotRef,
        beforeSnapshotRef: (await retainSnapshotObject(ctx, schoolId, copy(before), "content_addressed")).snapshotRef,
      });
      await ctx.db.insert("changeGroups", {
        artifactId, schoolId, source: "ai", actorAccountId: accountId, runId, operationIds: [], regionIds: [], baseStateVectorHash: "base", versionId,
        baseSnapshot: long ? slimChangeGroupSnapshot(copy(before)) : copy(before), finalSnapshot: long ? slimChangeGroupSnapshot(copy(after)) : copy(after),
        status: "committed", openedAt: at, lastActivityAt: at, committedAt: at,
      });
    }
    return { artifactId: artifactId as Id<"spectraArtifacts">, runId: runId as Id<"spectraAiRuns"> };
  });
  return { ...f, ...ids, schoolId, accountId, plan: () => f.user.query(api.changeGroups.revertPlanForRun, { runId: ids.runId }) };
}

it("puts a long artifact back from the copy its version points at", async () => {
  const f = await edited([["Before", "After"]], true);
  expect(await f.plan()).toEqual({ restored: [{ artifactId: f.artifactId, snapshot: copy("Before") }], blocked: [] });
});

it("says so when that copy is gone, and never offers the emptied one", async () => {
  const f = await edited([["Before", "After"]], true);
  await f.t.run(async (ctx) => {
    for (const object of await ctx.db.query("artifactSnapshotObjects").collect()) await ctx.db.delete(object._id);
  });
  expect(await f.plan()).toMatchObject({ restored: [], blocked: [{ artifactId: f.artifactId }] });
});

it("gives work that never had a version its first one, and never undoes to a blank page", async () => {
  const f = await edited([["Before", "After"]], true);
  const history = await f.t.run(async (ctx) => {
    for (const version of await ctx.db.query("spectraArtifactVersions").collect()) await ctx.db.delete(version._id);
    const group = (await ctx.db.query("changeGroups").first())!;
    await ctx.db.patch(group._id, { status: "open", versionId: undefined });
    const committed = await commitChangeGroup(ctx, group._id);
    const version = (await ctx.db.get((committed as { versionId: Id<"spectraArtifactVersions"> }).versionId))!;
    return { committed, current: (await ctx.db.get(f.artifactId))!.currentVersionId, version: await hydrateVersion(ctx, version) };
  });
  expect(history.committed).toMatchObject({ status: "committed", versionId: history.current });
  expect(history.version).toMatchObject({ before: { content: null }, after: { title: "Essay", content: "After" } });
  expect(await f.plan()).toMatchObject({ restored: [], blocked: [{ artifactId: f.artifactId }] });
});

it("goes back to before the first of several changes in one run", async () => {
  const f = await edited([["One", "Two"], ["Two", "Three"]]);
  expect(await f.plan()).toEqual({ restored: [{ artifactId: f.artifactId, snapshot: copy("One") }], blocked: [] });
});

it("leaves an artifact alone once someone has typed in it, kept or not yet", async () => {
  const kept = await edited([["Before", "After"]]);
  await kept.t.run((ctx) => ctx.db.insert("spectraArtifactVersions", {
    artifactId: kept.artifactId, ownerAccountId: kept.accountId, schoolId: kept.schoolId, source: "checkpoint", provenance: { kind: "pre_ai_checkpoint" }, createdAt: Date.now(),
  }));
  expect((await kept.plan()).blocked).toHaveLength(1);

  const typing = await edited([["Before", "After"]]);
  const group = (after: string) => typing.t.run((ctx) => ctx.db.insert("changeGroups", {
    artifactId: typing.artifactId, schoolId: typing.schoolId, source: "human", actorAccountId: typing.accountId, operationIds: [], regionIds: ["body"], baseStateVectorHash: "base",
    baseSnapshot: copy("After"), finalSnapshot: copy(after), status: "open", openedAt: Date.now(), lastActivityAt: Date.now(),
  }));
  await group("After");
  expect((await typing.plan()).blocked).toEqual([]);
  await group("After, and mine");
  expect((await typing.plan()).blocked).toHaveLength(1);
});
