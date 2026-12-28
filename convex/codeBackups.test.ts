/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.ts");
const person = (name: string) => ({ subject: name, email: `${name}@code-backups.test`, emailVerified: true });
const OWNER = person("owner");
const OTHER = person("other");

async function seed(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const at = { createdAt: now, updatedAt: now };
    const schoolId = await ctx.db.insert("schools", {
      name: "School", slug: "code-backups", verifiedDomains: ["code-backups.test"], status: "active", timezone: "Europe/Madrid", policyVersion: 1, ...at,
    });
    const ids: Id<"accounts">[] = [];
    for (const who of [OWNER, OTHER]) {
      const accountId = await ctx.db.insert("accounts", { clerkId: who.subject, email: who.email, emailVerified: true, name: who.subject, status: "active", ...at });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, ...at });
      ids.push(accountId);
    }
    const item = (blueprintKey: string) =>
      ctx.db.insert("spectraArtifacts", { ownerAccountId: ids[0]!, schoolId, blueprintKey, title: "Trail map", content: {}, schemaVersion: 1, tags: [], status: "active", ...at });
    return { artifactId: await item("code"), documentId: await item("document") };
  });
}

afterEach(() => vi.useRealTimers());

describe("backups of code projects", () => {
  async function start() {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const seeded = await seed(t);
    const me = t.withIdentity(OWNER);
    const pack = async (words: string, begins: boolean, ends: boolean, artifactId: Id<"spectraArtifacts"> = seeded.artifactId, as = me) => {
      const storageId = await t.run((ctx) => ctx.storage.store(new Blob([words])));
      vi.advanceTimersByTime(10);
      await as.mutation(api.codeBackups.record, { artifactId, storageId, bytes: words.length, files: 3, begins, ends, computerName: "Laptop" });
      return storageId;
    };
    const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
    const rows = () => t.run((ctx) => ctx.db.query("codeBackups").collect());
    return { t, me, pack, settle, rows, ...seeded };
  }

  it("gives back the newest whole backup and what came after it, and lets the older ones go", async () => {
    const { t, me, pack, settle, rows, artifactId } = await start();
    const first = await pack("old", true, true);
    await pack("whole, part one", true, false);
    await pack("whole, part two", false, true);
    await pack("a change", false, true);
    // One that stopped half way is no backup yet.
    await pack("half", true, false);
    await settle();
    const found = await me.query(api.codeBackups.latest, { artifactId });
    expect(found).toMatchObject({ files: 3, computerName: "Laptop" });
    expect(found?.packs).toHaveLength(3);
    expect(await rows()).toHaveLength(4);
    expect(await t.run((ctx) => ctx.storage.getUrl(first))).toBeNull();
  });

  it("is its owner’s alone, and only for a code project", async () => {
    const { t, pack, artifactId, documentId } = await start();
    await pack("mine", true, true);
    const other = t.withIdentity(OTHER);
    await expect(other.query(api.codeBackups.latest, { artifactId })).rejects.toThrow();
    await expect(other.mutation(api.codeBackups.uploadUrl, { artifactId })).rejects.toThrow();
    await expect(other.mutation(api.codeBackups.forget, { artifactId })).rejects.toThrow();
    await expect(pack("theirs", true, true, artifactId, other)).rejects.toThrow();
    await expect(t.query(api.codeBackups.latest, { artifactId })).rejects.toThrow();
    await expect(pack("a document", true, true, documentId)).rejects.toThrow("CODE_BACKUP_NOT_YOURS");
  });

  it("goes with its bytes when it is turned off", async () => {
    const { t, me, pack, settle, rows, artifactId } = await start();
    const kept = await pack("mine", true, true);
    await me.mutation(api.codeBackups.forget, { artifactId });
    await settle();
    expect(await rows()).toEqual([]);
    expect(await t.run((ctx) => ctx.storage.getUrl(kept))).toBeNull();
    expect(await me.query(api.codeBackups.latest, { artifactId })).toBeNull();
    await t.mutation(internal.codeBackups.prune, { artifactId });
  });
});
