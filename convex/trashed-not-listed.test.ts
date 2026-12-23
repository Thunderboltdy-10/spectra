/// <reference types="vite/client" />
import { expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.ts");

it("leaves out of the list what its owner put in the Trash, until it is restored", async () => {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const as = { subject: "clerk_ana", email: "ana@example.test", emailVerified: true };
  await t.run(async (ctx) => {
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "school", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: "clerk_ana", email: "ana@example.test", emailVerified: true, name: "ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
  });
  const ana = t.withIdentity(as);
  const make = async (title: string) => (await ana.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title })) as unknown as Id<"spectraArtifacts"> | { artifactId: Id<"spectraArtifacts"> };
  const idOf = (made: Awaited<ReturnType<typeof make>>) => (typeof made === "string" ? made : made.artifactId);
  const gone = idOf(await make("Old plan"));
  await make("Essay");
  const titles = async () => (await ana.query(api.spectraArtifacts.list, { placement: "all" })).map((row) => String((row as { title?: unknown }).title)).sort();
  expect(await titles()).toEqual(["Essay", "Old plan"]);

  const node = await t.run(async (ctx) => (await ctx.db.query("orgNodes").collect()).find((row) => row.sourceId === gone)!._id);
  await ana.mutation(api.orgTree.trash, { nodeIds: [node] });
  expect(await titles()).toEqual(["Essay"]);
  await ana.mutation(api.orgTree.restore, { nodeIds: [node] });
  expect(await titles()).toEqual(["Essay", "Old plan"]);
});
