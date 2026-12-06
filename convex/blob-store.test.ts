/// <reference types="vite/client" />
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { handle, type Env } from "../workers/blobs/src/index";
import { MOVER_FILES_PER_RUN } from "./blobMover";
import { pumpTimers } from "../src/test/convex-timers";

/*
 * File bytes go to R2 (docs/workspace/06-data.md, "Bytes go to R2"). These run
 * Convex against the real blob Worker over an in-memory bucket: an upload is
 * trusted only through the Worker's receipt, reads get signed addresses, and
 * the mover takes old Convex bytes across and lets the Convex copy go.
 */

const modules = import.meta.glob("./**/*.ts");
const ORIGIN = "https://blobs.test";
const SECRET = "blob-test-key";
const identity = { subject: "blob-store", email: "blobs@example.test", emailVerified: true as const };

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
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (!request.url.startsWith(ORIGIN)) throw new Error(`unexpected fetch ${request.url}`);
    return handle(request, store.env);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function fixture() {
  const t = convexTest(schema, modules);
  for (const name of ["orgNodeCountByType", "orgNodeCountByWorkspace", "orgNodeCountByParent"]) aggregateTest.register(t, name);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Blobs", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Blobs", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { schoolId, accountId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const workId = await ctx.db.insert("spectraArtifacts", { schoolId, ownerAccountId: accountId, blueprintKey: "document", title: "Essay", content: {}, textIndex: "", tags: [], status: "active", createdAt: now, updatedAt: now });
    return { accountId, schoolId, workId };
  });
  return { t, ...ids, user: t.withIdentity(identity) };
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

async function send(address: string, text: string) {
  const response = await fetch(address, { method: "POST", body: text, headers: { "Content-Type": "text/plain" } });
  return ((await response.json()) as { receipt: string }).receipt;
}

describe("payload bytes in R2", () => {
  it("takes an upload on the Worker's receipt and reads it back through a signed address", async () => {
    const { user, workId } = await fixture();
    const address = await user.mutation(api.payloads.issueUpload, { workId });
    expect(address.startsWith(`${ORIGIN}/b/p/`)).toBe(true);
    const receipt = await send(address, "hello");
    const { payloadRef } = await user.mutation(api.payloads.put, { workId, hash: sha("hello"), receipt, bytes: 5, mediaType: "text/plain" });
    expect(payloadRef).toBeTruthy();
    // A retry with the same receipt is the same row.
    expect(await user.mutation(api.payloads.put, { workId, hash: sha("hello"), receipt, bytes: 5, mediaType: "text/plain" })).toEqual({ payloadRef, deduplicated: true });
    const read = await user.query(api.payloads.get, { hash: sha("hello") });
    expect(read?.url?.startsWith(`${ORIGIN}/b/p/`)).toBe(true);
    expect(await (await fetch(read!.url!)).text()).toBe("hello");
  });

  it("refuses a receipt that does not match what the caller claims", async () => {
    const { user, workId } = await fixture();
    const receipt = await send(await user.mutation(api.payloads.issueUpload, { workId }), "hello");
    await expect(user.mutation(api.payloads.put, { workId, hash: sha("other"), receipt, bytes: 5, mediaType: "text/plain" })).rejects.toThrow("PAYLOAD_HASH_MISMATCH");
    await expect(user.mutation(api.payloads.put, { workId, hash: sha("hello"), receipt: `${receipt}x`, bytes: 5, mediaType: "text/plain" })).rejects.toThrow("PAYLOAD_RECEIPT_INVALID");
  });

  it("moves Convex bytes to R2 and lets the Convex copy go", async () => {
    const { t, accountId } = await fixture();
    const { payloadId, storageId } = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["old bytes"], { type: "text/plain" }));
      const now = Date.now();
      const payloadId = await ctx.db.insert("payloadObjects", { accountId, hash: sha("old bytes"), storageId, bytes: 9, mediaType: "text/plain", refCount: 0, state: "active", createdAt: now, verifiedAt: now });
      return { payloadId, storageId };
    });
    expect(await t.action(internal.blobMover.move, {})).toEqual({ moved: 1, bytes: 9 });
    const row = await t.run((ctx) => ctx.db.get(payloadId));
    expect(row?.storageId).toBeUndefined();
    expect(row?.blobKey?.startsWith(`p/${accountId}/`)).toBe(true);
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull();
    expect(new TextDecoder().decode(store.kept.get(row!.blobKey!))).toBe("old bytes");
    // Nothing is left to move.
    expect(await t.action(internal.blobMover.move, {})).toEqual({ moved: 0, bytes: 0 });
  });

  it("keeps the Convex copy while the move is checked, checks R2, then drops the copies", async () => {
    vi.stubEnv("BLOB_KEEP_CONVEX_COPIES", "1");
    const { t, accountId, workId } = await fixture();
    const ids = await t.run(async (ctx) => {
      const now = Date.now();
      const storageId = await ctx.storage.store(new Blob(["old bytes"], { type: "text/plain" }));
      const payloadId = await ctx.db.insert("payloadObjects", { accountId, hash: sha("old bytes"), storageId, bytes: 9, mediaType: "text/plain", refCount: 0, state: "active", createdAt: now, verifiedAt: now });
      const baseId = await ctx.storage.store(new Blob(['[{"id":"a"}]'], { type: "application/json" }));
      const connectionId = await ctx.db.insert("cloudConnections", { accountId, provider: "notion", externalId: "w", label: "Notion",
        token: { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 }, state: "active", lastUsedAt: now, createdAt: now, updatedAt: now });
      const bindingId = await ctx.db.insert("cloudBindings", {
        workId, accountId, connectionId, provider: "notion", kind: "notion_page", externalId: "page", baseStorageId: baseId,
        pull: false, push: false, state: "settled", generation: 1, changedAt: 0, dueAt: now, attempts: 0, createdAt: now, updatedAt: now,
      });
      return { payloadId, storageId, bindingId, baseId };
    });
    expect((await t.action(internal.blobMover.move, {})).moved).toBe(2);
    const row = await t.run((ctx) => ctx.db.get(ids.payloadId));
    expect(row?.blobKey).toBeTruthy();
    expect(row?.storageId).toBeUndefined();
    expect(row?.convexCopyId).toBe(ids.storageId);
    expect(await t.run((ctx) => ctx.db.system.get(ids.storageId))).not.toBeNull();
    expect((await t.run((ctx) => ctx.db.get(ids.bindingId)))?.baseConvexCopyId).toBe(ids.baseId);
    expect(await t.run((ctx) => ctx.db.system.get(ids.baseId))).not.toBeNull();
    // Reads go to R2, not to the kept copy.
    expect((await t.query(internal.blobMover.due, { limit: 20 }))).toHaveLength(0);

    for (const table of ["payloadObjects", "cloudBindings"] as const)
      expect(await t.action(internal.blobMover.checkMoved, { table, cursor: null })).toEqual({ checked: 1, problems: [], cursor: null });
    store.kept.delete(row!.blobKey!);
    expect((await t.action(internal.blobMover.checkMoved, { table: "payloadObjects", cursor: null })).problems).toEqual([{ id: ids.payloadId, problem: "R2 answered 404" }]);

    for (const table of ["payloadObjects", "cloudBindings"] as const)
      expect(await t.mutation(internal.blobMover.dropConvexCopies, { table, cursor: null })).toEqual({ dropped: 1, cursor: null });
    expect(await t.run((ctx) => ctx.db.system.get(ids.storageId))).toBeNull();
    expect(await t.run((ctx) => ctx.db.system.get(ids.baseId))).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(ids.payloadId)))?.convexCopyId).toBeUndefined();
  });

  it("moves a cloud link's snapshot to R2, and lets it go with the link", async () => {
    const { t, accountId, workId } = await fixture();
    const { bindingId, storageId } = await t.run(async (ctx) => {
      const now = Date.now();
      const storageId = await ctx.storage.store(new Blob(['[{"id":"a","text":"Hi"}]'], { type: "application/json" }));
      const connectionId = await ctx.db.insert("cloudConnections", { accountId, provider: "notion", externalId: "w", label: "Notion",
        token: { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 }, state: "active", lastUsedAt: now, createdAt: now, updatedAt: now });
      const bindingId = await ctx.db.insert("cloudBindings", {
        workId, accountId, connectionId, provider: "notion", kind: "notion_page", externalId: "page", baseStorageId: storageId,
        pull: false, push: false, state: "settled", generation: 1, changedAt: 0, dueAt: now, attempts: 0, createdAt: now, updatedAt: now,
      });
      return { bindingId, storageId };
    });
    expect((await t.action(internal.blobMover.move, {})).moved).toBe(1);
    const row = await t.run((ctx) => ctx.db.get(bindingId));
    expect(row?.baseStorageId).toBeUndefined();
    expect(row?.baseBlobKey?.startsWith(`s/${bindingId}/`)).toBe(true);
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull();
    expect(new TextDecoder().decode(store.kept.get(row!.baseBlobKey!))).toContain("Hi");
    vi.useFakeTimers();
    await t.run(async (ctx) => {
      const { removeBinding } = await import("./cloudSyncShared");
      await removeBinding(ctx, (await ctx.db.get(bindingId))!);
    });
    await t.finishAllScheduledFunctions(pumpTimers());
    vi.useRealTimers();
    expect(store.kept.has(row!.baseBlobKey!)).toBe(false);
  });

  it("reads a bounded page of rows to move", async () => {
    const { t, accountId } = await fixture();
    await t.run(async (ctx) => {
      const now = Date.now();
      for (let index = 0; index < MOVER_FILES_PER_RUN + 10; index++) {
        const storageId = await ctx.storage.store(new Blob([`b${index}`]));
        await ctx.db.insert("payloadObjects", { accountId, hash: sha(`b${index}`), storageId, bytes: 2, mediaType: "text/plain", refCount: 0, state: "active", createdAt: now, verifiedAt: now });
      }
    });
    expect(await t.query(internal.blobMover.due, { limit: 1_000 })).toHaveLength(MOVER_FILES_PER_RUN);
  });

  it("deletes released R2 bytes", async () => {
    const { t } = await fixture();
    store.kept.set("p/a1/0f8e7d6c-5b4a-4321", new Uint8Array([1]));
    await t.action(internal.blobStore.deleteBlob, { key: "p/a1/0f8e7d6c-5b4a-4321", attempt: 0 });
    expect(store.kept.size).toBe(0);
  });
});
