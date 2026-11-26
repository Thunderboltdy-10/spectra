/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const person = (name: string) => ({ subject: name, email: `${name}@staged.test`, emailVerified: true });

async function account(t: ReturnType<typeof convexTest>, name: string) {
  await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name, slug: name, verifiedDomains: ["staged.test"], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@staged.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
  });
  return t.withIdentity(person(name));
}

describe("large requests through storage", () => {
  it("are read by who sent them, once, and dropped after", async () => {
    const t = convexTest(schema, modules);
    const one = await account(t, "staged-one");
    const two = await account(t, "staged-two");
    const { stagedId } = await one.mutation(api.stagedUploads.begin, {});
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["body"])));
    await expect(two.mutation(api.stagedUploads.claim, { stagedId, storageId })).rejects.toThrow("UPLOAD_NOT_FOUND");
    expect((await one.mutation(api.stagedUploads.claim, { stagedId, storageId })).bytes).toBe(4);
    const second = await two.mutation(api.stagedUploads.begin, {});
    await expect(two.mutation(api.stagedUploads.claim, { stagedId: second.stagedId, storageId })).rejects.toThrow("UPLOAD_NOT_FOUND");
    await one.mutation(api.stagedUploads.done, { stagedId });
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull();
  });

  it("leaves nothing behind when a request never finished", async () => {
    const t = convexTest(schema, modules);
    const one = await account(t, "staged-three");
    const { stagedId } = await one.mutation(api.stagedUploads.begin, {});
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["body"])));
    await one.mutation(api.stagedUploads.claim, { stagedId, storageId });
    await t.run((ctx) => ctx.db.patch(stagedId, { createdAt: Date.now() - 3 * 60 * 60 * 1000 }));
    await t.mutation(internal.stagedUploads.sweep, {});
    expect(await t.run(async (ctx) => [await ctx.db.get(stagedId), await ctx.db.system.get(storageId)])).toEqual([null, null]);
  });
});
