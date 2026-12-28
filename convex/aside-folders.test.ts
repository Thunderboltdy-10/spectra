/// <reference types="vite/client" />
import { expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { keepAside } from "./asideFolders";
import { asideCause, withFound } from "./asideShared";
import { UNDATED } from "../shared/work-edit";

const modules = import.meta.glob("./**/*.ts");
const photos = { id: "photos", path: "Trip/Photos", count: 300, kind: "pictures" as const };
const page = { id: "page", path: "Cells_files", count: 26, kind: "parts" as const };

async function world() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    const account = (name: string) => ctx.db.insert("accounts", { clerkId: `clerk_${name}`, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
    const schoolId = await ctx.db.insert("schools", { name: "Aside", slug: "aside", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await account("ana");
    const otherId = await account("bo");
    for (const id of [accountId, otherId]) await ctx.db.insert("schoolMemberships", { accountId: id, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const connectionId = await ctx.db.insert("cloudConnections", { accountId, provider: "microsoft", externalId: "drive", botId: "bot", label: "OneDrive", token: { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 }, state: "active", lastUsedAt: now, createdAt: now, updatedAt: now });
    return { accountId, connectionId };
  });
  const as = (name: string) => t.withIdentity({ subject: `clerk_${name}`, email: `${name}@example.test`, emailVerified: true });
  const { sourceMountId } = (await as("ana").mutation(api.sourceMounts.begin, { connectionId: ids.connectionId, provider: "microsoft", rootExternalId: "DRIVE!ROOT-1", title: "School", followsNew: true }))!;
  const mount = () => t.run(async (ctx) => (await ctx.db.get(sourceMountId))!);
  const found = (folders: Array<typeof photos | typeof page>, whole = true) => t.run(async (ctx) => void (await keepAside(ctx as never, (await ctx.db.get(sourceMountId))!, folders, whole)));
  const asked = () => t.run(async (ctx) => (await ctx.db.query("needsYou").collect()).filter((row) => row.causeKey === asideCause(sourceMountId)));
  return { t, as, sourceMountId, mount, found, asked };
}

it("asks once about the source material a folder set aside, and brings in only what is chosen", async () => {
  const { as, sourceMountId, mount, found, asked } = await world();
  await found([photos, page]);
  expect(await asked()).toHaveLength(1);
  const list = await as("ana").query(api.asideFolders.list, { mountId: sourceMountId });
  expect(list?.folders.map((folder) => folder.id)).toEqual(["photos", "page"]);

  expect(await as("ana").mutation(api.asideFolders.answer, { mountId: sourceMountId, bringIn: ["photos"] })).toMatchObject({ files: 300, folders: 1 });
  expect((await mount()).aside).toMatchObject({ bringIn: ["photos"], leave: ["page"] });

  // The next look finds the one left again: it keeps its answer, and nothing asks.
  await found([page]);
  expect((await mount()).aside).toMatchObject({ bringIn: ["photos"], leave: ["page"] });
  expect(await asked()).toHaveLength(0);
});

it("shows and takes answers from the folder's own account only", async () => {
  const { as, sourceMountId, found } = await world();
  await found([photos]);
  expect(await as("bo").query(api.asideFolders.list, { mountId: sourceMountId })).toBeNull();
  await expect(as("bo").mutation(api.asideFolders.answer, { mountId: sourceMountId, bringIn: ["photos"] })).rejects.toThrow("SOURCE_MOUNT_NOT_FOUND");
});

it("drops a folder that is gone only after a look through everything", () => {
  const first = withFound(undefined, [photos, page], true);
  expect(withFound(first, [photos], false)?.found).toHaveLength(2);
  expect(withFound(first, [photos], true)?.found).toEqual([photos]);
  expect(withFound(undefined, [], true)).toBeUndefined();
});

it("gives works from old imports no date and every work its size, once", async () => {
  const { t, as } = await world();
  const make = async (title: string) => ((await as("ana").mutation(api.spectraArtifacts.create, { blueprintKey: "document", title } as never)) as { artifactId: Id<"spectraArtifacts"> }).artifactId;
  const [brought, written] = [await make("Handout"), await make("Essay")];
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(brought))!;
    await ctx.db.patch(brought, { tags: [...row.tags, "imported"] });
  });
  await t.mutation(internal.orgTreeIntegrity.settleImports, {});
  const node = (id: Id<"spectraArtifacts">) => t.run((ctx) => ctx.db.query("orgNodes").withIndex("by_kind_source", (q) => q.eq("kind", "work").eq("sourceId", id)).first());
  expect(await node(brought)).toMatchObject({ activityAt: UNDATED });
  expect((await node(written))!.activityAt).toBeGreaterThan(UNDATED);
  expect((await node(written))!.size).toBeGreaterThan(0);
  expect(await t.mutation(internal.orgTreeIntegrity.settleImports, {})).toEqual({ patched: 0, done: true });
});
