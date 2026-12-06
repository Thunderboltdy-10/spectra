/// <reference types="vite/client" />
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { handle, type Env } from "../workers/blobs/src/index";
import { bytesReadUrl, storedBytes } from "./blobStore";
import { ATTACHMENT_KEPT_MS } from "./runAttachmentSweep";
import { PAYLOAD_RELEASE_GRACE_MS } from "../shared/replica-truth";
import { INTAKE_ATTESTATION_PURPOSE, INTAKE_ATTESTATION_VERSION } from "../shared/intake-attestation";
import { pumpTimers } from "../src/test/convex-timers";

/*
 * Document images, collaboration snapshots, chat attachments and desktop
 * backups go to R2 (docs/workspace/06-data.md, "Bytes go to R2"). Each runs
 * against the real blob Worker over an in-memory bucket: a caller that says it
 * reads receipts gets an R2 address and its bytes land there; reads take R2
 * first and fall back to Convex; deleting a row lets its R2 object go; and a
 * caller that doesn't ask still gets Convex storage, as before.
 */

const modules = import.meta.glob("./**/*.ts");
const ORIGIN = "https://blobs.test";
const SECRET = "blob-files-test-key";
const identity = { subject: "blob-files", email: "files@example.test", emailVerified: true as const };

function bucket() {
  const kept = new Map<string, Uint8Array>();
  const meta = (key: string) => (kept.has(key) ? { key, size: kept.get(key)!.length, httpEtag: `"${key}"`, httpMetadata: {} } : null);
  const BLOBS = {
    async head(key: string) { return meta(key); },
    async get(key: string) { return kept.has(key) ? { ...meta(key)!, body: new Blob([kept.get(key)! as BlobPart]).stream() } : null; },
    async put(key: string, body: ArrayBuffer) { kept.set(key, new Uint8Array(body)); return meta(key); },
    async delete(key: string) { kept.delete(key); },
  } as unknown as Env["BLOBS"];
  return { kept, env: { BLOBS, BLOB_SIGNING_KEY: SECRET } as Env };
}

let store: ReturnType<typeof bucket>;

beforeEach(() => {
  vi.stubEnv("BLOB_WORKER_URL", ORIGIN);
  vi.stubEnv("BLOB_SIGNING_KEY", SECRET);
  store = bucket();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (!request.url.startsWith(ORIGIN)) throw new Error(`unexpected fetch ${request.url}`);
    return handle(request, store.env);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function fixture() {
  const t = convexTest(schema, modules);
  for (const name of ["orgNodeCountByType", "orgNodeCountByWorkspace", "orgNodeCountByParent"]) aggregateTest.register(t, name);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Files", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Files", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { schoolId, accountId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const artifactId = await ctx.db.insert("spectraArtifacts", { schoolId, ownerAccountId: accountId, blueprintKey: "document", title: "Essay", content: {}, textIndex: "", tags: [], status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("collaborationRooms", { artifactId, schoolId, typeKey: "document", provider: "self_hosted_yjs", partitionKey: "root", schemaVersion: 2, policyVersion: 0, status: "active", nextSequence: 1, snapshotSequence: 0, uncompactedBytes: 0, createdAt: now, updatedAt: now });
    return { accountId, schoolId, artifactId };
  });
  return { t, ...ids, user: t.withIdentity(identity) };
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** Sends bytes the way each caller does; the answer is a receipt (R2) or a storageId (Convex). */
async function send(address: string, text: string, mediaType = "text/plain") {
  const response = await fetch(address, { method: "POST", body: text, headers: { "Content-Type": mediaType } });
  return (await response.json()) as { receipt?: string; storageId?: Id<"_storage"> };
}

/** Convex storage in convex-test: upload addresses are not served, so old clients store directly. */
const storeInConvex = (t: Awaited<ReturnType<typeof fixture>>["t"], text: string, mediaType = "text/plain") =>
  t.run((ctx) => ctx.storage.store(new Blob([text], { type: mediaType })));

const keyOf = (receipt: string) => JSON.parse(Buffer.from(receipt.split(".")[0]!, "base64url").toString()).key as string;

/** Runs what was scheduled (R2 deletes, pruning); timers are fake from the start so nothing runs on its own. */
async function drain(t: Awaited<ReturnType<typeof fixture>>["t"]) {
  await t.finishAllScheduledFunctions(pumpTimers());
}

function attestation(input: { targetId: string; attemptId: string; storageId: string; bytes: number; sha256: string; mediaType: string; accountId: string }) {
  const now = Date.now();
  return {
    version: INTAKE_ATTESTATION_VERSION, purpose: INTAKE_ATTESTATION_PURPOSE, kind: "asset" as const,
    actorClerkId: identity.subject, actorAccountId: input.accountId, targetId: input.targetId, attemptId: input.attemptId,
    storageId: input.storageId, bytes: input.bytes, sha256: input.sha256, mediaType: input.mediaType,
    issuedAt: now, expiresAt: now + 60_000, nonce: crypto.randomUUID().replaceAll("-", ""), signature: "s".repeat(64),
  };
}

describe("images placed in documents", () => {
  const PNG = "png-bytes";
  const begin = (user: Awaited<ReturnType<typeof fixture>>["user"], artifactId: Id<"spectraArtifacts">, blobs?: boolean) =>
    user.mutation(api.artifactAssets.beginUpload, { artifactId, path: `images/${crypto.randomUUID()}.png`, name: "a.png", mediaType: "image/png", bytes: PNG.length, sha256: sha(PNG), ...(blobs ? { blobs } : {}) });

  it("go to R2 on the Worker's receipt, are read from there, and go with the asset", async () => {
    const { user, artifactId, accountId, t } = await fixture();
    const started = await begin(user, artifactId, true);
    if (started.reused) throw new Error("expected a new upload");
    expect(started.uploadUrl.startsWith(`${ORIGIN}/b/a/${started.assetId}/`)).toBe(true);
    const { receipt } = await send(started.uploadUrl, PNG, "image/png");
    await user.mutation(internal.artifactAssets.commitVerifiedUpload, {
      assetId: started.assetId, receipt, uploadReceipt: started.uploadReceipt!,
      attestation: attestation({ targetId: started.assetId, attemptId: started.uploadReceipt!, storageId: receipt!, bytes: PNG.length, sha256: sha(PNG), mediaType: "image/png", accountId }),
    });
    const row = await t.run((ctx) => ctx.db.get(started.assetId));
    expect(row?.blobKey).toBe(keyOf(receipt!));
    expect(row?.storageId).toBeUndefined();
    const content = await user.query(api.artifactAssets.getContent, { assetId: started.assetId });
    expect(content.url?.startsWith(`${ORIGIN}/b/a/`)).toBe(true);
    expect(await (await fetch(content.url!)).text()).toBe(PNG);

    await user.mutation(api.artifactAssets.revoke, { assetId: started.assetId });
    await drain(t);
    expect(store.kept.has(row!.blobKey!)).toBe(false);
  });

  it("refuse a receipt for another asset", async () => {
    const { user, artifactId, accountId } = await fixture();
    const first = await begin(user, artifactId, true);
    const second = await begin(user, artifactId, true);
    if (first.reused || second.reused) throw new Error("expected new uploads");
    const { receipt } = await send(first.uploadUrl, PNG, "image/png");
    await expect(user.mutation(internal.artifactAssets.commitVerifiedUpload, {
      assetId: second.assetId, receipt, uploadReceipt: second.uploadReceipt!,
      attestation: attestation({ targetId: second.assetId, attemptId: second.uploadReceipt!, storageId: receipt!, bytes: PNG.length, sha256: sha(PNG), mediaType: "image/png", accountId }),
    })).rejects.toThrow("BLOB_RECEIPT_INVALID");
  });

  it("still go to Convex for a caller that doesn't ask, and are read from there", async () => {
    const { user, artifactId, accountId, t } = await fixture();
    const started = await begin(user, artifactId);
    if (started.reused) throw new Error("expected a new upload");
    expect(started.uploadUrl.startsWith(ORIGIN)).toBe(false);
    const storageId = await storeInConvex(t, PNG, "image/png");
    await user.mutation(internal.artifactAssets.commitVerifiedUpload, {
      assetId: started.assetId, storageId, uploadReceipt: started.uploadReceipt!,
      attestation: attestation({ targetId: started.assetId, attemptId: started.uploadReceipt!, storageId, bytes: PNG.length, sha256: sha(PNG), mediaType: "image/png", accountId }),
    });
    const content = await user.query(api.artifactAssets.getContent, { assetId: started.assetId });
    expect(content.url).toBeTruthy();
    expect(content.url!.startsWith(ORIGIN)).toBe(false);
    expect(store.kept.size).toBe(0);
  });
});

describe("collaboration snapshots", () => {
  const BODY = JSON.stringify({ content: { blocks: [{ id: "a", text: "large" }] } });
  const manifest = (ids: { artifactId: Id<"spectraArtifacts">; accountId: Id<"accounts"> }) => ({
    artifactId: ids.artifactId, accountId: ids.accountId, kind: "projection" as const, digest: sha(BODY), byteLength: Buffer.byteLength(BODY),
    mediaType: "application/json", manifestVersion: 1, partitionKey: "root", policyVersion: 0,
  });

  it("go to R2 on the Worker's receipt, are read from there, and go when released", async () => {
    const f = await fixture();
    const address = await f.t.mutation(internal.collaborationDurablePayload.issueUpload, { accountId: f.accountId, artifactId: f.artifactId, partitionKey: "root", policyVersion: 0, blobs: true });
    expect(address.startsWith(`${ORIGIN}/b/c/${f.artifactId}/`)).toBe(true);
    const { receipt } = await send(address, BODY, "application/json");
    const { payloadRef } = await f.t.mutation(internal.collaborationDurablePayload.put, { ...manifest(f), receipt });
    // The same receipt can't be taken by a second row.
    expect((await f.t.mutation(internal.collaborationDurablePayload.put, { ...manifest(f), receipt })).payloadRef).toBe(payloadRef);
    const meta = await f.t.query(internal.collaborationDurablePayload.getMeta, { payloadRef });
    expect(meta?.blobKey).toBe(keyOf(receipt!));
    expect(meta?.storageId).toBeUndefined();
    const url = await f.t.run((ctx) => bytesReadUrl(ctx, meta!));
    expect(await (await fetch(url!)).text()).toBe(BODY);

    await f.t.run(async (ctx) => ctx.db.patch(ctx.db.normalizeId("collaborationDurablePayloads", payloadRef)!, { createdAt: Date.now() - PAYLOAD_RELEASE_GRACE_MS - 1 }));
    expect(await f.t.mutation(internal.durablePayloadOwnership.release, { payloadRef })).toBe(true);
    await drain(f.t);
    expect(store.kept.size).toBe(0);
  });

  it("refuse a receipt whose bytes are not the ones described", async () => {
    const f = await fixture();
    const address = await f.t.mutation(internal.collaborationDurablePayload.issueUpload, { accountId: f.accountId, artifactId: f.artifactId, partitionKey: "root", policyVersion: 0, blobs: true });
    const { receipt } = await send(address, `${BODY} `, "application/json");
    await expect(f.t.mutation(internal.collaborationDurablePayload.put, { ...manifest(f), receipt })).rejects.toThrow("MISMATCH");
    expect(await f.t.run((ctx) => ctx.db.query("collaborationDurablePayloads").collect())).toEqual([]);
  });

  it("still go to Convex for a gateway that doesn't ask", async () => {
    const f = await fixture();
    const address = await f.t.mutation(internal.collaborationDurablePayload.issueUpload, { accountId: f.accountId, artifactId: f.artifactId, partitionKey: "root", policyVersion: 0 });
    expect(address.startsWith(ORIGIN)).toBe(false);
    const storageId = await storeInConvex(f.t, BODY, "application/json");
    const { payloadRef } = await f.t.mutation(internal.collaborationDurablePayload.put, { ...manifest(f), storageId });
    const meta = await f.t.query(internal.collaborationDurablePayload.getMeta, { payloadRef });
    expect(meta?.storageId).toBe(storageId);
    expect(await f.t.run(async (ctx) => (await storedBytes(ctx as never, meta!))?.text())).toBe(BODY);
  });
});

describe("chat attachments", () => {
  const FILE = "notes for the essay";
  async function run(f: Awaited<ReturnType<typeof fixture>>) {
    return f.t.run(async (ctx) => {
      const now = Date.now();
      return ctx.db.insert("spectraAiRuns", {
        ownerAccountId: f.accountId, schoolId: f.schoolId, sourceSurface: "workspace", status: "running", phase: "applying",
        userPrompt: "Read this", executionId: "execution-1", attemptCount: 1, createdAt: now, updatedAt: now,
      } as never);
    });
  }
  const begin = (f: Awaited<ReturnType<typeof fixture>>, runId: Id<"spectraAiRuns">, blobs?: boolean) =>
    f.user.mutation(api.spectraRuns.beginRunAttachmentUpload, {
      runId, executionId: "execution-1", originalFileId: crypto.randomUUID(), name: "notes.txt", mimeType: "text/plain",
      size: FILE.length, handling: "text", sha256: sha(FILE), ...(blobs ? { blobs } : {}),
    });

  it("go to R2 on the Worker's receipt, are read from there, and go when they expire", async () => {
    const f = await fixture();
    const runId = await run(f);
    const started = await begin(f, runId, true);
    if (started.reused) throw new Error("expected a new upload");
    expect(started.uploadUrl.startsWith(`${ORIGIN}/b/r/${started.runAttachmentId}/`)).toBe(true);
    const { receipt } = await send(started.uploadUrl, FILE);
    await f.t.mutation(internal.spectraRuns.finalizeRunAttachmentUpload, { runAttachmentId: started.runAttachmentId, receipt, uploadReceipt: started.uploadReceipt });
    const [listed] = await f.user.query(api.spectraRuns.listRunAttachments, { runId, executionId: "execution-1" });
    expect(listed?.url?.startsWith(`${ORIGIN}/b/r/`)).toBe(true);
    expect(await (await fetch(listed!.url!)).text()).toBe(FILE);

    // A follow-up run's copy shares the bytes: they stay until no row holds them.
    const key = keyOf(receipt!);
    const copyId = await f.t.run(async (ctx) => {
      const row = (await ctx.db.get(started.runAttachmentId))!;
      const { _id, _creationTime, ...rest } = row;
      return ctx.db.insert("spectraRunAttachments", { ...rest, createdAt: Date.now() });
    });
    await f.t.run((ctx) => ctx.db.patch(started.runAttachmentId, { createdAt: Date.now() - ATTACHMENT_KEPT_MS - 1 }));
    await f.t.mutation(internal.runAttachmentSweep.sweep, {});
    await drain(f.t);
    expect((await f.t.run((ctx) => ctx.db.get(started.runAttachmentId)))?.blobKey).toBeUndefined();
    expect(store.kept.has(key)).toBe(true);
    await f.t.run((ctx) => ctx.db.patch(copyId, { createdAt: Date.now() - ATTACHMENT_KEPT_MS - 1 }));
    await f.t.mutation(internal.runAttachmentSweep.sweep, {});
    await drain(f.t);
    expect(store.kept.has(key)).toBe(false);
  });

  it("refuse a receipt for other bytes or another attachment", async () => {
    const f = await fixture();
    const runId = await run(f);
    const first = await begin(f, runId, true);
    const second = await begin(f, runId, true);
    if (first.reused || second.reused) throw new Error("expected new uploads");
    const { receipt } = await send(first.uploadUrl, FILE);
    await expect(f.t.mutation(internal.spectraRuns.finalizeRunAttachmentUpload, { runAttachmentId: second.runAttachmentId, receipt, uploadReceipt: second.uploadReceipt })).rejects.toThrow("BLOB_RECEIPT_INVALID");
    const other = await send((await begin(f, runId, true) as { uploadUrl: string }).uploadUrl, "other bytes");
    expect(other.receipt).toBeTruthy();
    const { receipt: wrong } = await send(second.uploadUrl, `${FILE}!`);
    await expect(f.t.mutation(internal.spectraRuns.finalizeRunAttachmentUpload, { runAttachmentId: second.runAttachmentId, receipt: wrong, uploadReceipt: second.uploadReceipt })).rejects.toThrow("ATTACHMENT_UPLOAD_INTEGRITY_FAILED");
  });

  it("still go to Convex for a server that doesn't ask, and are read from there", async () => {
    const f = await fixture();
    const runId = await run(f);
    const started = await begin(f, runId);
    if (started.reused) throw new Error("expected a new upload");
    expect(started.uploadUrl.startsWith(ORIGIN)).toBe(false);
    const storageId = await storeInConvex(f.t, FILE);
    await f.t.mutation(internal.spectraRuns.finalizeRunAttachmentUpload, { runAttachmentId: started.runAttachmentId, storageId, uploadReceipt: started.uploadReceipt });
    const [listed] = await f.user.query(api.spectraRuns.listRunAttachments, { runId, executionId: "execution-1" });
    expect(listed?.url).toBeTruthy();
    expect(listed!.url!.startsWith(ORIGIN)).toBe(false);
  });
});

describe("desktop backups", () => {
  const BUNDLE = JSON.stringify({ works: [{ id: "w1", text: "hello" }] });

  it("go to R2 on the Worker's receipt, are read from there, and old ones go", async () => {
    const f = await fixture();
    const keys: string[] = [];
    for (let index = 0; index < 3; index++) {
      const address = await f.user.mutation(api.deviceWorks.backupUploadUrl, { blobs: true });
      expect(address.startsWith(`${ORIGIN}/b/d/${f.accountId}/`)).toBe(true);
      const { receipt } = await send(address, `${BUNDLE}${index}`, "application/json");
      keys.push(keyOf(receipt!));
      // The size recorded is the one the Worker measured, whatever the caller says.
      await f.user.mutation(api.deviceWorks.recordBackup, { storeId: "web:w1", receipt, bytes: 1, works: 1, full: true });
      await drain(f.t);
    }
    const rows = await f.t.run((ctx) => ctx.db.query("deviceBackups").collect());
    expect(rows.map((row) => row.blobKey).sort()).toEqual(keys.slice(1).sort());
    expect(rows.every((row) => row.bytes === BUNDLE.length + 1 && !row.storageId)).toBe(true);
    // A browser keeps its newest two; the oldest went from R2 too.
    expect(store.kept.has(keys[0]!)).toBe(false);
    const url = await f.t.run(async (ctx) => bytesReadUrl(ctx, rows[0]!));
    expect(await (await fetch(url!)).text()).toMatch(/^\{"works"/);
  });

  it("refuse a receipt taken twice or for another account", async () => {
    const f = await fixture();
    const { receipt } = await send((await f.user.mutation(api.deviceWorks.backupUploadUrl, { blobs: true }))!, BUNDLE, "application/json");
    await f.user.mutation(api.deviceWorks.recordBackup, { storeId: "desk-1", receipt, bytes: BUNDLE.length, works: 1, full: true });
    await expect(f.user.mutation(api.deviceWorks.recordBackup, { storeId: "desk-1", receipt, bytes: BUNDLE.length, works: 1, full: true })).rejects.toThrow("BACKUP_RECEIPT_USED");
    const foreign = await fetch(`${ORIGIN}/b/d/someone-else/0f8e7d6c-5b4a-4321-9876-abcdefabcdef`).catch(() => null);
    expect(foreign?.status).toBe(403);
  });

  it("are read by another computer whether they are in R2 or Convex", async () => {
    const f = await fixture();
    const oldId = await storeInConvex(f.t, BUNDLE, "application/json");
    // An older Spectra for desktop: a Convex address, and a storageId back.
    const old = await f.user.mutation(api.deviceWorks.backupUploadUrl, {});
    expect(old!.startsWith(ORIGIN)).toBe(false);
    await f.user.mutation(api.deviceWorks.recordBackup, { storeId: "desk-old", storageId: oldId, bytes: BUNDLE.length, works: 1, full: true });
    const { receipt } = await send((await f.user.mutation(api.deviceWorks.backupUploadUrl, { blobs: true }))!, BUNDLE, "application/json");
    await f.user.mutation(api.deviceWorks.recordBackup, { storeId: "desk-new", receipt, bytes: BUNDLE.length, works: 1, full: true });
    const chains = await f.user.query(api.deviceWorks.backupsToRestore, { storeId: "desk-third" });
    const urls = Object.fromEntries(chains.map((chain) => [chain.storeId, chain.backups[0]!.url]));
    expect(urls["desk-new"]?.startsWith(`${ORIGIN}/b/d/`)).toBe(true);
    expect(urls["desk-old"]).toBeTruthy();
    expect(urls["desk-old"]!.startsWith(ORIGIN)).toBe(false);
  });
});

describe("moving older files to R2", () => {
  it("copies each table's Convex bytes, keeps the copy while checked, then lets it go", async () => {
    vi.stubEnv("BLOB_KEEP_CONVEX_COPIES", "1");
    const f = await fixture();
    const now = Date.now();
    const rows = await f.t.run(async (ctx) => {
      const file = (text: string, type: string) => ctx.storage.store(new Blob([text], { type }));
      const assetStorage = await file("png", "image/png");
      const assetId = await ctx.db.insert("artifactAssets", { artifactId: f.artifactId, schoolId: f.schoolId, uploadedByAccountId: f.accountId, storageId: assetStorage, path: "images/a.png", name: "a.png", mediaType: "image/png", bytes: 3, sha256: sha("png"), status: "active", createdAt: now, updatedAt: now });
      const durableStorage = await file("{}", "application/json");
      const durableId = await ctx.db.insert("collaborationDurablePayloads", { artifactId: f.artifactId, accountId: f.accountId, kind: "projection", digest: sha("{}"), storageId: durableStorage, byteLength: 2, mediaType: "application/json", manifestVersion: 1, status: "active", createdAt: now });
      const runId = await ctx.db.insert("spectraAiRuns", { ownerAccountId: f.accountId, schoolId: f.schoolId, sourceSurface: "workspace", status: "completed", phase: "partial", userPrompt: "x", executionId: "e", attemptCount: 1, createdAt: now, updatedAt: now } as never);
      const attachmentStorage = await file("notes", "text/plain");
      const attachmentId = await ctx.db.insert("spectraRunAttachments", { runId, executionId: "e", ownerAccountId: f.accountId, storageId: attachmentStorage, status: "active", name: "n.txt", mimeType: "text/plain", size: 5, sha256: sha("notes"), handling: "text", createdAt: now });
      const backupStorage = await file("bundle", "application/json");
      const backupId = await ctx.db.insert("deviceBackups", { accountId: f.accountId, storeId: "desk-1", storageId: backupStorage, bytes: 6, works: 1, full: true, createdAt: now });
      return {
        artifactAssets: [assetId, assetStorage, `a/${assetId}/`],
        collaborationDurablePayloads: [durableId, durableStorage, `c/${f.artifactId}/`],
        spectraRunAttachments: [attachmentId, attachmentStorage, `r/${attachmentId}/`],
        deviceBackups: [backupId, backupStorage, `d/${f.accountId}/`],
      } as const;
    });
    for (const [table, [id, storageId, prefix]] of Object.entries(rows) as Array<[keyof typeof rows, readonly [string, Id<"_storage">, string]]>) {
      const moved = await f.t.action(internal.blobMoverTables.move, { table, cursor: null });
      expect(moved).toMatchObject({ moved: 1, skipped: [], cursor: null, done: true });
      const row = (await f.t.run((ctx) => ctx.db.get(id as never))) as { blobKey?: string; storageId?: string };
      expect(row.blobKey?.startsWith(prefix)).toBe(true);
      expect(row.storageId).toBe(storageId);
      // Nothing left to move: a second run copies nothing.
      expect(await f.t.action(internal.blobMoverTables.move, { table, cursor: null })).toMatchObject({ moved: 0 });
      expect(await f.t.action(internal.blobMover.checkMoved, { table, cursor: null })).toEqual({ checked: 1, problems: [], cursor: null });
      expect(await f.t.mutation(internal.blobMover.dropConvexCopies, { table, cursor: null })).toEqual({ dropped: 1, cursor: null });
      expect(await f.t.run((ctx) => ctx.db.system.get(storageId))).toBeNull();
      const after = (await f.t.run((ctx) => ctx.db.get(id as never))) as { blobKey?: string; storageId?: string };
      expect(after.storageId).toBeUndefined();
      expect(store.kept.has(after.blobKey!)).toBe(true);
    }
  });

  it("lets the Convex file go at once when copies aren't kept, and stops at the budget", async () => {
    const f = await fixture();
    const ids = await f.t.run(async (ctx) => {
      const now = Date.now();
      const made = [];
      for (let index = 0; index < 22; index++) {
        const storageId = await ctx.storage.store(new Blob([`b${index}`], { type: "application/json" }));
        made.push({ id: await ctx.db.insert("deviceBackups", { accountId: f.accountId, storeId: "desk-1", storageId, bytes: 3, works: 1, full: false, createdAt: now + index }), storageId });
      }
      return made;
    });
    const first = await f.t.action(internal.blobMoverTables.move, { table: "deviceBackups", cursor: null });
    expect(first).toMatchObject({ moved: 20, done: false });
    // Out of budget part way through the page: call again with the same cursor.
    expect(first.cursor).toBeNull();
    const second = await f.t.action(internal.blobMoverTables.move, { table: "deviceBackups", cursor: first.cursor });
    expect(second).toMatchObject({ moved: 2, done: true });
    for (const { id, storageId } of ids) {
      expect(await f.t.run((ctx) => ctx.db.system.get(storageId))).toBeNull();
      expect((await f.t.run((ctx) => ctx.db.get(id)))?.blobKey).toBeTruthy();
    }
  });
});
