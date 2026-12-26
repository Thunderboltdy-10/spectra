/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { enqueueNativeOutbox, OUTBOX_IDLE_MS, OUTBOX_PACE, OUTBOX_SENDS_PER_HOUR } from "./nativeOutbox";

const modules = import.meta.glob("./**/*.ts");
const make = () => convexTest(schema, modules);
type T = ReturnType<typeof make>;

async function seed(t: T, local: { state?: "current" | "ahead" | "pending" | "diverged"; nativeFormat?: string; protectedOriginal?: boolean } = {}) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Outbox", slug: `outbox-${crypto.randomUUID()}`, verifiedDomains: [],
      status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: "clerk_outbox", email: "outbox@example.test", emailVerified: true,
      name: "Outbox", status: "active", createdAt: now, updatedAt: now });
    const workId = await ctx.db.insert("spectraArtifacts", { ownerAccountId: accountId, schoolId, blueprintKey: "resource",
      resourceClass: "resource", nativeFormat: local.nativeFormat ?? "docx", title: "Essay", content: { blocks: [] },
      contentHash: "a", tags: [], status: "active", createdAt: now, updatedAt: now });
    const replicaId = await ctx.db.insert("workReplicas", { accountId, workId, kind: "local", nativeFormat: local.nativeFormat ?? "docx",
      revision: "r1", contentHash: "r1", state: local.state ?? "current", protectedOriginal: local.protectedOriginal, updatedAt: now });
    return { accountId, workId, replicaId };
  });
}

/** Moves the clock without running what is scheduled: each test drives claim and finish itself. */
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const row = (t: T, workId: Id<"spectraArtifacts">) =>
  t.run((ctx) => ctx.db.query("nativeOutbox").withIndex("by_work", (q) => q.eq("workId", workId)).unique());
const enqueue = (t: T, workId: Id<"spectraArtifacts">, action: "materialize" | "reconcile") =>
  t.run((ctx) => enqueueNativeOutbox(ctx, workId, action));

describe("the native outbox brings Word and Spectra together with no studio open", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-19T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("waits for the work to go quiet, then sends one materialize for many edits", async () => {
    const t = make();
    const { workId } = await seed(t);
    await enqueue(t, workId, "materialize");
    later(2_000);
    await enqueue(t, workId, "materialize");
    later(4_000);
    await enqueue(t, workId, "materialize");
    const waiting = await row(t, workId);
    expect(waiting).toMatchObject({ materialize: true, reconcile: false, state: "waiting", generation: 2 });
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "early" });
    later(OUTBOX_IDLE_MS);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "sending", action: "materialize" });
    expect(await t.mutation(internal.nativeOutbox.finish, { workId, action: "materialize", generation: 2, ok: true, state: "applied" }))
      .toMatchObject({ state: "done" });
    expect(await row(t, workId)).toMatchObject({ state: "settled" });
  });

  it("works without a local Office file cost one read and leave nothing behind", async () => {
    const t = make();
    const { workId } = await seed(t, { nativeFormat: "spectra-pkg" });
    await enqueue(t, workId, "materialize");
    expect(await row(t, workId)).toBeNull();
    const isProtected = await seed(t, { protectedOriginal: true });
    await enqueue(t, isProtected.workId, "materialize");
    expect(await row(t, isProtected.workId)).toBeNull();
  });

  it("takes in a Word save before sending Spectra's own edits", async () => {
    const t = make();
    const { workId, replicaId } = await seed(t, { state: "ahead" });
    await enqueue(t, workId, "materialize");
    later(OUTBOX_IDLE_MS + 1);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ action: "reconcile" });
    // The reconcile lands, Word and Spectra agree on the file, and Spectra's edit goes next.
    await t.run((ctx) => ctx.db.patch(replicaId, { state: "current" }));
    expect(await t.mutation(internal.nativeOutbox.finish, { workId, action: "reconcile", generation: 1, ok: true, state: "applied" }))
      .toMatchObject({ state: "continuing" });
    expect(await row(t, workId)).toMatchObject({ reconcile: false, materialize: true, state: "waiting" });
    later(OUTBOX_IDLE_MS + 1);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ action: "materialize" });
  });

  it("an edit that lands mid-send runs again instead of being lost", async () => {
    const t = make();
    const { workId } = await seed(t);
    await enqueue(t, workId, "materialize");
    later(OUTBOX_IDLE_MS + 1);
    await t.mutation(internal.nativeOutbox.claim, { workId });
    await enqueue(t, workId, "materialize");
    expect(await t.mutation(internal.nativeOutbox.finish, { workId, action: "materialize", generation: 1, ok: true }))
      .toMatchObject({ state: "continuing" });
    expect(await row(t, workId)).toMatchObject({ materialize: true, state: "waiting", generation: 2 });
  });

  it("an open studio that already wrote the file settles the row", async () => {
    const t = make();
    const { workId, accountId, replicaId } = await seed(t);
    await enqueue(t, workId, "materialize");
    later(1_000);
    await t.run((ctx) => ctx.db.insert("syncOperations", { accountId, workId, replicaId, idempotencyKey: "studio",
      direction: "cloud-to-local", state: "pending", actorKind: "user", createdAt: Date.now(), updatedAt: Date.now() }));
    later(OUTBOX_IDLE_MS);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "settled" });
    expect(await row(t, workId)).toMatchObject({ state: "settled" });
  });

  it("a Bridge write in flight waits; failures back off, then park; refusals park at once", async () => {
    const t = make();
    const { workId, replicaId } = await seed(t, { state: "pending" });
    await enqueue(t, workId, "materialize");
    later(OUTBOX_IDLE_MS + 1);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "pending" });
    await t.run((ctx) => ctx.db.patch(replicaId, { state: "current" }));
    for (let attempt = 0; attempt < 5; attempt += 1) {
      later(7 * 60 * 60_000);
      expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "sending" });
      const generation = (await row(t, workId))!.generation;
      expect(await t.mutation(internal.nativeOutbox.finish, { workId, action: "materialize", generation, ok: false, error: "HTTP_502" }))
        .toMatchObject({ state: "retrying" });
    }
    later(7 * 60 * 60_000);
    await t.mutation(internal.nativeOutbox.claim, { workId });
    const generation = (await row(t, workId))!.generation;
    expect(await t.mutation(internal.nativeOutbox.finish, { workId, action: "materialize", generation, ok: false, error: "HTTP_502" }))
      .toMatchObject({ state: "parked" });

    const refused = await seed(t);
    await enqueue(t, refused.workId, "materialize");
    later(OUTBOX_IDLE_MS + 1);
    await t.mutation(internal.nativeOutbox.claim, { workId: refused.workId });
    expect(await t.mutation(internal.nativeOutbox.finish, { workId: refused.workId, action: "materialize", generation: 1, ok: false,
      error: "DOCX_LENS_FAILED: NATIVE_WRITES_DISABLED" })).toMatchObject({ state: "parked" });
    // What is owed is not forgotten: the next change sends it.
    await enqueue(t, refused.workId, "materialize");
    expect(await row(t, refused.workId)).toMatchObject({ state: "waiting", attempts: 0 });
  });

  it("waits while Spectra's own server is out, without using up its tries", async () => {
    const t = make();
    const { workId } = await seed(t);
    await enqueue(t, workId, "materialize");
    later(OUTBOX_IDLE_MS + 1);
    for (let attempt = 0; attempt < 12; attempt += 1) {
      await t.mutation(internal.nativeOutbox.claim, { workId });
      const generation = (await row(t, workId))!.generation;
      expect(await t.mutation(internal.nativeOutbox.finish, { workId, action: "materialize", generation, ok: false, error: "APP_UNAVAILABLE: Scheduled callback failed (402)." }))
        .toMatchObject({ state: "retrying" });
      later(60 * 60_000 + 1);
    }
    expect(await row(t, workId)).toMatchObject({ state: "waiting", attempts: 0 });
  });

  it("OneNote edits wait for their computer, and go when it is back", async () => {
    const t = make();
    const { accountId, workId, replicaId } = await seed(t, { nativeFormat: "onepage" });
    const device = (name: string) => t.run((ctx) => ctx.db.insert("bridgeDevices", { accountId, installationId: `install-${name}`, name, platform: "windows",
      credentialHash: name, protocolVersion: "1.0", appVersion: "1.0.0", pairedAt: Date.now(), lastSeenAt: Date.now(), state: "active" }));
    const [here, other] = [await device("here"), await device("other")];
    await t.run((ctx) => ctx.db.patch(replicaId, { state: "unavailable", deviceId: here }));
    await enqueue(t, workId, "materialize");
    later(OUTBOX_IDLE_MS + 1);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "parked" });
    expect(await t.mutation(internal.fileCatchUp.run, { deviceId: other })).toBe(0);
    await t.run((ctx) => ctx.db.patch(replicaId, { state: "current" }));
    expect(await t.mutation(internal.fileCatchUp.run, { deviceId: here })).toBe(1);
    later(1_000);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "sending", action: "materialize" });
    // Saving to OneNote turned off meanwhile: the answer is not "done".
    expect(await t.mutation(internal.nativeOutbox.finish, { workId, action: "materialize", generation: 1, ok: true, state: "deferred_native" }))
      .toMatchObject({ state: "parked" });
  });

  it("a copy still marked ahead after its revision was taken in never loops (OneNote, Word, Excel, PowerPoint)", async () => {
    for (const nativeFormat of ["onepage", "docx", "xlsx", "pptx"]) {
      const t = make();
      const { workId, replicaId } = await seed(t, { state: "ahead", nativeFormat });
      await t.run((ctx) => ctx.db.patch(replicaId, { payloadRef: "p1" }));
      // A write lost a race: the copy is marked ahead and both actions are queued.
      await enqueue(t, workId, "reconcile");
      await enqueue(t, workId, "materialize");
      later(OUTBOX_IDLE_MS + 1);
      expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ action: "reconcile" });
      let generation = (await row(t, workId))!.generation;
      // The lens finds the revision already imported and answers "current"; the copy stays ahead.
      expect(await t.mutation(internal.nativeOutbox.finish, { workId, action: "reconcile", generation, ok: true, state: "current" }))
        .toMatchObject({ state: "continuing" });
      later(OUTBOX_IDLE_MS + 1);
      // Not the same take-in again: the write goes, once.
      expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ action: "materialize" });
      generation = (await row(t, workId))!.generation;
      expect(await t.mutation(internal.nativeOutbox.finish, { workId, action: "materialize", generation, ok: true, state: "pending" }))
        .toMatchObject({ state: "done" });
      // The write loses the race again and queues both: nothing changed, so nothing is sent.
      await enqueue(t, workId, "reconcile");
      await enqueue(t, workId, "materialize");
      later(OUTBOX_IDLE_MS + 1);
      expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "settled" });
      expect(await row(t, workId)).toMatchObject({ state: "settled", reconcile: false, materialize: false });
    }
  });

  it("a revision with a verified take-in is not taken in again, however long ago it was", async () => {
    const t = make();
    const { workId, replicaId, accountId } = await seed(t, { state: "ahead", nativeFormat: "onepage" });
    await t.run(async (ctx) => {
      await ctx.db.patch(replicaId, { payloadRef: "p1" });
      const work = (await ctx.db.get(workId))!;
      const roomId = await ctx.db.insert("collaborationRooms", { artifactId: workId, schoolId: work.schoolId, typeKey: "whiteboard",
        provider: "self_hosted_yjs", partitionKey: "root", schemaVersion: 1, policyVersion: 0, status: "active", nextSequence: 2,
        snapshotSequence: 0, lastProjectionSequence: 1, uncompactedBytes: 0, createdAt: Date.now(), updatedAt: Date.now() });
      const versionId = await ctx.db.insert("spectraArtifactVersions", { artifactId: workId, ownerAccountId: accountId,
        schoolId: work.schoolId, source: "manual", after: {}, createdAt: Date.now() } as never);
      await ctx.db.insert("syncOperations", { accountId, workId, replicaId, idempotencyKey: "import", direction: "external",
        state: "verified", actorKind: "external-edit", revisionAfter: "r1",
        reconciliationReceipt: { versionId, roomId, sequence: 1, updateDigest: "u", projectionHash: "h", localReplicaId: replicaId,
          localPayloadRef: "p1", localRevision: "r1", committedAt: Date.now() },
        createdAt: Date.now(), updatedAt: Date.now() });
    });
    later(3 * 60_000);
    await enqueue(t, workId, "reconcile");
    later(OUTBOX_IDLE_MS + 1);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "settled" });
  });

  it("a work that keeps sending slows down and never stops for the day, even when every answer looks like progress", async () => {
    const t = make();
    const { workId, replicaId } = await seed(t);
    let sends = 0;
    let limited = false;
    for (let round = 0; round < 3 * OUTBOX_SENDS_PER_HOUR && !limited; round += 1) {
      // Each round a genuinely new revision arrives, as two sides answering each other would make.
      await t.run((ctx) => ctx.db.patch(replicaId, { revision: `r${round + 2}` }));
      await enqueue(t, workId, "materialize");
      later(OUTBOX_IDLE_MS + 1);
      const claimed = await t.mutation(internal.nativeOutbox.claim, { workId });
      if (claimed.state !== "sending") limited = true;
      else {
        sends += 1;
        await t.mutation(internal.nativeOutbox.finish, { workId, action: "materialize", generation: (await row(t, workId))!.generation, ok: true, state: "pending" });
      }
    }
    expect(sends).toBe(OUTBOX_SENDS_PER_HOUR);
    const waiting = (await row(t, workId))!;
    expect(waiting.dueAt).toBe(waiting.sentAt! + OUTBOX_PACE.gapsMs[0]);
    vi.setSystemTime(waiting.dueAt);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "sending" });
  });

  it("nothing is sent while syncing is paused on the computer, and it goes when resumed", async () => {
    const t = make();
    const { accountId, workId, replicaId } = await seed(t);
    const deviceId = await t.run((ctx) => ctx.db.insert("bridgeDevices", { accountId, installationId: "install-paused", name: "here",
      platform: "windows", credentialHash: "paused", protocolVersion: "1.0", appVersion: "1.0.0", pairedAt: Date.now(),
      lastSeenAt: Date.now(), state: "active", health: { paused: true, folders: 1, reportedAt: Date.now() } }));
    await t.run((ctx) => ctx.db.patch(replicaId, { deviceId }));
    await enqueue(t, workId, "materialize");
    later(OUTBOX_IDLE_MS + 1);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "parked" });
    // Another edit while paused still sends nothing.
    await enqueue(t, workId, "materialize");
    later(OUTBOX_IDLE_MS + 1);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "parked" });
    await t.run((ctx) => ctx.db.patch(deviceId, { health: { paused: false, folders: 1, reportedAt: Date.now() } }));
    await enqueue(t, workId, "materialize");
    later(OUTBOX_IDLE_MS + 1);
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "sending" });
  });

  it("a send that never answered is picked up by the sweep", async () => {
    const t = make();
    const { workId } = await seed(t);
    await enqueue(t, workId, "materialize");
    later(OUTBOX_IDLE_MS + 1);
    await t.mutation(internal.nativeOutbox.claim, { workId });
    expect(await t.mutation(internal.nativeOutbox.sweep, {})).toEqual({ woken: 0 });
    later(11 * 60_000);
    expect(await t.mutation(internal.nativeOutbox.sweep, {})).toEqual({ woken: 1 });
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "sending" });
  });
});
