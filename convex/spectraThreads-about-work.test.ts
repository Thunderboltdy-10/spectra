import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "about-work", email: "about-work@example.test", emailVerified: true };

describe("conversations about a work", () => {
  it("finds the old ones mainly about it and the recent ones that brought it in, and leaves out the rest", async () => {
    const t = convexTest(schema, modules);
    const { artifactId } = await t.run(async (ctx) => {
      const now = Date.now();
      const schoolId = await ctx.db.insert("schools", {
        name: "About", slug: `about-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now,
      });
      const accountId = await ctx.db.insert("accounts", {
        clerkId: identity.subject, email: identity.email, emailVerified: true, name: "About", status: "active", createdAt: now, updatedAt: now,
      });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      const artifactId = await ctx.db.insert("spectraArtifacts", {
        ownerAccountId: accountId, schoolId, blueprintKey: "document", schemaVersion: 2, title: "Essay", content: { blocks: [] }, textIndex: "", tags: [], status: "active", createdAt: now, updatedAt: now,
      });
      const thread = (title: string, at: number, extra: Record<string, unknown> = {}) =>
        ctx.db.insert("spectraThreads", { ownerAccountId: accountId, schoolId, title, origin: "chat", status: "active", createdAt: at, updatedAt: at, ...extra });
      // The oldest: mainly about the essay, far past the newest 400.
      await thread("Old essay chat", now - 10_000, { artifactId });
      await thread("Old mention", now - 9_000, { contextArtifactIds: [artifactId] });
      for (let index = 0; index < 400; index += 1) await thread(`Other ${index}`, now + index);
      await thread("Recent mention", now + 1_000, { contextArtifactIds: [artifactId] });
      return { artifactId };
    });
    const result = await t.withIdentity(identity).query(api.spectraThreads.aboutWork, { artifactId: String(artifactId) });
    expect(result.threads.map((thread) => thread.title)).toEqual(["Recent mention", "Old essay chat"]);
  });
});
