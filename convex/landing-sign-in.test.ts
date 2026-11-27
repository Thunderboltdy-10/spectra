/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const person = (email: string, name = "Ada Lane") => ({ subject: `user-${email}`, email, emailVerified: true, name });

describe("sign-ins with no school reach the platform team", () => {
  it("records a refused sign-in once per address, from the session's own identity", async () => {
    const t = convexTest(schema, modules);
    const stranger = t.withIdentity(person("Stranger@Example.test"));
    await expect(stranger.mutation(api.identity.registerSelf, {})).rejects.toThrow("IDENTITY_NOT_INVITED");
    expect(await stranger.mutation(api.landingRequests.recordSignIn, {})).toEqual({ status: "recorded" });
    expect(await stranger.mutation(api.landingRequests.recordSignIn, { name: "Someone else" })).toEqual({ status: "already" });
    const rows = await t.run((ctx) => ctx.db.query("landingRequests").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: "stranger@example.test", name: "Ada Lane", source: "sign_in", status: "new" });
  });

  it("marks a landing request from the same address as signed in, without a second row", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("landingRequests", { email: "head@school.test", name: "Head", school: "North", role: "Head", message: "", usesManageBac: true, status: "new", createdAt: now, updatedAt: now });
    });
    await t.withIdentity(person("head@school.test")).mutation(api.landingRequests.recordSignIn, {});
    const rows = await t.run((ctx) => ctx.db.query("landingRequests").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBeUndefined();
    expect(rows[0].signedInAt).toBeTypeOf("number");
  });

  it("skips someone who already belongs to a school", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const now = Date.now();
      const schoolId = await ctx.db.insert("schools", { name: "In School", slug: "in-school", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
      const accountId = await ctx.db.insert("accounts", { clerkId: "user-member@school.test", email: "member@school.test", emailVerified: true, name: "Member", status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { schoolId, accountId, role: "student", status: "active", createdAt: now, updatedAt: now } as never);
    });
    expect(await t.withIdentity(person("member@school.test")).mutation(api.landingRequests.recordSignIn, {})).toEqual({ status: "skipped" });
  });
});
