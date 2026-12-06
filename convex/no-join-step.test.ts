/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const person = (email: string) => ({ subject: `user-${email}`, email, emailVerified: true, name: "Ada Lane" });

async function schoollessAccount(t: ReturnType<typeof convexTest>, email: string, invite?: { school: string; status?: "active" | "suspended"; expiresIn?: number }) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const accountId = await ctx.db.insert("accounts", { clerkId: `user-${email}`, email, emailVerified: true, name: "Ada Lane", status: "active", createdAt: now, updatedAt: now });
    if (!invite) return { accountId, schoolId: null };
    const schoolId = await ctx.db.insert("schools", { name: invite.school, slug: `s-${crypto.randomUUID()}`, verifiedDomains: [], status: invite.status ?? "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    await ctx.db.insert("membershipInvitations", { schoolId, email, role: "teacher", tokenHash: `hash-${crypto.randomUUID()}`, status: "pending", invitedByAccountId: accountId, expiresAt: now + (invite.expiresIn ?? 86_400_000), createdAt: now, updatedAt: now });
    return { accountId, schoolId };
  });
}

describe("a waiting invitation opens the school with no join step", () => {
  it("joins an account with no school to the school that invited its email", async () => {
    const t = convexTest(schema, modules);
    const { accountId, schoolId } = await schoollessAccount(t, "ada@school.test", { school: "Riverside" });
    expect(await t.withIdentity(person("ada@school.test")).mutation(api.memberships.acceptMyInvitation, {})).toEqual({ joined: true, schoolId });
    const membership = await t.run((ctx) => ctx.db.query("schoolMemberships").withIndex("by_account", (q) => q.eq("accountId", accountId)).first());
    expect(membership).toMatchObject({ schoolId, role: "teacher", status: "active" });
    // A second call finds the membership and does nothing.
    expect(await t.withIdentity(person("ada@school.test")).mutation(api.memberships.acceptMyInvitation, {})).toEqual({ joined: false });
  });

  it("leaves expired invitations and switched-off schools alone", async () => {
    const t = convexTest(schema, modules);
    await schoollessAccount(t, "late@school.test", { school: "Old", expiresIn: -1000 });
    await schoollessAccount(t, "off@school.test", { school: "Off", status: "suspended" });
    expect(await t.withIdentity(person("late@school.test")).mutation(api.memberships.acceptMyInvitation, {})).toEqual({ joined: false });
    expect(await t.withIdentity(person("off@school.test")).mutation(api.memberships.acceptMyInvitation, {})).toEqual({ joined: false });
    expect(await t.run((ctx) => ctx.db.query("schoolMemberships").collect())).toHaveLength(0);
    // Left waiting, they can still say which school they are from.
    expect(await t.withIdentity(person("late@school.test")).mutation(api.landingRequests.setMySchool, { school: "New School" })).toEqual({ status: "saved" });
  });
});

describe("a person with no school says which school they are from", () => {
  it("keeps the school on their request, reopened, and reads it back", async () => {
    const t = convexTest(schema, modules);
    const stranger = t.withIdentity(person("new@example.test"));
    expect(await stranger.query(api.landingRequests.mySchool, {})).toBeNull();
    await expect(stranger.mutation(api.landingRequests.setMySchool, { school: "   " })).rejects.toThrow("SCHOOL_NAME_REQUIRED");
    expect(await stranger.mutation(api.landingRequests.setMySchool, { school: "  Colegio   Base, Madrid " })).toEqual({ status: "saved" });
    expect(await stranger.query(api.landingRequests.mySchool, {})).toBe("Colegio Base, Madrid");
    const [row] = await t.run((ctx) => ctx.db.query("landingRequests").collect());
    expect(row).toMatchObject({ email: "new@example.test", school: "Colegio Base, Madrid", source: "sign_in", status: "new" });
    await t.run((ctx) => ctx.db.patch(row._id, { status: "closed" }));
    await stranger.mutation(api.landingRequests.setMySchool, { school: "Colegio Norte" });
    const rows = await t.run((ctx) => ctx.db.query("landingRequests").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ school: "Colegio Norte", status: "new" });
  });
});
