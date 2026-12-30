/// <reference types="vite/client" />
import { expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.ts");
const person = (name: string) => ({ subject: name, email: `${name}@fresh.test`, emailVerified: true });

/** Ana has a picture in a work and a backup; Ben learned both files' ids. */
async function seeded() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const at = { createdAt: now, updatedAt: now };
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "fresh", verifiedDomains: ["fresh.test"], status: "active", timezone: "Europe/Madrid", policyVersion: 1, ...at });
    const accounts: Id<"accounts">[] = [];
    for (const name of ["ana", "ben"]) {
      const who = person(name);
      const accountId = await ctx.db.insert("accounts", { clerkId: who.subject, email: who.email, emailVerified: true, name, status: "active", ...at });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, ...at });
      accounts.push(accountId);
    }
    const [ana, ben] = accounts as [Id<"accounts">, Id<"accounts">];
    const work = (ownerAccountId: Id<"accounts">, blueprintKey: string) =>
      ctx.db.insert("spectraArtifacts", { ownerAccountId, schoolId, blueprintKey, title: "Work", content: {}, schemaVersion: 1, tags: [], status: "active", ...at });
    const picture = await ctx.storage.store(new Blob(["ana's picture"], { type: "image/png" }));
    await ctx.db.insert("artifactAssets", { artifactId: await work(ana, "document"), schoolId, uploadedByAccountId: ana, storageId: picture, path: "images/a.png", name: "a.png", mediaType: "image/png", bytes: 13, sha256: "0".repeat(64), status: "active", ...at });
    const backup = await ctx.storage.store(new Blob(["ana's backup"]));
    await ctx.db.insert("deviceBackups", { accountId: ana, storeId: "ana-desk", storageId: backup, bytes: 12, works: 1, full: true, createdAt: now });
    const screenshot = await ctx.storage.store(new Blob(["ana's screen"]));
    await ctx.db.insert("feedbackReports", { reporterAccountId: ana, category: "other", sentiment: "neutral", subject: "Hello", message: "Hello there", screenshotStorageId: screenshot, status: "new", visibility: "reporter_and_responders", ...at });
    return { ana, ben, code: await work(ben, "code"), files: { picture, backup, screenshot } };
  });
  return { t, ...ids, asBen: t.withIdentity(person("ben")) };
}

const feedback = { category: "other" as const, sentiment: "neutral" as const, subject: "Hello", message: "Hello there" };

it.each(["picture", "backup", "screenshot"] as const)("doesn't take someone else's %s as one's own upload, by its id", async (which) => {
  const { t, asBen, code, files } = await seeded();
  const storageId = files[which];
  const refused = async (call: Promise<unknown>) => expect(call).rejects.toThrow("UPLOAD_NOT_FOUND");
  await refused(asBen.mutation(api.deviceWorks.recordBackup, { storeId: "ben-desk", storageId, bytes: 1, works: 1, full: true }));
  await refused(asBen.mutation(api.codeBackups.record, { artifactId: code, storageId, bytes: 1, files: 1, begins: true, ends: true }));
  await refused(asBen.mutation(api.administration.submitFeedback, { ...feedback, screenshotStorageId: storageId }));
  await refused(asBen.mutation(api.administration.submitFeedback, { ...feedback, attachments: [{ storageId, name: "x", mediaType: "text/plain", bytes: 1 }] }));
  const { stagedId } = await asBen.mutation(api.stagedUploads.begin, {});
  await refused(asBen.mutation(api.stagedUploads.claim, { stagedId, storageId }));
  expect(await t.run(async (ctx) => (await ctx.db.system.get(storageId)) !== null)).toBe(true);
});

it("takes a fresh upload once, and keeps a file someone else holds when a backup is let go", async () => {
  const { t, ben, asBen, files } = await seeded();
  const mine = await t.run((ctx) => ctx.storage.store(new Blob(["ben's own"])));
  await asBen.mutation(api.administration.submitFeedback, { ...feedback, screenshotStorageId: mine });
  await expect(asBen.mutation(api.deviceWorks.recordBackup, { storeId: "ben-desk", storageId: mine, bytes: 1, works: 1, full: true })).rejects.toThrow("UPLOAD_NOT_FOUND");
  // A row from before this was checked: letting it go leaves Ana's picture alone.
  await t.run(async (ctx) => {
    for (let at = 1; at <= 3; at++) await ctx.db.insert("deviceBackups", { accountId: ben, storeId: "web:w", storageId: files.picture, bytes: 1, works: 1, full: true, createdAt: at });
  });
  await t.mutation(internal.deviceWorks.pruneBackups, { accountId: ben, storeId: "web:w" });
  expect(await t.run(async (ctx) => (await ctx.db.system.get(files.picture)) !== null)).toBe(true);
});
