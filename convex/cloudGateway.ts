import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action } from "./functions";
import type { ActionCtx } from "./_generated/server";
import { blobStoreConfig } from "./blobStore";
import { BLOB_UPLOAD_TTL_MS, blobAddress, readBlobReceipt } from "../shared/blob-signing";

/*
 * The app's signed door into connector state (docs/connectors/README.md). A
 * sync runs in the app with no student session (Convex asked it to), so it
 * reads a link's context and commits its result here, signed with a key
 * derived from SPECTRA_COLLAB_BRIDGE_KEY. Nothing public can write a base, a
 * version or a token. Convex's own runtime and Web Crypto: an action that
 * only checks a signature and runs one mutation should not pay for Node.
 */

const operation = v.union(
  v.literal("context"),
  v.literal("connection"),
  v.literal("commit"),
  v.literal("seed"),
  v.literal("token"),
  v.literal("changes"),
  v.literal("channel"),
  v.literal("refreshLease"),
);

/** A base is a list of regions; a work past this is too large to sync anyway. */
const MAX_PAYLOAD_CHARS = 12_000_000;
const SKEW_MS = 30_000;

/**
 * Keeps a link's new snapshot: in R2 when the blob Worker is configured, in
 * Convex storage otherwise (docs/workspace/02-sync.md, "Snapshots"). An R2
 * snapshot counts only on the Worker's receipt for the exact key asked for.
 */
async function keepBase(ctx: ActionCtx, bindingId: Id<"cloudBindings">, base: string) {
  const config = blobStoreConfig();
  if (config) {
    const key = `s/${bindingId}/${crypto.randomUUID()}`;
    const address = await blobAddress(config.origin, config.secret, "PUT", key, Date.now() + BLOB_UPLOAD_TTL_MS);
    const response = await fetch(address, { method: "PUT", headers: { "Content-Type": "application/json" }, body: base }).catch(() => null);
    const sent = response?.ok ? ((await response.json().catch(() => null)) as { receipt?: string } | null) : null;
    const receipt = sent?.receipt ? await readBlobReceipt(config.secret, sent.receipt) : null;
    if (receipt?.key === key) return { blobKey: key };
    // R2 didn't take it: Convex storage keeps it, and the mover takes it across later.
  }
  return { storageId: await ctx.storage.store(new Blob([base], { type: "application/json" })) };
}

async function dropBase(ctx: ActionCtx, kept: { storageId?: Id<"_storage">; blobKey?: string }) {
  if (kept.storageId) await ctx.storage.delete(kept.storageId);
  if (kept.blobKey) await ctx.runAction(internal.blobStore.deleteBlob, { key: kept.blobKey, attempt: 0 });
}
const encoder = new TextEncoder();

function base64url(bytes: ArrayBuffer) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(key: string, message: string) {
  const cryptoKey = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message)));
}

function sameBytes(left: Uint8Array, right: Uint8Array) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index]! ^ right[index]!;
  return difference === 0;
}

function fromBase64url(value: string) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function verify(operationName: string, payloadJson: string, timestamp: number, nonce: string, signature: string) {
  const base = process.env.SPECTRA_COLLAB_BRIDGE_KEY?.trim();
  if (!base || base.length < 32) throw new Error("CONNECTOR_UNCONFIGURED");
  if (Math.abs(Date.now() - timestamp) > SKEW_MS) throw new Error("CONNECTOR_GATEWAY_EXPIRED");
  if (nonce.length < 20 || nonce.length > 100) throw new Error("CONNECTOR_GATEWAY_FORBIDDEN");
  if (payloadJson.length > MAX_PAYLOAD_CHARS) throw new Error("WORK_TOO_LARGE");
  const key = base64url((await hmac(base, "spectra-connector-gateway:v1")).buffer as ArrayBuffer);
  const digest = base64url(await crypto.subtle.digest("SHA-256", encoder.encode(payloadJson)));
  const expected = await hmac(key, [operationName, timestamp, nonce, digest].join("|"));
  let received: Uint8Array;
  try {
    received = fromBase64url(signature);
  } catch {
    throw new Error("CONNECTOR_GATEWAY_FORBIDDEN");
  }
  if (!sameBytes(received, expected)) throw new Error("CONNECTOR_GATEWAY_FORBIDDEN");
}

function record(value: unknown, name: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`CONNECTOR_GATEWAY_${name}_INVALID`);
  return value as Record<string, unknown>;
}

function optionalString(value: unknown, max = 2_000) {
  return typeof value === "string" && value.length <= max ? value : undefined;
}

function bytesOf(encoded: unknown) {
  if (typeof encoded !== "string" || encoded.length > 8_000_000) throw new Error("CONNECTOR_CHANGE_INVALID");
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

export const exchange = action({
  args: { operation, payloadJson: v.string(), timestamp: v.number(), nonce: v.string(), signature: v.string() },
  handler: async (ctx, args): Promise<unknown> => {
    await verify(args.operation, args.payloadJson, args.timestamp, args.nonce, args.signature);
    const payload = record(JSON.parse(args.payloadJson), "PAYLOAD");

    if (args.operation === "context")
      return ctx.runQuery(internal.cloudSync.context, { bindingId: payload.bindingId as Id<"cloudBindings"> });

    if (args.operation === "connection")
      return ctx.runQuery(internal.cloudSync.connection, { connectionId: payload.connectionId as Id<"cloudConnections"> });

    if (args.operation === "token")
      return ctx.runMutation(internal.cloudSync.storeToken, {
        connectionId: payload.connectionId as Id<"cloudConnections">,
        ...(payload.token ? { token: payload.token as { ciphertext: string; nonce: string; authTag: string; keyVersion: number } } : {}),
        ...(typeof payload.revoked === "string" ? { revoked: payload.revoked } : {}),
      });

    if (args.operation === "refreshLease")
      return ctx.runMutation(internal.cloudSync.leaseRefresh, {
        connectionId: payload.connectionId as Id<"cloudConnections">,
        ciphertext: String(payload.ciphertext ?? ""),
      });

    if (args.operation === "changes")
      return ctx.runMutation(internal.cloudSync.flagChanges, {
        connectionId: payload.connectionId as Id<"cloudConnections">,
        pageToken: String(payload.pageToken ?? ""),
        changes: (Array.isArray(payload.changes) ? payload.changes : []).slice(0, 500).map((entry) => {
          const item = record(entry, "CHANGE");
          return {
            fileId: String(item.fileId ?? ""),
            ...(typeof item.version === "string" ? { version: item.version } : {}),
            ...(item.removed === true ? { removed: true } : {}),
            ...(item.trashed === true ? { trashed: true } : {}),
          };
        }),
      });

    if (args.operation === "channel")
      return ctx.runMutation(internal.cloudSync.storeChannel, {
        connectionId: payload.connectionId as Id<"cloudConnections">,
        channelId: String(payload.channelId ?? ""),
        resourceId: String(payload.resourceId ?? ""),
        expiresAt: Number(payload.expiresAt ?? 0),
        ...(typeof payload.pageToken === "string" ? { pageToken: payload.pageToken } : {}),
      });

    // commit / seed: the base goes to file storage first, then one mutation
    // takes it with the rest; if that mutation refuses or fails, the blob goes.
    const base = optionalString(payload.base, MAX_PAYLOAD_CHARS);
    const changeValue = payload.change === undefined || payload.change === null ? undefined : record(payload.change, "CHANGE");
    const change = changeValue?.kind === "room"
      ? {
          kind: "room" as const,
          roomId: changeValue.roomId as Id<"collaborationRooms">,
          nextSequence: Number(changeValue.nextSequence),
          policyVersion: Number(changeValue.policyVersion),
          beforeJson: String(changeValue.beforeJson ?? ""),
          afterJson: String(changeValue.afterJson ?? ""),
          baseStateVectorHash: String(changeValue.baseStateVectorHash ?? ""),
          stateVectorHash: String(changeValue.stateVectorHash ?? ""),
          update: bytesOf(changeValue.update ?? ""),
          regionIds: Array.isArray(changeValue.regionIds) ? changeValue.regionIds.map(String).slice(0, 128) : [],
          ...(typeof changeValue.payloadRef === "string" ? {
            payloadRef: changeValue.payloadRef,
            payloadDigest: optionalString(changeValue.payloadDigest, 120),
            byteLength: typeof changeValue.byteLength === "number" ? changeValue.byteLength : undefined,
          } : {}),
        }
      : changeValue?.kind === "direct"
        ? {
            kind: "direct" as const,
            expectedUpdatedAt: Number(changeValue.expectedUpdatedAt),
            title: String(changeValue.title ?? ""),
            ...(typeof changeValue.summary === "string" ? { summary: changeValue.summary } : {}),
            content: changeValue.content,
            tags: Array.isArray(changeValue.tags) ? changeValue.tags.map(String) : [],
          }
        : changeValue?.kind === "device"
          ? {
              kind: "device" as const,
              title: String(changeValue.title ?? ""),
              ...(typeof changeValue.summary === "string" ? { summary: changeValue.summary } : {}),
              tags: Array.isArray(changeValue.tags) ? changeValue.tags.map(String).slice(0, 80) : [],
            }
          : undefined;
    const kept = base ? await keepBase(ctx, payload.bindingId as Id<"cloudBindings">, base) : undefined;
    const baseStorageId = kept?.storageId;
    const baseBlobKey = kept?.blobKey;
    try {
      const result = await ctx.runMutation(internal.cloudSync.commit, {
        bindingId: payload.bindingId as Id<"cloudBindings">,
        generation: Number(payload.generation ?? 0),
        seed: args.operation === "seed",
        ...(change ? { change } : {}),
        ...(baseStorageId || baseBlobKey ? { baseStorageId, baseBlobKey, baseHash: optionalString(payload.baseHash, 120) } : {}),
        ...(typeof payload.remoteVersion === "string" ? { remoteVersion: payload.remoteVersion } : {}),
        ...(typeof payload.pushedVersion === "string" ? { pushedVersion: payload.pushedVersion } : {}),
        ...(typeof payload.externalTitle === "string" ? { externalTitle: payload.externalTitle } : {}),
        ...(typeof payload.externalUrl === "string" ? { externalUrl: payload.externalUrl } : {}),
        ...(typeof payload.note === "string" ? { note: payload.note } : {}),
      });
      if (result.status !== "committed" && kept) await dropBase(ctx, kept);
      return result;
    } catch (error) {
      if (kept) await dropBase(ctx, kept).catch(() => undefined);
      throw error;
    }
  },
});
