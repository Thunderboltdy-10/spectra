import "server-only";

import type { SpectraHead, SyncContext } from "../spectra-head";
import { conflictNote, hashOf } from "../sync-shared";
import { GoogleError, googleRemoteError, liveFile, type DriveFile, type GoogleClient } from "./api";
import { commitGoogle, googleMediaUrl, type Outcome } from "./docs";
import {
  mergeSlides, prepareTarget, readPresentation, remapSlides, remapSpectraIds, slidesFromSpectra, slidesRequests, spectraDeck,
  type GPresentation, type SlidesBase, type SlidesRead, type SlideState,
} from "./slides-lens";

/*
 * One sync of one Google Slides deck (docs/connectors/README.md "Google
 * Slides"): read, merge slide by slide and object by object, write the
 * difference fenced by the revision it was computed from, read again so the
 * base is what Slides holds, commit once.
 */

const SLIDES = "https://slides.googleapis.com/v1/presentations";
const MAX_ELEMENTS = 5_000;
const FIELDS = [
  "presentationId", "title", "revisionId", "pageSize",
  "slides(objectId,pageProperties.pageBackgroundFill,slideProperties(isSkipped,notesPage(notesProperties,pageElements(objectId,shape.text)))," +
    "pageElements(objectId,size,transform,title,description,shape(shapeType,placeholder.type,text,shapeProperties(shapeBackgroundFill,outline))," +
    "image.contentUrl,sheetsChart.contentUrl,table(rows,columns,tableRows.tableCells.text),line(lineCategory,lineProperties(lineFill,weight))," +
    "video.id,elementGroup.children.objectId,wordArt.renderedText))",
].join(",");

export async function getPresentation(client: GoogleClient, fileId: string, connectionId: string): Promise<SlidesRead> {
  const presentation = await client.request<GPresentation>(
    "GET", `${SLIDES}/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(FIELDS)}`,
  ).catch(googleRemoteError);
  const elements = (presentation.slides ?? []).reduce((sum, slide) => sum + (slide.pageElements?.length ?? 0), 0);
  if (elements > MAX_ELEMENTS) throw new Error("WORK_TOO_LARGE: This Google Slides deck is too large to sync.");
  return readPresentation(presentation, googleMediaUrl(connectionId, fileId, "slides"));
}

async function batchUpdate(client: GoogleClient, fileId: string, requests: unknown[], revisionId: string | undefined) {
  try {
    return await client.request<{ writeControl?: { requiredRevisionId?: string } }>("POST", `${SLIDES}/${encodeURIComponent(fileId)}:batchUpdate`, {
      requests, ...(revisionId ? { writeControl: { requiredRevisionId: revisionId } } : {}),
    });
  } catch (error) {
    if (error instanceof GoogleError && error.status === 400) {
      // Someone edited the deck since the read: start over from a fresh one.
      if (/revision/i.test(error.message)) throw new Error("CONNECTOR_REMOTE_MOVED");
      throw new Error(`REMOTE_REFUSED: ${error.message}`);
    }
    return googleRemoteError(error);
  }
}

/** Writes until Slides holds `target`: a second pass fills the notes of slides the first one created. */
async function writeSlides(client: GoogleClient, fileId: string, connectionId: string, first: SlidesRead, target: SlideState[]) {
  let read = first;
  let calls = 0;
  for (let pass = 0; pass < 2; pass += 1) {
    const requests = slidesRequests(read, target);
    if (!requests.length) break;
    const written = await batchUpdate(client, fileId, requests, read.revisionId);
    calls += 1;
    read = await getPresentation(client, fileId, connectionId);
    // Someone edited the deck between passes: start over from it rather than write over them.
    const left = written.writeControl?.requiredRevisionId;
    if (left && read.revisionId && read.revisionId !== left) throw new Error("CONNECTOR_REMOTE_MOVED");
  }
  return calls ? { read, calls } : undefined;
}

export const slidesBaseHash = (base: SlidesBase) => hashOf(base);
export const slidesBaseOf = (read: SlidesRead, title: string): SlidesBase =>
  ({ version: 1, kind: "slides", title, page: read.page, slides: read.slides });

export async function syncGoogleSlides(
  context: SyncContext, job: { bindingId: string; generation: number }, client: GoogleClient,
  head: SpectraHead, base: SlidesBase,
): Promise<Outcome> {
  const fileId = context.binding.externalId;
  const connectionId = context.connection._id;
  // The last read before a delete at the source: what Drive holds comes in, nothing goes out.
  const final = context.binding.final === true;
  const file = await liveFile(client, fileId, final);
  const fresh = await getPresentation(client, fileId, connectionId);
  const remote = fresh.slides;
  const local = slidesFromSpectra(head.value.content, base);
  const merged = mergeSlides(base.slides, local, remote);

  const remoteTitle = file.name;
  const localTitle = head.value.title.trim();
  const titleToGoogle = !final && !!localTitle && localTitle !== base.title && remoteTitle === base.title && localTitle !== remoteTitle;
  const title = remoteTitle !== base.title && remoteTitle ? remoteTitle : localTitle;

  let calls = 0;
  let after = merged.slides;
  let nextRead = fresh;
  let content = head.value.content;
  if (merged.localChanged && !final) {
    const { slides: target, ids } = prepareTarget(merged.slides, fresh);
    const written = await writeSlides(client, fileId, connectionId, fresh, target);
    content = remapSpectraIds(content, ids);
    after = remapSlides(merged.slides, ids);
    if (written) {
      calls += written.calls;
      // What Slides now holds is the base; Spectra takes its normalisation.
      after = mergeSlides(target, after, written.read.slides).slides;
      nextRead = written.read;
    }
  }
  let latest: DriveFile = file;
  if (titleToGoogle) {
    latest = await client.rename(fileId, localTitle.slice(0, 1_000)).catch(googleRemoteError);
    calls += 1;
  }
  if (calls > 0 && !titleToGoogle) latest = await liveFile(client, fileId);

  const deck = spectraDeck(content, after, base, nextRead.page);
  const contentChanged = JSON.stringify(deck) !== JSON.stringify(head.value.content);
  const titleChanged = !!title && title !== head.value.title;
  const change = contentChanged || titleChanged
    ? await head.change({ ...head.value, title: titleChanged ? title : head.value.title, content: contentChanged ? deck : head.value.content })
    : undefined;

  const nextBase: SlidesBase = { version: 1, kind: "slides", title: titleToGoogle ? localTitle : remoteTitle, page: nextRead.page, slides: nextRead.slides };
  return commitGoogle(context, job, { change, base: nextBase, hash: slidesBaseHash(nextBase), latest, pushed: calls > 0,
    note: conflictNote(merged.conflicts, "Google Slides", "object") });
}
