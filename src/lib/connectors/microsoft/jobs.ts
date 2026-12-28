import { createHash } from "crypto";
import "server-only";

import { channelToken } from "../../../../shared/provider-events";
import type { ConnectorTokens } from "../crypto";
import { connectorGateway } from "../gateway";
import { readSpectraHead, type SyncContext } from "../spectra-head";
import { withLinkScope } from "../link-scope";
import { loadBaseJson, withFreshRetries } from "../sync-shared";
import { skipsFolderByName, treatFile } from "../folder-walk";
import { GRAPH, graphClient, graphRemoteError, kindOfName, oneDriveAbove, oneDriveKeys, type DriveItem, type GraphClient, type MicrosoftConnection, type OneDriveKind } from "./api";
import { BLUEPRINT_OF, FORMAT_OF, officeBaseHash, officeContent, openOffice, syncOneDriveOffice, type OfficeBase } from "./office";

/*
 * Microsoft's jobs: sync one OneDrive link, read the drive's change list
 * after a push (or on open), keep its push subscription alive, and forget
 * Spectra after a disconnect. Pushes go to the events Worker, never to
 * Convex directly (03, "One change pipeline").
 */

/** OneDrive's file subscriptions last up to about 30 days; Spectra renews well before. */
const SUBSCRIPTION_DAYS = 29;

export function syncMicrosoftLink(job: { bindingId: string; generation: number }) {
  return withLinkScope(job.bindingId, () => withFreshRetries(() => syncOnce(job)));
}

async function liveItem(client: GraphClient, itemId: string, deletedToo = false) {
  const item = await client.item(itemId).catch(graphRemoteError);
  if (item.deleted && !deletedToo) throw new Error("REMOTE_GONE: The OneDrive file was deleted.");
  return item;
}

async function syncOnce(job: { bindingId: string; generation: number }) {
  const context = await connectorGateway<SyncContext | null>("context", { bindingId: job.bindingId });
  if (!context) throw new Error("BINDING_NOT_FOUND");
  const kind = context.binding.kind as OneDriveKind;
  const format = FORMAT_OF[kind];
  if (!format || BLUEPRINT_OF[format] !== context.work.blueprintKey) throw new Error("WORK_TYPE_UNSUPPORTED");
  if (context.connection.state !== "active") throw new Error("CONNECTION_REVOKED");
  const client = graphClient(context.connection as MicrosoftConnection);
  const file = await liveItem(client, context.binding.externalId, context.binding.final === true);
  // An open's check: OneDrive's content tag says whether the file moved; only then is it read.
  if (context.binding.check && context.binding.remoteVersion && file.cTag === context.binding.remoteVersion) return { state: "unchanged" as const };
  const heading = readSpectraHead(context);
  const [base, head] = await Promise.all([loadBaseJson<OfficeBase>(context.binding.baseUrl), heading]).catch(async (error) => {
    await heading.then((value) => value.dispose(), () => undefined);
    throw error;
  });
  try {
    if (!base || base.kind !== "onedrive" || base.format !== format) throw new Error("BINDING_UNSEEDED: Link this file again.");
    return await syncOneDriveOffice(context, job, client, head, base, file);
  } finally {
    head.dispose();
  }
}

// ------------------------------------------------------------ import/seed

/** A OneDrive file read as Spectra content, plus the base both sides then agree on. */
export async function readOneDriveFile(client: GraphClient, file: DriveItem) {
  const kind = kindOfName(file.name);
  if (!kind) throw new Error("REMOTE_INVALID: Pick a Word, Excel or PowerPoint file.");
  const format = FORMAT_OF[kind];
  const bytes = await client.download(file.id).catch(graphRemoteError);
  const opened = await openOffice(format, bytes);
  const title = file.name.replace(/\.(docx|xlsx|pptx)$/i, "") || "Untitled";
  const base: OfficeBase = { version: 1, kind: "onedrive", format, title, projection: opened.projection as OfficeBase["projection"] };
  // The file's own bytes, hashed as a computer hashes them, so the same file is found again (convex/sourcesShared.ts).
  const sha256 = createHash("sha256").update(Buffer.from(bytes)).digest("hex");
  return {
    kind, blueprintKey: BLUEPRINT_OF[format], title, content: officeContent(format, base.projection), base, hash: officeBaseHash(base),
    sha256, size: bytes.byteLength, format, bytes,
  };
}

/** What a file's bytes are, for a PDF or picture: OneDrive's content tag, which a rename leaves alone. */
export const oneDriveMark = (file: Pick<DriveItem, "cTag" | "eTag">) => file.cTag ?? file.eTag;

/** The first agreed state of a link. `pull`: the work doesn't hold all the file does yet, so a first sync goes at once. */
export async function seedMicrosoftLink(input: { bindingId: string; file: DriveItem; base: OfficeBase; hash: string; pull?: boolean }) {
  await connectorGateway("seed", {
    bindingId: input.bindingId,
    generation: 0,
    base: JSON.stringify(input.base),
    baseHash: input.hash,
    ...(input.pull ? { pull: true } : { remoteVersion: input.file.cTag ?? input.file.eTag }),
    externalTitle: input.file.name,
    ...(input.file.webUrl ? { externalUrl: input.file.webUrl } : {}),
  });
}

// ---------------------------------------------------------------- changes

type ConnectionRow = MicrosoftConnection & {
  provider: string; state: string; channelId?: string; channelExpiresAt?: number; changesPageToken?: string;
};

async function connectionOf(connectionId: string) {
  const connection = await connectorGateway<ConnectionRow | null>("connection", { connectionId });
  if (!connection || connection.provider !== "microsoft") return null;
  return connection;
}

/** A saved cursor is the delta link Graph gave; only Graph's own address is ever followed. */
const safeLink = (link: string | undefined) => (link && link.startsWith(`${GRAPH}/`) ? link : null);

/**
 * Reads OneDrive's change list since the last scan and flags the links whose
 * file moved. Spectra's own uploads come back with the content tag it
 * stored, so Convex drops them when it compares versions.
 */
export async function scanMicrosoftChanges(connectionId: string) {
  const connection = await connectionOf(connectionId);
  if (!connection || connection.state !== "active") return { state: "skipped" };
  const client = graphClient(connection);
  const saved = safeLink(connection.changesPageToken);
  if (!saved) {
    const latest = await client.delta(null);
    await connectorGateway("changes", { connectionId, pageToken: latest["@odata.deltaLink"] ?? "", changes: [] });
    return { state: "started" };
  }
  const found: Array<{ fileId: string; version?: string; removed?: boolean; parentId?: string }> = [];
  let link: string | null = saved;
  let cursor = saved;
  let caughtUp = false;
  for (let page = 0; page < 20 && link; page += 1) {
    const result: Awaited<ReturnType<GraphClient["delta"]>> = await client.delta(link);
    for (const item of result.value ?? []) {
      // A folder says something moved inside it, listed by itself; only one Spectra might not have yet is worth telling.
      if (item.folder && (item.deleted || !item.name || skipsFolderByName(item.name))) continue;
      const comesIn = item.folder || (item.name && treatFile(item.name, (name) => Boolean(kindOfName(name)), item.file?.mimeType) !== "skip");
      found.push({
        fileId: item.id, ...(item.cTag && !item.folder ? { version: item.cTag } : {}), ...(item.deleted ? { removed: true } : {}),
        ...(comesIn && !item.deleted && item.parentReference?.id ? { parentId: item.parentReference.id } : {}),
      });
    }
    if (result["@odata.deltaLink"]) {
      cursor = result["@odata.deltaLink"];
      caughtUp = true;
      break;
    }
    link = safeLink(result["@odata.nextLink"]);
    if (link) cursor = link;
  }
  const latest = [...new Map(found.map((change) => [change.fileId, change])).values()];
  const batches = Math.max(1, Math.ceil(latest.length / 500));
  for (let batch = 0; batch < batches; batch += 1)
    await connectorGateway("changes", {
      connectionId,
      pageToken: batch === batches - 1 ? cursor : saved,
      changes: latest.slice(batch * 500, batch * 500 + 500),
    });
  if (!caughtUp) return { state: "more" };
  return { state: latest.length ? "flagged" : "unchanged" };
}

// ---------------------------------------------------------------- places

const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * Where a OneDrive folder brought in before place keys is in its drive, told
 * to Convex (convex/sourcePlaces.ts): a computer syncing the same folder then
 * joins it instead of bringing every file in again.
 */
export async function placeMicrosoftFolder(job: { sourceMountId: string; connectionId: string; itemId: string }) {
  const connection = await connectionOf(job.connectionId);
  if (!connection || connection.state !== "active") throw new Error("CONNECTION_REVOKED");
  const client = graphClient(connection);
  const folder = await client.item(job.itemId).catch(graphRemoteError);
  const drive = await client.drive().catch(() => undefined);
  const there = !folder.deleted && folder.folder;
  const keys = there ? oneDriveKeys(folder, drive, sha256Hex) : {};
  const above = there ? oneDriveAbove(folder, drive, sha256Hex).flatMap(({ placeKey, driveKey }) => [placeKey, driveKey].filter((key) => key !== undefined)) : [];
  await connectorGateway("place", { sourceMountId: job.sourceMountId, ...keys, above });
  return { state: keys.placeKey || keys.driveKey ? "placed" : "unknown" };
}

/** Where Graph sends its notifications: the events Worker, which only takes https from Graph. */
export function microsoftPushAddress() {
  const events = process.env.SPECTRA_EVENTS_URL?.trim().replace(/\/$/, "");
  return events && events.startsWith("https://") ? `${events}/microsoft` : null;
}

/** A subscription to the drive's changes, renewed in place when it can be, made afresh when it can't. */
export async function renewMicrosoftChannel(connectionId: string) {
  const connection = await connectionOf(connectionId);
  if (!connection || connection.state !== "active") return { state: "skipped" };
  const client = graphClient(connection);
  const address = microsoftPushAddress();
  const key = process.env.SPECTRA_EVENTS_KEY?.trim();
  if (!address || !key) {
    // A local stack checks on open and on Sync now instead.
    if (!safeLink(connection.changesPageToken)) await scanMicrosoftChanges(connectionId);
    return { state: "unreachable" };
  }
  const expiresAt = Date.now() + SUBSCRIPTION_DAYS * 86_400_000;
  let subscription: { id: string; expirationDateTime: string } | null = null;
  if (connection.channelId)
    subscription = await client.renewSubscription(connection.channelId, expiresAt).catch(() => null);
  if (!subscription)
    subscription = await client.subscribe({
      resource: "me/drive/root", notificationUrl: address, expiresAt,
      clientState: await channelToken(key, "microsoft", connectionId),
    });
  if (!safeLink(connection.changesPageToken)) await scanMicrosoftChanges(connectionId);
  await connectorGateway("channel", {
    connectionId, channelId: subscription.id, resourceId: "me/drive/root",
    expiresAt: Date.parse(subscription.expirationDateTime) || expiresAt,
  });
  // The inbox has its own subscription, kept with the drive's (05, "Reading without storing").
  const { renewOutlookInbox } = await import("../mail");
  await renewOutlookInbox(connection, address, await channelToken(key, "microsoft", connectionId)).catch((error) => {
    console.warn("[connectors] outlook inbox watch failed", error instanceof Error ? error.message : error);
  });
  return { state: "watching" };
}

/**
 * After a disconnect: the subscription removed. Microsoft has no endpoint
 * to revoke a grant for an app; the person removes Spectra from their
 * account's app list, which the Disconnect sheet links to.
 */
export async function revokeMicrosoft(tokens: ConnectorTokens, channelId?: string) {
  if (channelId)
    await fetch(`${GRAPH}/subscriptions/${encodeURIComponent(channelId)}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
}

export type { OneDriveKind };
