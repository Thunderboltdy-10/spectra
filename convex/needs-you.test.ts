/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { v } from "convex/values";
import schema from "./schema";
import { api } from "./_generated/api";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation as triggeredMutation } from "./orgNodeMutation";
import { list, NEEDS_YOU_READ_CAP } from "./needsYou";
import { observeDatabase } from "../scripts/perf-read-ledger";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "needs-you-fixture", email: "needs-you@example.test", emailVerified: true };

/* Writes through the triggered db, as every sync mutation does, so Needs you follows its causes. */
const write = triggeredMutation({
  args: { table: v.string(), id: v.optional(v.string()), fields: v.any(), remove: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const table = args.table as "syncConflicts" | "cloudBindings" | "nativeOutbox";
    if (!args.id) return String(await ctx.db.insert(table, args.fields));
    const id = ctx.db.normalizeId(table, args.id)!;
    if (args.remove) await ctx.db.delete(id);
    else await ctx.db.patch(id, args.fields);
    return args.id;
  },
});
const writeHandler = Reflect.get(write, "_handler") as (
  ctx: MutationCtx,
  args: { table: string; id?: string; fields: unknown; remove?: boolean },
) => Promise<string>;
const listHandler = Reflect.get(list, "_handler") as (ctx: QueryCtx, args: { limit?: number }) => Promise<unknown>;

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Needs you", slug: "needs-you", verifiedDomains: [], status: "active",
      timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const accountId = await ctx.db.insert("accounts", {
      clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Fixture",
      status: "active", createdAt: now, updatedAt: now,
    });
    const workId = await ctx.db.insert("spectraArtifacts", {
      ownerAccountId: accountId, schoolId, blueprintKey: "document", title: "Lab report",
      content: {}, schemaVersion: 1, tags: [], status: "active", createdAt: now, updatedAt: now,
    });
    return { now, accountId, workId };
  });
  const run = (args: { table: string; id?: string; fields: unknown; remove?: boolean }) =>
    t.run((ctx) => writeHandler(ctx, args));
  const open = () => t.withIdentity(identity).query(api.needsYou.list, { limit: 3 });
  return { t, run, open, ...ids };
}

describe("Needs you", () => {
  it("opens with a clash and clears when it is settled", async () => {
    const { run, open, accountId, workId, now } = await setup();
    const conflictId = await run({
      table: "syncConflicts",
      fields: {
        accountId, workId, replicaIds: [], regionIds: [], partNames: [],
        localRevision: "a", spectraRevision: "b", state: "open", createdAt: now,
      },
    });
    const opened = await open();
    expect(opened.count).toBe(1);
    expect(opened.entries[0]).toMatchObject({ kind: "clash", title: '"Lab report" was edited in both places', workId });
    expect(opened.entries[0]!.actions).toEqual([{ label: "Review", to: "work" }]);

    await run({ table: "syncConflicts", id: conflictId, fields: { state: "resolved-local" } });
    expect((await open()).count).toBe(0);
  });

  it("goes when its cause goes away", async () => {
    const { run, open, accountId, workId, now } = await setup();
    const conflictId = await run({
      table: "syncConflicts",
      fields: {
        accountId, workId, replicaIds: [], regionIds: [], partNames: [],
        localRevision: "a", spectraRevision: "b", state: "open", createdAt: now,
      },
    });
    await run({ table: "syncConflicts", id: conflictId, fields: {}, remove: true });
    expect((await open()).count).toBe(0);
  });

  it("asks nothing about a cause that went away without saying so", async () => {
    const { t, run, open, accountId, workId, now } = await setup();
    const conflictId = await run({
      table: "syncConflicts",
      fields: {
        accountId, workId, replicaIds: [], regionIds: [], partNames: [],
        localRevision: "a", spectraRevision: "b", state: "open", createdAt: now,
      },
    });
    // Removed past the triggers: the row that asks is left behind.
    await t.run((ctx) => ctx.db.delete(ctx.db.normalizeId("syncConflicts", conflictId)!));
    expect(await open()).toMatchObject({ count: 0, entries: [] });
  });

  it("tells lost access from a failed write, and settles when the binding moves on", async () => {
    const { t, run, open, accountId, workId, now } = await setup();
    const connectionId = await t.run((ctx) =>
      ctx.db.insert("cloudConnections", {
        accountId, provider: "notion", externalId: "workspace", label: "Notion", state: "active",
        token: { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 }, lastUsedAt: now, createdAt: now, updatedAt: now,
      }),
    );
    const bindingId = await run({
      table: "cloudBindings",
      fields: {
        workId, accountId, connectionId, provider: "notion", kind: "notion_page", externalId: "page",
        pull: true, push: true, state: "sending", generation: 1, changedAt: now, dueAt: now, attempts: 0,
        createdAt: now, updatedAt: now,
      },
    });
    expect((await open()).count).toBe(0);
    await run({ table: "cloudBindings", id: bindingId, fields: { state: "parked", lastError: "REMOTE_GONE: deleted" } });
    expect((await open()).entries[0]).toMatchObject({ kind: "reconnect", actions: [{ label: "Reconnect", to: "connections" }] });
    await run({ table: "cloudBindings", id: bindingId, fields: { lastError: "WRITE_FAILED" } });
    const failed = await open();
    expect(failed.count).toBe(1);
    expect(failed.entries[0]).toMatchObject({ kind: "failed_write" });
    await run({ table: "cloudBindings", id: bindingId, fields: { state: "settled", lastError: undefined } });
    expect((await open()).count).toBe(0);
  });

  it("an ordinary sync patch never touches Needs you", async () => {
    const { t, run, accountId, workId, now } = await setup();
    const connectionId = await t.run((ctx) =>
      ctx.db.insert("cloudConnections", {
        accountId, provider: "notion", externalId: "workspace", label: "Notion", state: "active",
        token: { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 }, lastUsedAt: now, createdAt: now, updatedAt: now,
      }),
    );
    const bindingId = await run({
      table: "cloudBindings",
      fields: {
        workId, accountId, connectionId, provider: "notion", kind: "notion_page", externalId: "page",
        pull: true, push: true, state: "waiting", generation: 1, changedAt: now, dueAt: now, attempts: 0,
        createdAt: now, updatedAt: now,
      },
    });
    const heartbeat = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      await writeHandler({ ...ctx, db: observer.db }, { table: "cloudBindings", id: bindingId, fields: { state: "sending", attempts: 1 } });
      return observer.snapshot();
    });
    expect(heartbeat.reads.some((row) => row.table === "needsYou")).toBe(false);
  });

  it("reads no more than the cap, however many are open", async () => {
    const { t, accountId, now } = await setup();
    await t.run(async (ctx) => {
      for (let index = 0; index < NEEDS_YOU_READ_CAP + 20; index++) {
        await ctx.db.insert("needsYou", {
          accountId, kind: "failed_write", causeKey: `fixture:${index}`, title: `Entry ${index}`,
          detail: "x".repeat(200), actions: [{ label: "Open", to: "work" }], createdAt: now + index, updatedAt: now + index,
        });
      }
    });
    const measured = await t.withIdentity(identity).run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const result = (await listHandler({ ...ctx, db: observer.db }, { limit: 3 })) as {
        entries: { title: string }[]; count: number; more: boolean;
      };
      return { result, ...observer.snapshot() };
    });
    expect(measured.result.entries.map((entry) => entry.title)).toEqual([
      `Entry ${NEEDS_YOU_READ_CAP + 19}`, `Entry ${NEEDS_YOU_READ_CAP + 18}`, `Entry ${NEEDS_YOU_READ_CAP + 17}`,
    ]);
    expect(measured.result).toMatchObject({ count: NEEDS_YOU_READ_CAP, more: true });
    const needsYouRows = measured.reads
      .filter((row) => row.table === "needsYou")
      .reduce((sum, row) => sum + row.documentsReturned, 0);
    expect(needsYouRows).toBeLessThanOrEqual(NEEDS_YOU_READ_CAP + 1);
    expect(measured.reads.every((row) => !row.postIndexFilter)).toBe(true);
  });

  it("is someone's own: another account sees nothing", async () => {
    const { t, accountId, now } = await setup();
    await t.run((ctx) =>
      ctx.db.insert("needsYou", {
        accountId, kind: "clash", causeKey: "fixture", title: "Mine", actions: [], createdAt: now, updatedAt: now,
      }),
    );
    const other = await t.withIdentity({ subject: "someone-else", email: "else@example.test", emailVerified: true }).query(api.needsYou.list, {});
    expect(other.count).toBe(0);
  });
});
