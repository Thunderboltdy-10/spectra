/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { enqueueNativeOutbox, OUTBOX_IDLE_MS, sendNow } from "./nativeOutbox";
import { MANUAL_SYNC_CAPS, MANUAL_SYNC_WINDOW_MS, nextManualCount, retryAfterFailure, spendManualSync } from "./manualSyncs";

const modules = import.meta.glob("./**/*.ts");
const make = () => convexTest(schema, modules);
type T = ReturnType<typeof make>;

async function seed(t: T) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Manual", slug: `manual-${crypto.randomUUID()}`, verifiedDomains: [],
      status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: "clerk_manual", email: "manual@example.test", emailVerified: true,
      name: "Manual", status: "active", createdAt: now, updatedAt: now });
    const workId = await ctx.db.insert("spectraArtifacts", { ownerAccountId: accountId, schoolId, blueprintKey: "resource",
      resourceClass: "resource", nativeFormat: "docx", title: "Essay", content: { blocks: [] },
      contentHash: "a", tags: [], status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("workReplicas", { accountId, workId, kind: "local", nativeFormat: "docx",
      revision: "r1", contentHash: "r1", state: "current", updatedAt: now });
    return { accountId, workId };
  });
}

const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const outbox = (t: T, workId: Id<"spectraArtifacts">) =>
  t.run((ctx) => ctx.db.query("nativeOutbox").withIndex("by_work", (q) => q.eq("workId", workId)).unique());

describe("tries by hand", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-06T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("a failed try by hand keeps the automatic count and backoff; used-up tries still rest", () => {
    const delays = [10, 20, 30];
    expect(retryAfterFailure(delays, 0, false)).toEqual({ delay: 10, attempts: 1 });
    expect(retryAfterFailure(delays, 3, false)).toBeNull();
    expect(retryAfterFailure(delays, 0, true)).toEqual({ delay: 10, attempts: 0 });
    expect(retryAfterFailure(delays, 2, true)).toEqual({ delay: 20, attempts: 2 });
    expect(retryAfterFailure(delays, 3, true)).toBeNull();
  });

  it("tries come back one by one, not all at the hour's end", () => {
    expect(nextManualCount(null, 1_000, 6)).toEqual({ windowAt: 1_000, count: 1 });
    expect(nextManualCount({ windowAt: 1_000, count: 4 }, 1_000, 6)).toEqual({ windowAt: 1_000, count: 5 });
    // Ten minutes give one of six an hour back.
    expect(nextManualCount({ windowAt: 0, count: 6 }, MANUAL_SYNC_WINDOW_MS / 6, 6)).toEqual({ windowAt: MANUAL_SYNC_WINDOW_MS / 6, count: 6 });
    expect(nextManualCount({ windowAt: 0, count: 4 }, MANUAL_SYNC_WINDOW_MS, 6).count).toBe(1);
  });

  it("each kind of sync has its own cap: OneNote running out leaves ManageBac alone", async () => {
    const t = make();
    const { accountId } = await seed(t);
    for (let i = 0; i < MANUAL_SYNC_CAPS.onenote; i += 1) await t.run((ctx) => spendManualSync(ctx, accountId, "onenote"));
    await expect(t.run((ctx) => spendManualSync(ctx, accountId, "onenote"))).rejects.toThrow(/^MANUAL_SYNC_LIMIT: OneNote was synced by hand many times just now\. You can try again in 5 minutes/);
    await expect(t.run((ctx) => spendManualSync(ctx, accountId, "managebac"))).resolves.toBe(MANUAL_SYNC_CAPS.managebac - 1);
    later(MANUAL_SYNC_WINDOW_MS);
    await expect(t.run((ctx) => spendManualSync(ctx, accountId, "onenote"))).resolves.toBe(MANUAL_SYNC_CAPS.onenote - 1);
  });

  it("Sync now on a Word file waiting to retry goes at once and doesn't use up an automatic try", async () => {
    const t = make();
    const { workId } = await seed(t);
    await t.run((ctx) => enqueueNativeOutbox(ctx, workId, "materialize"));
    later(OUTBOX_IDLE_MS + 1);
    await t.mutation(internal.nativeOutbox.claim, { workId });
    let generation = (await outbox(t, workId))!.generation;
    await t.mutation(internal.nativeOutbox.finish, { workId, action: "materialize", generation, ok: false, error: "HTTP_502" });
    expect(await outbox(t, workId)).toMatchObject({ state: "waiting", attempts: 1 });

    // The person asks: it goes now, and failing leaves the count at one.
    await t.run((ctx) => sendNow(ctx, workId));
    expect(await outbox(t, workId)).toMatchObject({ state: "waiting", attempts: 1, manual: true });
    expect(await t.mutation(internal.nativeOutbox.claim, { workId })).toMatchObject({ state: "sending" });
    generation = (await outbox(t, workId))!.generation;
    expect(await t.mutation(internal.nativeOutbox.finish, { workId, action: "materialize", generation, ok: false, error: "HTTP_502" }))
      .toMatchObject({ state: "retrying" });
    const after = await outbox(t, workId);
    expect(after).toMatchObject({ state: "waiting", attempts: 1 });
    expect(after?.manual).toBeUndefined();

    // The next automatic failure counts as usual.
    later(60 * 60_000);
    await t.mutation(internal.nativeOutbox.claim, { workId });
    generation = (await outbox(t, workId))!.generation;
    await t.mutation(internal.nativeOutbox.finish, { workId, action: "materialize", generation, ok: false, error: "HTTP_502" });
    expect(await outbox(t, workId)).toMatchObject({ attempts: 2 });
  });
});
