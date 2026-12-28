/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { v } from "convex/values";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation as triggeredMutation } from "./orgNodeMutation";
import { whichCopy } from "./agreedConflicts";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "agreed-fixture", email: "agreed@example.test", emailVerified: true };

/** Through the triggered db, as the Bridge's own writes go. */
const patchCopy = triggeredMutation({
  args: { id: v.id("workReplicas"), fields: v.any() },
  handler: async (ctx, { id, fields }) => ctx.db.patch(id, fields),
});
const patchHandler = Reflect.get(patchCopy, "_handler") as (ctx: MutationCtx, args: { id: Id<"workReplicas">; fields: unknown }) => Promise<void>;

/** Spectra's copy clashes with a Word file, and a second Word file already holds what Spectra has. */
async function clash() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Agreed", slug: "agreed", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Fixture", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const workId = await ctx.db.insert("spectraArtifacts", { ownerAccountId: accountId, schoolId, blueprintKey: "document", nativeFormat: "docx", title: "Essay", content: {}, tags: [], status: "active", createdAt: now, updatedAt: now });
    const copy = { accountId, workId, nativeFormat: "docx", updatedAt: now };
    const cloudId = await ctx.db.insert("workReplicas", { ...copy, kind: "cloud", revision: "same", state: "diverged" });
    const oldId = await ctx.db.insert("workReplicas", { ...copy, kind: "local", relativePath: "Essay.docx", revision: "old", state: "diverged" });
    const conflictId = await ctx.db.insert("syncConflicts", { accountId, workId, replicaIds: [oldId, cloudId], regionIds: ["body"], partNames: [], localRevision: "old", spectraRevision: "same", state: "open", createdAt: now });
    return { workId, cloudId, oldId, conflictId };
  });
  const me = t.withIdentity(identity);
  const read = () => t.run(async (ctx) => ({ conflict: await ctx.db.get(ids.conflictId), cloud: await ctx.db.get(ids.cloudId) }));
  return { t, me, read, patch: (fields: unknown) => t.run((ctx) => patchHandler(ctx, { id: ids.oldId, fields })), ...ids };
}

describe("a clash with a file that is gone", () => {
  it("closes by itself when the file is replaced on the computer", async () => {
    const world = await clash();
    await world.patch({ state: "unavailable", unavailableReason: "missing-on-disk" });
    expect(await world.read()).toMatchObject({ conflict: { state: "resolved-merged" }, cloud: { state: "current" } });
  });

  it("keeps asking while the computer is only off", async () => {
    const world = await clash();
    await world.patch({ state: "unavailable", unavailableReason: "drive-disconnected" });
    expect(await world.read()).toMatchObject({ conflict: { state: "open" }, cloud: { state: "diverged" } });
  });

  it("closes one left over from before when a choice is made on it", async () => {
    const world = await clash();
    await world.t.run((ctx) => ctx.db.patch(world.oldId, { state: "unavailable", unavailableReason: "missing-on-disk" }));
    expect(await world.me.mutation(api.replicas.settleConflicts, { workId: world.workId })).toEqual({ open: 0 });
    expect(await world.read()).toMatchObject({ conflict: { state: "resolved-merged" }, cloud: { state: "current" } });
  });

  it("does not close a clash that is still real", async () => {
    const world = await clash();
    expect(await world.me.mutation(api.replicas.settleConflicts, { workId: world.workId })).toEqual({ open: 1 });
    expect((await world.read()).conflict?.state).toBe("open");
  });
});

describe("which copy is read", () => {
  const copy = (id: string, state: string, updatedAt: number, unavailableReason?: string) =>
    ({ _id: id, kind: "local", payloadRef: "p", revision: id, state, updatedAt, unavailableReason }) as unknown as Parameters<typeof whichCopy>[0][number];

  it("takes the one that differs, then the newest, and a gone one last", () => {
    const gone = copy("gone", "unavailable", 9, "missing-on-disk");
    const newest = copy("newest", "current", 5);
    expect(whichCopy([gone, newest, copy("differs", "diverged", 1)])?._id).toBe("differs");
    expect(whichCopy([gone, copy("older", "current", 2), newest])?._id).toBe("newest");
    expect(whichCopy([gone])?._id).toBe("gone");
  });
});
