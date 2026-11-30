import "server-only";

import { documentToRegions, hintsFrom, regionsToDocument } from "../document-lens";
import { connectorGateway } from "../gateway";
import { conflictNote as noteFor, documentContent, editorDocument, loadBaseJson, withFreshRetries } from "../sync-shared";
import { baseHash, mergeRegions, providerRegions, remapRegions, type Region, type RegionBase } from "../regions";
import { readSpectraHead, type SyncContext } from "../spectra-head";
import { NotionError, notionClient, notionPageTitle, type NotionClient, type NotionPage } from "./api";
import { notionPalette, notionShape, titleProperty } from "./lens";
import { readRegions, writeChildren, type WriteStats } from "./write";

/*
 * One sync of one Notion link (docs/connectors/README.md). Pull before push:
 * the page is read first, merged three ways with Spectra's work and the base,
 * the difference is written to Notion block by block, the page is read again
 * so the new base is what Notion really holds, and the work gets the merged
 * result with Notion's ids. Everything lands in one Convex commit.
 */

export const mediaUrl = (connectionId: string) => (blockId: string) =>
  `/api/spectra/connectors/notion/media?connection=${encodeURIComponent(connectionId)}&block=${encodeURIComponent(blockId)}`;

export function remoteError(error: unknown): never {
  if (error instanceof NotionError) {
    if (error.status === 404) throw new Error("REMOTE_GONE: The Notion page was deleted or is no longer shared with Spectra.");
    if (error.status === 403) throw new Error("REMOTE_FORBIDDEN: Spectra can't edit this Notion page. Share it with Spectra again.");
  }
  throw error;
}

async function readPage(client: NotionClient, pageId: string, trashedToo = false) {
  const page = await client.page(pageId).catch(remoteError);
  if ((page.in_trash || page.archived) && !trashedToo) throw new Error("REMOTE_GONE: The Notion page is in the trash.");
  return page;
}

type Outcome = { state: "unchanged" | "pulled" | "pushed" | "merged" };

export function syncNotionLink(job: { bindingId: string; generation: number }): Promise<Outcome> {
  // Spectra moved on while Notion was being read or written: run again from
  // the fresh head. What was already written is on both sides by then.
  return withFreshRetries(() => syncOnce(job));
}

const loadBase = (url: string | null) =>
  loadBaseJson<RegionBase>(url).then((value) => (value?.version === 1 && Array.isArray(value.regions) ? value : null));
const conflictNote = (conflicts: string[]) => noteFor(conflicts.length, "Notion");
const canonical = (value: unknown) => JSON.stringify(value);

async function syncOnce(job: { bindingId: string; generation: number }): Promise<Outcome> {
  const context = await connectorGateway<SyncContext | null>("context", { bindingId: job.bindingId });
  if (!context) throw new Error("BINDING_NOT_FOUND");
  if (context.work.blueprintKey !== "document") throw new Error("WORK_TYPE_UNSUPPORTED");
  if (context.connection.state !== "active") throw new Error("CONNECTION_REVOKED");
  const client = notionClient(context.connection);
  const pageId = context.binding.externalId;
  const options = { mediaUrl: mediaUrl(context.connection._id) };
  // The last read before a delete at the source: what Notion holds comes in, nothing goes out.
  const final = context.binding.final === true;
  if (context.binding.untrash) await client.updatePage(pageId, { in_trash: false }).catch(remoteError);

  // The head may hold a live connection to the computer: it is let go even when the page or base can't be read.
  const heading = readSpectraHead(context);
  const [page, base, head] = await Promise.all([
    readPage(client, pageId, final),
    loadBase(context.binding.baseUrl),
    heading,
  ]).catch(async (error) => {
    await heading.then((held) => held.dispose(), () => undefined);
    throw error;
  });
  try {
    if (!base) throw new Error("BINDING_UNSEEDED: Link this page again.");
    // Notion's clock moves by the minute, so an edit in the minute of our last write doesn't show on
    // it. The page is read whenever it moved or Spectra has something to write; only a check that
    // finds nothing on either side trusts the base.
    // An open's check (02) trusts the version: it reads the page only when Notion's clock moved.
    const remoteMoved = (context.binding.pull && !context.binding.check) || page.last_edited_time !== context.binding.remoteVersion;
    const before = documentToRegions(editorDocument(head.value.content), notionPalette, hintsFrom(base.regions, base.regions));
    const localMoved = remoteMoved || mergeRegions(base.regions, notionShape(before.regions), base.regions).localChanged;
    const read = localMoved ? await readRegions(client, pageId, options).catch(remoteError) : base.regions;
    // A page in the trash may list no blocks at all: that is never taken as "everything was deleted".
    const remote = final && read.length === 0 ? base.regions : read;
    const hints = hintsFrom(base.regions, remote);
    const current = remote === base.regions ? before : documentToRegions(editorDocument(head.value.content), notionPalette, hints);
    const local = notionShape(current.regions);
    const merged = mergeRegions(base.regions, local, remote);

    const remoteTitle = notionPageTitle(page);
    const localTitle = head.value.title.trim();
    const titleToNotion = !final && localTitle !== base.title && remoteTitle === base.title && localTitle !== remoteTitle;
    const title = remoteTitle !== base.title && remoteTitle ? remoteTitle : localTitle;

    const stats: WriteStats = { calls: 0, ids: new Map() };
    let after: Region[] = merged.regions;
    let nextBase: RegionBase = { version: 1, title: titleToNotion ? localTitle : remoteTitle, regions: remote };
    let latest: NotionPage = page;
    if (merged.localChanged && !final) {
      await writeChildren(client, pageId, remote, providerRegions(merged.regions), stats).catch(remoteError);
    }
    if (titleToNotion) {
      latest = await client.updatePage(pageId, {
        properties: { [titleProperty(page)]: { title: [{ type: "text", text: { content: localTitle.slice(0, 2_000) } }] } },
      }).catch(remoteError);
      stats.calls += 1;
    }
    if (stats.calls > 0) {
      // What Notion now holds is the base. Merging the written result against
      // it once more keeps Spectra's own blocks and takes Notion's
      // normalisation (split runs, snapped colours) without a write loop.
      const reread = await readRegions(client, pageId, options).catch(remoteError);
      const written = remapRegions(merged.regions, stats.ids);
      after = mergeRegions(providerRegions(written), written, reread).regions;
      nextBase = { version: 1, title: titleToNotion ? localTitle : remoteTitle, regions: reread };
      if (!titleToNotion) latest = await readPage(client, pageId);
    }

    const doc = regionsToDocument(after, notionPalette, current);
    const docChanged = canonical(doc) !== canonical(editorDocument(head.value.content));
    const titleChanged = title !== head.value.title && !!title;
    const change = docChanged || titleChanged
      ? await head.change({
          ...head.value,
          title: titleChanged ? title : head.value.title,
          content: docChanged ? documentContent(head.value.content, doc) : head.value.content,
        })
      : undefined;

    const baseText = JSON.stringify(nextBase);
    const hash = baseHash(nextBase);
    const versionMoved = latest.last_edited_time !== context.binding.remoteVersion;
    if (!change && hash === context.binding.baseHash && !versionMoved) return { state: "unchanged" };
    const result = await connectorGateway<{ status: string }>("commit", {
      bindingId: job.bindingId,
      generation: job.generation,
      ...(change ? { change } : {}),
      ...(hash !== context.binding.baseHash ? { base: baseText, baseHash: hash } : {}),
      remoteVersion: latest.last_edited_time,
      ...(stats.calls > 0 ? { pushedVersion: latest.last_edited_time } : {}),
      externalTitle: notionPageTitle(latest) || title,
      ...(latest.url ? { externalUrl: latest.url } : {}),
      ...(conflictNote(merged.conflicts) ? { note: conflictNote(merged.conflicts) } : {}),
    });
    if (result.status !== "committed") throw new Error("CONNECTOR_COMMIT_STALE");
    return { state: stats.calls > 0 && change ? "merged" : stats.calls > 0 ? "pushed" : change ? "pulled" : "unchanged" };
  } finally {
    head.dispose();
  }
}

/** The first base of a link: what both sides hold right after an import or an export. */
export async function seedNotionLink(input: {
  bindingId: string; connectionId: string; client: NotionClient; pageId: string; title: string;
  /** Already read (an import reads the page to build the work). */
  read?: { page: NotionPage; regions: Region[] };
}) {
  const page = input.read?.page ?? await readPage(input.client, input.pageId);
  const regions = input.read?.regions ??
    await readRegions(input.client, input.pageId, { mediaUrl: mediaUrl(input.connectionId) }).catch(remoteError);
  const base: RegionBase = { version: 1, title: notionPageTitle(page) || input.title, regions };
  await connectorGateway("seed", {
    bindingId: input.bindingId,
    generation: 0,
    base: JSON.stringify(base),
    baseHash: baseHash(base),
    remoteVersion: page.last_edited_time,
    externalTitle: base.title,
    ...(page.url ? { externalUrl: page.url } : {}),
  });
  return { page, base };
}
