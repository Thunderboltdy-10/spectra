/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import { FOLLOW_FIRST_MS, FOLLOW_MAX_MS, FOLLOW_STOP_AFTER, followWait, nextFollowAt } from "./sourceMountsShared";

/*
 * New files in a synced OneDrive or Drive folder (sourceMountsShared.ts,
 * "New files"): looked for again while Spectra is open, each quiet look
 * doubles the wait up to a day, and a week of nothing new stops it until
 * something starts it again.
 */

const modules = import.meta.glob("./**/*.ts");
const token = { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 };

describe("following new files", () => {
  it("doubles the wait after each quiet look, up to a day, then stops", () => {
    const waits = Array.from({ length: FOLLOW_STOP_AFTER + 1 }, (_, quiet) => followWait(quiet));
    expect(waits.slice(0, 6)).toEqual([1, 2, 4, 8, 16, 32].map((times) => FOLLOW_FIRST_MS * times));
    expect(waits.slice(6, FOLLOW_STOP_AFTER)).toEqual(Array(FOLLOW_STOP_AFTER - 6).fill(FOLLOW_MAX_MS));
    expect(waits[FOLLOW_STOP_AFTER]).toBeNull();
  });

  it("only follows an active OneDrive or Drive folder with nothing else going on", () => {
    const base = { provider: "microsoft" as const, followsNew: true, state: "active" as const, createdAt: 1_000, lastScanAt: 10_000, quietScans: 2 };
    expect(nextFollowAt(base)).toBe(10_000 + FOLLOW_FIRST_MS * 4);
    expect(nextFollowAt({ ...base, provider: "notion" })).toBeNull();
    expect(nextFollowAt({ ...base, followsNew: false })).toBeNull();
    expect(nextFollowAt({ ...base, walkError: "FAILED" })).toBeNull();
    expect(nextFollowAt({ ...base, walk: { state: "{}", failures: 0, updatedAt: 1 } })).toBeNull();
    expect(nextFollowAt({ ...base, quietScans: FOLLOW_STOP_AFTER })).toBeNull();
  });

  it("starts a quiet look only when due, counts the quiet ones, and starts over when asked or when something came", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const now = Date.now();
      const clerkId = `clerk_follow_${crypto.randomUUID()}`;
      const schoolId = await ctx.db.insert("schools", {
        name: "Follow School", slug: `follow-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
      });
      const accountId = await ctx.db.insert("accounts", { clerkId, email: "follow@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      const connectionId = await ctx.db.insert("cloudConnections", {
        accountId, provider: "microsoft", externalId: "ms-follow", label: "ana@outlook.test", email: "ana@outlook.test", token, state: "active",
        abilities: { files: "on" }, scopes: [], lastUsedAt: now, createdAt: now, updatedAt: now,
      });
      return { clerkId, connectionId };
    });
    const me = t.withIdentity({ subject: ids.clerkId, email: "follow@example.test", emailVerified: true });
    const begun = (await me.mutation(api.sourceMounts.begin, { connectionId: ids.connectionId, provider: "microsoft", rootExternalId: "ROOT1234!101", title: "IBDP1", followsNew: true }))!;
    const mount = () => t.run((ctx) => ctx.db.get(begun.sourceMountId));
    const finish = (taken: number) => me.mutation(api.sourceMounts.saveWalk, { sourceMountId: begun.sourceMountId, note: "", startedAt: Date.now(), taken });

    // Just looked through: not due yet.
    await finish(3);
    expect((await mount())!.quietScans).toBe(0);
    expect(await me.mutation(api.sourceMounts.startLook, { sourceMountId: begun.sourceMountId })).toEqual({ started: false });
    const waiting = await me.query(api.sourceMounts.waiting, {});
    expect(waiting.find((row) => row.sourceMountId === begun.sourceMountId)?.followAt).toBeGreaterThan(Date.now());

    // Due: a quiet look starts, and one that found nothing doubles the next wait.
    await t.run((ctx) => ctx.db.patch(begun.sourceMountId, { lastScanAt: Date.now() - FOLLOW_FIRST_MS - 1 }));
    expect(await me.mutation(api.sourceMounts.startLook, { sourceMountId: begun.sourceMountId })).toEqual({ started: true });
    expect((await mount())!.walk?.rescan).toBe(true);
    expect((await me.query(api.sourceMounts.waiting, {})).find((row) => row.sourceMountId === begun.sourceMountId)?.rescan).toBe(true);
    await finish(0);
    expect((await mount())!.quietScans).toBe(1);

    // A week of nothing: it stops by itself.
    await t.run((ctx) => ctx.db.patch(begun.sourceMountId, { quietScans: FOLLOW_STOP_AFTER, lastScanAt: 0 }));
    expect(await me.mutation(api.sourceMounts.startLook, { sourceMountId: begun.sourceMountId })).toEqual({ started: false });
    expect(nextFollowAt((await mount())!)).toBeNull();

    // Check for new files starts it again at once.
    expect(await me.mutation(api.sourceMounts.startLook, { sourceMountId: begun.sourceMountId, now: true })).toEqual({ started: true });
    expect((await mount())!.quietScans).toBe(0);
    // Something new came: the count starts over.
    await finish(2);
    expect((await mount())!.quietScans).toBe(0);
  });
});
