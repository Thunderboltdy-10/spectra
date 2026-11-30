import "server-only";

import { documentToRegions, hintsFrom, regionsToDocument } from "../document-lens";
import { connectorGateway } from "../gateway";
import { baseHash, mergeRegions, providerRegions, type Region, type RegionBase } from "../regions";
import type { SpectraHead, SyncContext } from "../spectra-head";
import { conflictNote, documentContent, editorDocument } from "../sync-shared";
import { GoogleError, googleRemoteError, liveFile, type DriveFile, type GoogleClient } from "./api";
import {
  bodyRequests, docRegions, docsPalette, docsShape, flatten, identify, readDocument, tableCellRequests, tableStructureRequests,
  unshape, type DocEntry, type GoogleDocument,
} from "./docs-lens";

/*
 * One sync of one Google Doc (docs/connectors/README.md "Google Docs"), the
 * same steps as Notion's: read, merge three ways, write the difference, read
 * again so the base is what Docs really holds, commit once. Every write is
 * fenced by the revision it was computed from, so an edit in Docs between
 * the read and the write makes the write fail and the sync run again.
 */

const DOCS = "https://docs.googleapis.com/v1/documents";
const MAX_ENTRIES = 5_000;

export const googleMediaUrl = (connectionId: string, fileId: string, kind: "doc" | "slides") => (objectId: string) =>
  `/api/spectra/connectors/google/media?connection=${encodeURIComponent(connectionId)}&file=${encodeURIComponent(fileId)}` +
  `&object=${encodeURIComponent(objectId)}&kind=${kind}`;

export async function getDocument(client: GoogleClient, fileId: string) {
  const doc = await client.request<GoogleDocument>("GET", `${DOCS}/${encodeURIComponent(fileId)}`).catch(googleRemoteError);
  if ((doc.body?.content?.length ?? 0) > MAX_ENTRIES) throw new Error("WORK_TOO_LARGE: This Google Doc is too long to sync.");
  return doc;
}

async function batchUpdate(client: GoogleClient, fileId: string, requests: unknown[], revisionId: string | undefined) {
  try {
    return await client.request<{ writeControl?: { requiredRevisionId?: string } }>("POST", `${DOCS}/${encodeURIComponent(fileId)}:batchUpdate`, {
      requests,
      ...(revisionId ? { writeControl: { requiredRevisionId: revisionId } } : {}),
    });
  } catch (error) {
    // Someone typed in Docs since the read: the indexes are stale, so start over.
    if (error instanceof GoogleError && error.status === 400 && /revision/i.test(error.message)) throw new Error("CONNECTOR_REMOTE_MOVED");
    return googleRemoteError(error);
  }
}

/** The doc's body as regions with ids lined up against `against`. */
export async function readDocRegions(client: GoogleClient, fileId: string, mediaUrl: (objectId: string) => string, against: Region[]) {
  const doc = await getDocument(client, fileId);
  const read = readDocument(doc, { mediaUrl });
  const entries = identify(read, against);
  return { doc, read, entries, regions: docRegions(entries) };
}

const tableTargets = (regions: Region[]) =>
  new Map(flatten(regions).filter(({ region }) => region.type === "table").map(({ region }) => [region.id, region]));

/** Writes `target` into the doc that was read as `entries`; answers the doc as it now is, or undefined when nothing was sent. */
async function writeDoc(
  client: GoogleClient, fileId: string, mediaUrl: (objectId: string) => string,
  first: { doc: GoogleDocument; read: ReturnType<typeof readDocument>; entries: DocEntry[] }, target: Region[],
) {
  let calls = 0;
  let state = first;
  /** One step, then the doc as it left it. Someone typing in Docs between steps starts the sync over. */
  const step = async (requests: unknown[]) => {
    const written = await batchUpdate(client, fileId, requests, state.doc.revisionId);
    calls += 1;
    state = await readDocRegions(client, fileId, mediaUrl, target);
    const left = written.writeControl?.requiredRevisionId;
    if (left && state.doc.revisionId && state.doc.revisionId !== left) throw new Error("CONNECTOR_REMOTE_MOVED");
  };
  const flat = flatten(target);
  const body = bodyRequests(state.read, state.entries, flat);
  if (body.length) await step(body);
  const tables = tableTargets(target);
  if (tables.size) {
    const structure = tableStructureRequests(state.entries, tables);
    if (structure.length) await step(structure);
    const cells = tableCellRequests(state.entries, tables);
    if (cells.length) await step(cells);
  }
  return calls ? { ...state, regions: docRegions(state.entries), calls } : undefined;
}

function knownIds(...trees: Region[][]) {
  const known = new Set<string>();
  for (const tree of trees)
    for (const { region } of flatten(tree)) if (["image", "divider", "preserved"].includes(region.type) || region.readOnly) known.add(region.id);
  return known;
}

function localById(regions: Region[]) {
  const map = new Map<string, Region>();
  const walk = (list: Region[]) => {
    for (const region of list) {
      map.set(region.id, region);
      if (region.children) walk(region.children);
    }
  };
  walk(regions);
  return map;
}

export type Outcome = { state: "unchanged" | "pulled" | "pushed" | "merged" };

export async function syncGoogleDoc(
  context: SyncContext, job: { bindingId: string; generation: number }, client: GoogleClient,
  head: SpectraHead, base: RegionBase,
): Promise<Outcome> {
  const fileId = context.binding.externalId;
  const mediaUrl = googleMediaUrl(context.connection._id, fileId, "doc");
  // The last read before a delete at the source: what Drive holds comes in, nothing goes out.
  const final = context.binding.final === true;
  const file = await liveFile(client, fileId, final);
  // The write's indexes and revision must come from the same read as the merge.
  const fresh = await readDocRegions(client, fileId, mediaUrl, base.regions);
  const remote = fresh.regions;

  const hints = hintsFrom(base.regions, remote);
  const current = documentToRegions(editorDocument(head.value.content), docsPalette, hints);
  const known = knownIds(base.regions, remote);
  const local = docsShape(current.regions, known, current.sources as Map<string, unknown>);
  const merged = mergeRegions(base.regions, local, remote);

  const remoteTitle = file.name;
  const localTitle = head.value.title.trim();
  const titleToGoogle = !final && !!localTitle && localTitle !== base.title && remoteTitle === base.title && localTitle !== remoteTitle;
  const title = remoteTitle !== base.title && remoteTitle ? remoteTitle : localTitle;

  let calls = 0;
  let after: Region[] = merged.regions;
  let nextRegions = remote;
  if (merged.localChanged && !final) {
    const target = providerRegions(merged.regions);
    const written = await writeDoc(client, fileId, mediaUrl, fresh, target);
    if (written) {
      calls += written.calls;
      // What Docs now holds is the base; Spectra keeps its own blocks and takes Docs' normalisation.
      after = mergeRegions(target, merged.regions, written.regions).regions;
      nextRegions = written.regions;
    }
  }
  let latest: DriveFile = file;
  if (titleToGoogle) {
    latest = await client.rename(fileId, localTitle.slice(0, 1_000)).catch(googleRemoteError);
    calls += 1;
  }
  if (calls > 0 && !titleToGoogle) latest = await liveFile(client, fileId);

  const restored = unshape(after, localById(current.regions), known, current.sources as Map<string, unknown>);
  const doc = regionsToDocument(restored, docsPalette, current);
  const docChanged = JSON.stringify(doc) !== JSON.stringify(editorDocument(head.value.content));
  const titleChanged = !!title && title !== head.value.title;
  const change = docChanged || titleChanged
    ? await head.change({
        ...head.value,
        title: titleChanged ? title : head.value.title,
        content: docChanged ? documentContent(head.value.content, doc) : head.value.content,
      })
    : undefined;

  const nextBase: RegionBase = { version: 1, title: titleToGoogle ? localTitle : remoteTitle, regions: nextRegions };
  return commitGoogle(context, job, { change, base: nextBase, hash: baseHash(nextBase), latest, pushed: calls > 0,
    note: conflictNote(merged.conflicts.length, "Google Docs") });
}

/** The commit every Google sync ends with; "unchanged" when nothing moved on either side. */
export async function commitGoogle(
  context: SyncContext, job: { bindingId: string; generation: number },
  result: { change?: Record<string, unknown>; base: unknown; hash: string; latest: DriveFile; pushed: boolean; note?: string },
): Promise<Outcome> {
  const versionMoved = result.latest.version !== context.binding.remoteVersion;
  if (!result.change && result.hash === context.binding.baseHash && !versionMoved) return { state: "unchanged" };
  const committed = await connectorGateway<{ status: string }>("commit", {
    bindingId: job.bindingId,
    generation: job.generation,
    ...(result.change ? { change: result.change } : {}),
    ...(result.hash !== context.binding.baseHash ? { base: JSON.stringify(result.base), baseHash: result.hash } : {}),
    ...(result.latest.version ? { remoteVersion: result.latest.version } : {}),
    ...(result.pushed && result.latest.version ? { pushedVersion: result.latest.version } : {}),
    externalTitle: result.latest.name,
    ...(result.latest.webViewLink ? { externalUrl: result.latest.webViewLink } : {}),
    ...(result.note ? { note: result.note } : {}),
  });
  if (committed.status !== "committed") throw new Error("CONNECTOR_COMMIT_STALE");
  return { state: result.pushed && result.change ? "merged" : result.pushed ? "pushed" : result.change ? "pulled" : "unchanged" };
}
