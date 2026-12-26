import "server-only";

import { channelToken } from "../../../../shared/provider-events";
import type { ConnectorTokens } from "../crypto";
import { regionsToDocument } from "../document-lens";
import { connectorGateway } from "../gateway";
import { baseHash, type RegionBase } from "../regions";
import { readSpectraHead, type SyncContext } from "../spectra-head";
import { documentContent, loadBaseJson, withFreshRetries } from "../sync-shared";
import { skipsFolderByName, treatFile } from "../folder-walk";
import { GOOGLE_MIME, googleClient, googleRemoteError, kindOfMime, liveFile, revokeGoogleToken, type DriveFile, type GoogleClient, type GoogleConnection, type GoogleKind } from "./api";
import { googleMediaUrl, readDocRegions, syncGoogleDoc } from "./docs";
import { docsPalette } from "./docs-lens";
import { readSheets, sheetsBaseHash, syncGoogleSheet } from "./sheets";
import { spectraWorkbook, type SheetsBase } from "./sheets-lens";
import { getPresentation, slidesBaseHash, slidesBaseOf, syncGoogleSlides } from "./slides";
import { spectraDeck, type SlidesBase } from "./slides-lens";

/*
 * Google's jobs (docs/connectors/README.md "Google"): sync one link, scan a
 * connection's Drive changes after a push ping, keep its push channel alive,
 * and revoke a token after a disconnect.
 */

const BLUEPRINT: Record<GoogleKind, string> = { google_doc: "document", google_sheet: "sheets", google_slides: "presentation" };
const CHANNEL_DAYS = 7;

type Base = RegionBase | SheetsBase | SlidesBase;

function baseFits(kind: GoogleKind, value: Record<string, unknown> | null) {
  if (!value || value.version !== 1) return false;
  if (kind === "google_doc") return Array.isArray(value.regions);
  if (kind === "google_sheet") return value.kind === "sheets" && Array.isArray(value.sheets);
  return value.kind === "slides" && Array.isArray(value.slides) && !!value.page;
}

export function syncGoogleLink(job: { bindingId: string; generation: number }) {
  return withFreshRetries(() => syncOnce(job));
}

async function syncOnce(job: { bindingId: string; generation: number }) {
  const context = await connectorGateway<SyncContext | null>("context", { bindingId: job.bindingId });
  if (!context) throw new Error("BINDING_NOT_FOUND");
  const kind = context.binding.kind as GoogleKind;
  if (BLUEPRINT[kind] !== context.work.blueprintKey) throw new Error("WORK_TYPE_UNSUPPORTED");
  if (context.connection.state !== "active") throw new Error("CONNECTION_REVOKED");
  const client = googleClient(context.connection as GoogleConnection);
  if (context.binding.untrash) await client.untrashFile(context.binding.externalId).catch(googleRemoteError);
  // An open's check (02): Drive's version says whether the file moved; only then is it read.
  if (context.binding.check && context.binding.remoteVersion) {
    const file = await liveFile(client, context.binding.externalId);
    if (file.version === context.binding.remoteVersion) return { state: "unchanged" as const };
  }
  // The head may hold a live connection to the computer: it is let go even when the base can't be read.
  const heading = readSpectraHead(context);
  const [raw, head] = await Promise.all([
    loadBaseJson<{ version: number } & Record<string, unknown>>(context.binding.baseUrl),
    heading,
  ]).catch(async (error) => {
    await heading.then((head) => head.dispose(), () => undefined);
    throw error;
  });
  try {
    if (!baseFits(kind, raw)) throw new Error("BINDING_UNSEEDED: Link this file again.");
    if (kind === "google_doc") return await syncGoogleDoc(context, job, client, head, raw as unknown as RegionBase);
    if (kind === "google_sheet") return await syncGoogleSheet(context, job, client, head, raw as unknown as SheetsBase);
    return await syncGoogleSlides(context, job, client, head, raw as unknown as SlidesBase);
  } finally {
    head.dispose();
  }
}

// ------------------------------------------------------------ import/seed

/** A Google file read as Spectra content plus the base both sides then agree on. */
export async function readGoogleFile(client: GoogleClient, connectionId: string, kind: GoogleKind, file: DriveFile) {
  const title = file.name || "Untitled";
  if (kind === "google_doc") {
    const read = await readDocRegions(client, file.id, googleMediaUrl(connectionId, file.id, "doc"), []);
    const doc = regionsToDocument(read.regions, docsPalette);
    const base: RegionBase = { version: 1, title, regions: read.regions };
    return { blueprintKey: "document", content: documentContent({}, doc), base: base as Base, hash: baseHash(base) };
  }
  if (kind === "google_sheet") {
    const read = await readSheets(client, file.id, null, []);
    const base: SheetsBase = { version: 1, kind: "sheets", title, sheets: read.sheets };
    return { blueprintKey: "sheets", content: spectraWorkbook({}, read.sheets) as Record<string, unknown>, base: base as Base, hash: sheetsBaseHash(base) };
  }
  const read = await getPresentation(client, file.id, connectionId);
  const base = slidesBaseOf(read, title);
  return { blueprintKey: "presentation", content: spectraDeck({}, read.slides, null, read.page) as Record<string, unknown>,
    base: base as Base, hash: slidesBaseHash(base) };
}

/** An empty base for a file Spectra just made: the first sync writes the work into it. */
export function emptyBase(kind: GoogleKind, title: string): { base: Base; hash: string } {
  if (kind === "google_doc") {
    const base: RegionBase = { version: 1, title, regions: [] };
    return { base, hash: baseHash(base) };
  }
  if (kind === "google_sheet") {
    const base: SheetsBase = { version: 1, kind: "sheets", title, sheets: [] };
    return { base, hash: sheetsBaseHash(base) };
  }
  const base: SlidesBase = { version: 1, kind: "slides", title, page: { width: 9_144_000, height: 5_143_500 }, slides: [] };
  return { base, hash: slidesBaseHash(base) };
}

/** What a file's bytes are, for a PDF or picture: Drive's checksum, which a rename or a share leaves alone. */
export const driveMark = (file: Pick<DriveFile, "md5Checksum" | "version">) => file.md5Checksum ?? file.version;

export async function seedGoogleLink(input: { bindingId: string; file: DriveFile; base: Base; hash: string; pull?: boolean }) {
  await connectorGateway("seed", {
    bindingId: input.bindingId,
    generation: 0,
    base: JSON.stringify(input.base),
    baseHash: input.hash,
    // A file made empty by Spectra: its first remote version is the one the first sync reads.
    ...(input.pull ? { pull: true } : { remoteVersion: input.file.version }),
    externalTitle: input.file.name,
    ...(input.file.webViewLink ? { externalUrl: input.file.webViewLink } : {}),
  });
}

// ---------------------------------------------------------------- changes

type ConnectionRow = GoogleConnection & {
  provider: string; state: string; channelId?: string; channelResourceId?: string; channelExpiresAt?: number; changesPageToken?: string;
};

async function connectionOf(connectionId: string) {
  const connection = await connectorGateway<ConnectionRow | null>("connection", { connectionId });
  if (!connection || connection.provider !== "google") return null;
  return connection;
}

/** Reads the Drive changes since the last scan and flags the links whose file moved. */
export async function scanGoogleChanges(connectionId: string) {
  const connection = await connectionOf(connectionId);
  if (!connection || connection.state !== "active") return { state: "skipped" };
  const client = googleClient(connection);
  let token = connection.changesPageToken;
  if (!token) {
    await connectorGateway("changes", { connectionId, pageToken: await client.startPageToken(), changes: [] });
    return { state: "started" };
  }
  const found: Array<{ fileId: string; version?: string; removed?: boolean; trashed?: boolean; parentId?: string; mark?: string }> = [];
  let caughtUp = false;
  for (let page = 0; page < 20 && token; page += 1) {
    const result = await client.changes(token);
    for (const change of result.changes ?? []) {
      if (!change.fileId) continue;
      const file = change.file;
      const comesIn = file?.name && (file.mimeType === GOOGLE_MIME.folder
        ? !skipsFolderByName(file.name)
        : treatFile(file.name, () => Boolean(kindOfMime(file.mimeType ?? "")), file.mimeType) !== "skip");
      found.push({
        fileId: change.fileId,
        ...(change.file?.version ? { version: change.file.version } : {}),
        // Gone for good (or no longer shared) is not the same as in Drive's trash:
        // a trashed file goes to Spectra's Trash too, and comes back if it is restored.
        ...(change.removed ? { removed: true } : change.file?.trashed ? { trashed: true } : {}),
        ...(comesIn && !change.removed && !file.trashed && file.parents?.[0] ? { parentId: file.parents[0] } : {}),
        ...(file?.md5Checksum ? { mark: file.md5Checksum } : {}),
      });
    }
    if (result.newStartPageToken) {
      token = result.newStartPageToken;
      caughtUp = true;
      break;
    }
    token = result.nextPageToken;
  }
  // The latest change of a file is the one that counts.
  const latest = [...new Map(found.map((change) => [change.fileId, change])).values()];
  // Only the last batch moves the cursor: a failure before it leaves every change to be read again.
  const batches = Math.max(1, Math.ceil(latest.length / 500));
  for (let batch = 0; batch < batches; batch += 1)
    await connectorGateway("changes", {
      connectionId,
      pageToken: batch === batches - 1 ? token ?? connection.changesPageToken : connection.changesPageToken,
      changes: latest.slice(batch * 500, batch * 500 + 500),
    });
  // More pages than one round reads: Convex asks for the next round.
  if (!caughtUp && token) return { state: "more" };
  return { state: latest.length ? "flagged" : "unchanged" };
}

/**
 * Where Drive sends its pings, and the token it carries back: the events
 * Worker with a token signed from the connection (03, "One change
 * pipeline"); before the Worker is set up, Convex's own route with the
 * connection's id, as it always was.
 */
async function pushTarget(connectionId: string) {
  const events = process.env.SPECTRA_EVENTS_URL?.trim().replace(/\/$/, "");
  const key = process.env.SPECTRA_EVENTS_KEY?.trim();
  if (events?.startsWith("https://") && key) return { address: `${events}/google`, token: await channelToken(key, "google", connectionId) };
  const site = process.env.NEXT_PUBLIC_CONVEX_SITE_URL?.replace(/\/$/, "");
  return site && site.startsWith("https://") ? { address: `${site}/connectors/google`, token: connectionId } : null;
}

/** A fresh push channel for the connection's Drive changes, the old one stopped. */
export async function renewGoogleChannel(connectionId: string) {
  const connection = await connectionOf(connectionId);
  if (!connection || connection.state !== "active") return { state: "skipped" };
  const client = googleClient(connection);
  if (connection.channelId && connection.channelResourceId)
    await client.stopChannel(connection.channelId, connection.channelResourceId).catch(() => undefined);
  const pageToken = connection.changesPageToken ?? await client.startPageToken();
  const target = await pushTarget(connectionId);
  if (!target) {
    // Google only pushes to https; a local stack checks on open and on Sync now instead.
    if (!connection.changesPageToken) await connectorGateway("changes", { connectionId, pageToken, changes: [] });
    return { state: "unreachable" };
  }
  const expiration = Date.now() + CHANNEL_DAYS * 86_400_000 - 3_600_000;
  const channel = await client.watch(pageToken, target.address, target.token, expiration);
  await connectorGateway("channel", {
    connectionId, channelId: channel.id, resourceId: channel.resourceId,
    expiresAt: Number(channel.expiration) || expiration, pageToken,
  });
  return { state: "watching" };
}

/** After a disconnect: the channel stopped and the grant revoked, so Google forgets Spectra. */
export async function revokeGoogle(tokens: ConnectorTokens, channelId?: string, resourceId?: string) {
  if (channelId && resourceId)
    await fetch("https://www.googleapis.com/drive/v3/channels/stop", {
      method: "POST",
      headers: { authorization: `Bearer ${tokens.accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ id: channelId, resourceId }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
  await revokeGoogleToken(tokens.refreshToken ?? tokens.accessToken);
}

export { liveFile };
