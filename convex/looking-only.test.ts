/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  const artifactId = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Looking", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: "ana", email: "ana@example.test", emailVerified: true, name: "ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    return ctx.db.insert("spectraArtifacts", { ownerAccountId: accountId, schoolId, blueprintKey: "document", title: "Essay", tags: [], content: { type: "doc", content: [] }, textIndex: "Essay", status: "active", createdAt: now, updatedAt: now });
  });
  const ana = { subject: "ana", email: "ana@example.test", emailVerified: true };
  return { t, artifactId, full: t.withIdentity(ana), looking: t.withIdentity({ ...ana, access: "read" }) };
}

describe("a page that may only look", () => {
  it("sees what the person sees, and is told it may not change it", async () => {
    const { artifactId, full, looking } = await setup();
    const access = { resourceType: "artifact" as const, resourceId: artifactId };
    expect(await full.query(api.authority.access, access)).toMatchObject({ allowed: true, level: "modify" });
    const seen = await looking.query(api.authority.access, access);
    expect(seen).toMatchObject({ allowed: true, level: "read" });
    expect(seen.capabilities).not.toEqual(expect.arrayContaining(["modify"]));
    expect(await looking.query(api.spectraArtifacts.get, { artifactId })).toMatchObject({ title: "Essay" });
  });

  it("changes nothing, whatever it calls", async () => {
    const { t, artifactId, looking } = await setup();
    const refused = /ASSISTANT_READ_ONLY/;
    await expect(looking.mutation(api.assistantGrants.create, { clientName: "x", assistantName: "x", scopes: ["work.write"], codeId: "c" })).rejects.toThrow(refused);
    await expect(looking.mutation(api.spectraArtifacts.permanentlyDelete, { artifactId })).rejects.toThrow(refused);
    await expect(looking.action(api.workspaceMotifs.forName, { name: "Biology" } as never)).rejects.toThrow(refused);
    expect(await t.run((ctx) => ctx.db.query("assistantGrants").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get(artifactId))).toMatchObject({ status: "active" });
  });

  it("can still search, which is an action", async () => {
    const { looking } = await setup();
    expect(await looking.action(api.semantic.search, { query: "" })).toMatchObject({ results: [] });
  });
});
