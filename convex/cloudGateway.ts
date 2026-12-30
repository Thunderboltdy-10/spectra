import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action } from "./functions";
import type { ActionCtx } from "./_generated/server";
import { blobStoreConfig } from "./blobStore";
import { BACKEND_REASONS, type ModelBackendAnswer } from "../shared/model-backend";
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
  v.literal("calendar"),
  v.literal("mail"),
  v.literal("payload"),
  v.literal("signIn"),
  v.literal("place"),
  v.literal("github"),
  v.literal("model"),
);

/** A base is a list of regions; a work past this is too large to sync anyway. */
const MAX_PAYLOAD_CHARS = 12_000_000;
const SKEW_MS = 30_000;

/**
 * Keeps a link's new snapshot: in R2 when the blob Worker is configured (and
 * nowhere else: a refused upload fails the sync, which tries again), in
 * Convex storage only where there is no Worker (docs/workspace/02-sync.md, "Snapshots"). An R2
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
    // R2 didn't take it: the sync fails and tries again later, so no new
    // snapshot lands in Convex storage while R2 is set up.
    throw new Error(`CONNECTOR_BASE_NOT_KEPT: the blob store answered ${response?.status ?? "nothing"}`);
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

/** A provider sign-in (convex/connectorSignIns.ts): recorded at the start, finished once by the callback. */
async function signInExchange(ctx: ActionCtx, payload: Record<string, unknown>) {
  const accountId = payload.accountId as Id<"accounts">;
  const provider = String(payload.provider ?? "").slice(0, 20);
  const codeHash = String(payload.codeHash ?? "").slice(0, 100);
  if (!accountId || !provider || !codeHash) throw new Error("CONNECTOR_GATEWAY_SIGN_IN_INVALID");
  if (payload.action === "start")
    return ctx.runMutation(internal.connectorSignIns.start, {
      accountId, provider, codeHash, ...(typeof payload.watch === "string" ? { watch: payload.watch } : {}),
    });
  if (payload.action === "fail")
    return ctx.runMutation(internal.connectorSignIns.fail, { accountId, provider, codeHash, outcome: String(payload.outcome ?? "failed").slice(0, 20) });
  if (payload.action === "finish") {
    const connection = record(payload.connection, "CONNECTION");
    return ctx.runMutation(internal.connectorSignIns.finish, {
      accountId, provider, codeHash, sameBrowser: payload.sameBrowser === true,
      connection: connection as never,
    });
  }
  throw new Error("CONNECTOR_GATEWAY_SIGN_IN_INVALID");
}

/** The app server asks before it answers with the first model, and says when that didn't answer. */
async function modelBackendExchange(ctx: ActionCtx, payload: Record<string, unknown>): Promise<ModelBackendAnswer | null> {
  const key = String(payload.key ?? "").slice(0, 40);
  if (payload.action === "ask") {
    const now = await ctx.runQuery(internal.modelBackends.look, { key });
    return now.due ? ctx.runMutation(internal.modelBackends.tryAgain, { key }) : { open: now.open };
  }
  if (payload.action === "answered") return ctx.runMutation(internal.modelBackends.answered, { key });
  const reason = BACKEND_REASONS.find((each) => each === payload.reason);
  if (payload.action === "failed" && reason)
    return ctx.runMutation(internal.modelBackends.failed, {
      key,
      reason,
      ...(finite(payload.status) ? { status: finite(payload.status) } : {}),
      ...(finite(payload.retryAfterMs) ? { retryAfterMs: finite(payload.retryAfterMs) } : {}),
    });
  throw new Error("MODEL_ACTION_UNKNOWN");
}

/** Calendars and task lists (convex/calendarLayers.ts): the layers of a connection, what it found, and what changed. */
async function calendarExchange(ctx: ActionCtx, payload: Record<string, unknown>) {
  // A person's subscribe link, served on Spectra's own address (/api/spectra/public/calendar).
  if (payload.action === "feed") return ctx.runQuery(internal.calendarLayers.feedItems, { token: String(payload.token ?? "").slice(0, 80) });
  const connectionId = payload.connectionId as Id<"cloudConnections">;
  const kind = payload.kind === "tasks" ? "tasks" as const : "calendar" as const;
  if (payload.action === "event")
    return ctx.runQuery(internal.calendarWatch.eventOf, { layerId: String(payload.layerId ?? "").slice(0, 100), ...(typeof payload.providerId === "string" ? { providerId: payload.providerId.slice(0, 300) } : {}) });
  if (payload.action === "wrote") return ctx.runMutation(internal.calendarWatch.wrote, { layerId: payload.layerId as Id<"calendarLayers"> });
  if (payload.action === "watching") return ctx.runQuery(internal.calendarWatch.watching, { connectionId });
  if (payload.action === "watched")
    return ctx.runMutation(internal.calendarWatch.watched, {
      connectionId, resource: String(payload.resource ?? "").slice(0, 300), channelId: String(payload.channelId ?? "").slice(0, 200), expiresAt: Number(payload.expiresAt ?? 0),
      ...(typeof payload.resourceId === "string" ? { resourceId: payload.resourceId.slice(0, 200) } : {}),
    });
  if (payload.action === "unwatched") return ctx.runMutation(internal.calendarWatch.unwatched, { connectionId, channelId: String(payload.channelId ?? "").slice(0, 200) });
  if (payload.action === "layers") return ctx.runQuery(internal.calendarLayers.forConnection, { connectionId });
  if (payload.action === "found")
    return ctx.runMutation(internal.calendarLayers.foundLayers, {
      connectionId,
      kind,
      found: (Array.isArray(payload.found) ? payload.found : []).slice(0, 50).map((entry) => {
        const item = record(entry, "CALENDAR");
        return {
          providerId: String(item.providerId ?? "").slice(0, 300),
          name: String(item.name ?? "").slice(0, 200),
          writable: item.writable === true,
          ...(item.primary === true ? { primary: true } : {}),
          ...(item.owned === true ? { owned: true } : {}),
        };
      }),
    });
  const layerId = payload.layerId as Id<"calendarLayers">;
  const rows = (Array.isArray(payload.events) ? payload.events : []).slice(0, 2_000).map((entry) => eventRowOf(record(entry, "EVENT")));
  const rowKind = kind === "tasks" ? "task" as const : "event" as const;
  if (payload.action === "replace")
    return ctx.runMutation(internal.calendarLayers.replaceItems, {
      layerId, events: rows, kind: rowKind, tooBig: payload.tooBig === true,
      ...(typeof payload.cursor === "string" ? { cursor: payload.cursor } : {}),
    });
  if (payload.action === "apply")
    return ctx.runMutation(internal.calendarLayers.applyChanges, {
      layerId, upserts: rows, kind: rowKind, done: payload.done === true,
      removed: (Array.isArray(payload.removed) ? payload.removed : []).slice(0, 500).map((id) => String(id).slice(0, 300)),
      ...(typeof payload.cursor === "string" ? { cursor: payload.cursor } : {}),
    });
  if (payload.action === "failed")
    return ctx.runMutation(internal.calendarLayers.linkFailed, { layerId, code: String(payload.code ?? "FAILED").slice(0, 60) });
  throw new Error("CONNECTOR_GATEWAY_CALENDAR_INVALID");
}

const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

/** One event or task as the gateway accepts it: every field checked, long text cut. */
function eventRowOf(item: Record<string, unknown>) {
  const status: "confirmed" | "tentative" | "cancelled" | undefined =
    item.status === "tentative" || item.status === "cancelled" || item.status === "confirmed" ? item.status : undefined;
  const text = (value: unknown, max: number) => (typeof value === "string" && value ? value.slice(0, max) : undefined);
  const row = {
    providerId: String(item.providerId ?? "").slice(0, 300),
    icalUid: text(item.icalUid, 300),
    title: String(item.title ?? "").slice(0, 300),
    startAt: finite(item.startAt),
    endAt: finite(item.endAt),
    allDay: item.allDay === true,
    timezone: text(item.timezone, 80),
    location: text(item.location, 300),
    description: text(item.description, 1_500),
    status,
    declined: item.declined === true ? true : undefined,
    dueAt: finite(item.dueAt),
    doneAt: finite(item.doneAt),
    rule: text(item.rule, 500),
    exdates: Array.isArray(item.exdates) ? item.exdates.filter((at): at is number => typeof at === "number").slice(0, 200) : undefined,
    seriesId: text(item.seriesId, 300),
    masterId: text(item.masterId, 300),
    guests: item.guests === true ? true : undefined,
    originalStartAt: finite(item.originalStartAt),
    webUrl: text(item.webUrl, 1_000),
    version: text(item.version, 200),
  };
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as typeof row;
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
            ...(typeof item.parentId === "string" && item.parentId ? { parentId: item.parentId.slice(0, 200) } : {}),
            ...(typeof item.mark === "string" && item.mark ? { mark: item.mark.slice(0, 200) } : {}),
          };
        }),
      });

    // Where an older OneDrive folder is in its drive (convex/sourcePlaces.ts).
    if (args.operation === "place")
      return ctx.runMutation(internal.sourcePlaces.placed, {
        sourceMountId: payload.sourceMountId as Id<"sourceMounts">,
        ...(typeof payload.placeKey === "string" ? { placeKey: payload.placeKey.slice(0, 64) } : {}),
        ...(typeof payload.driveKey === "string" ? { driveKey: payload.driveKey.slice(0, 64) } : {}),
        ...(Array.isArray(payload.above) ? { above: payload.above.filter((key): key is string => typeof key === "string").slice(0, 48) } : {}),
      });

    // A person's GitHub (convex/github.ts): its sealed key, a sign-in on its way, their projects there.
    if (args.operation === "github") return ctx.runMutation(internal.github.serve, { ask: payload as never });

    // Whether the first model behind Spectra AI answers now (convex/modelBackends.ts).
    if (args.operation === "model") return modelBackendExchange(ctx, payload);

    if (args.operation === "calendar") return calendarExchange(ctx, payload);

    // Mail (convex/mail.ts): one email to send, and the inbox's push channel.
    if (args.operation === "mail") {
      if (payload.action === "envelope") return ctx.runQuery(internal.mail.forSending, { id: payload.envelopeId as Id<"emailEnvelopes"> });
      const connectionId = payload.connectionId as Id<"cloudConnections">;
      if (payload.action === "keepState") return ctx.runQuery(internal.mailStore.keepState, { connectionId });
      if (payload.action === "keep") {
        const batch = payload as { messages?: unknown; removed?: unknown; cursor?: unknown; more?: unknown; round?: unknown; older?: unknown };
        return ctx.runMutation(internal.mailStore.keepBatch, {
          connectionId,
          messages: Array.isArray(batch.messages) ? (batch.messages as never[]) : [],
          removed: Array.isArray(batch.removed) ? batch.removed.filter((id): id is string => typeof id === "string") : [],
          ...(typeof batch.cursor === "string" ? { cursor: batch.cursor } : {}),
          ...(batch.more === true ? { more: true } : {}),
          ...(typeof batch.round === "number" ? { round: batch.round } : {}),
          ...(batch.older === true ? { older: true } : {}),
        });
      }
      if (payload.action === "box") return ctx.runQuery(internal.mail.channelBox, { connectionId });
      if (payload.action === "channel")
        return ctx.runMutation(internal.mail.storeMailChannel, { connectionId, channelId: String(payload.channelId ?? "").slice(0, 200), expiresAt: Number(payload.expiresAt ?? 0) });
      throw new Error("MAIL_ACTION_UNKNOWN");
    }

    // The outside file a sync agreed on, kept as the linked work's payload, and the pictures it writes out.
    if (args.operation === "payload") {
      const bindingId = payload.bindingId as Id<"cloudBindings">;
      if (payload.action === "issue") return ctx.runMutation(internal.payloads.issueUploadForLink, { bindingId });
      if (payload.action === "put")
        return ctx.runMutation(internal.payloads.putForLink, {
          bindingId,
          workId: payload.workId as Id<"spectraArtifacts">,
          hash: String(payload.hash ?? ""),
          ...(typeof payload.receipt === "string" ? { receipt: payload.receipt } : {}),
          ...(typeof payload.storageId === "string" ? { storageId: payload.storageId as Id<"_storage"> } : {}),
          bytes: Number(payload.bytes ?? -1),
          mediaType: String(payload.mediaType ?? "application/octet-stream"),
        });
      if (payload.action === "asset")
        return ctx.runQuery(internal.artifactAssets.contentForLink, { bindingId, assetId: payload.assetId as Id<"artifactAssets"> });
      throw new Error("PAYLOAD_ACTION_UNKNOWN");
    }

    // A provider sign-in: recorded when it starts, finished (or not) by the callback in whichever browser it ends.
    if (args.operation === "signIn") return signInExchange(ctx, payload);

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
        ...(args.operation === "seed" && payload.pull === true ? { pull: true } : {}),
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
