"use client";

import { loadPdfjs, pdfParts } from "@/lib/pdfjs";
import { useEffect, useState, type RefObject } from "react";
import { getSpectraArtifact, getSpectraThreadMessages } from "../data/api";
import type { PresentedWorkType } from "./presentation";
import { cornerPreview, sheetFace, threadPreview, workPreview, type WorkPreview } from "./work-preview";
import { fileViewKind } from "../files/file-kind";
import { richContentAst, type RichBlock } from "../rich-content/ast";
import { richContentToPlainText } from "../rich-content/serialize";
import { readOfficeBytes } from "../files/office-preview-client";
import { warmNativeWork } from "../bridge/open-native";
import { useBusyArtifacts } from "../collaboration/artifact-ai-activity";

/*
 * Previews for cards. Catalogs carry no content, so each card's work is read
 * once, its preview kept for as long as the work is unchanged (keyed by its
 * last update), and the content itself let go. Reads wait their turn, a few at
 * a time, so a board of two hundred cards never fires two hundred requests at
 * once.
 */

export type PreviewSource = { _id: string; blueprintKey: PresentedWorkType; updatedAt: number; title?: string; nativeFormat?: string; owned?: boolean };

const cache = new Map<string, WorkPreview | null>();
const lastFinished = new Map<string, WorkPreview | null>();
const keyOf = (work: PreviewSource) => `${work._id}:${work.updatedAt}`;
/** The files a card draws from their own bytes: a PDF's first page, a document's opening, a sheet's corner, a deck's slides. */
function fileFace(work: PreviewSource) {
  if (work.blueprintKey !== "resource") return null;
  // An imported file's title may have lost its extension; its format hasn't.
  const kind = fileViewKind(undefined, work.title ?? "") ?? (work.nativeFormat ? fileViewKind(undefined, `file.${work.nativeFormat}`) : null);
  return kind === "pdf" || kind === "image" || kind === "document" || kind === "sheet" || kind === "slides" ? kind : null;
}
/** Other files are named by their kind, which needs no read. */
const readable = (work: PreviewSource) => work.blueprintKey !== "resource" || fileFace(work) !== null;
/** Larger files keep the name of their kind: a card is not worth reading that much. */
const FILE_FACE_LIMIT = 12_000_000;
const FACE_BLOCKS = 12;

/*
 * What a card shows only changes when its work does, so a reload needn't read every
 * work on the shelf again. Kept in browser storage, which the account boundary
 * clears on any change of account, by work: a new version replaces the old one.
 */
const FACE_CACHE = "spectra-work-faces-v1";
const FACE_CACHE_ENTRIES = 500;
// Word faces used to cache serialized AST identity instead of their words.
// Deck faces used to keep only their titles; they now keep the first slide.
// Sheet faces used to keep a formula's saved result, which an edit clears.
// Code faces used to keep a page's markup when it had no words.
const faceUrl = (work: PreviewSource) =>
  `/__work-face/${encodeURIComponent(work._id)}${fileFace(work) === "document" ? "?format=2" : work.blueprintKey === "presentation" ? "?slides=2" : work.blueprintKey === "sheets" ? "?results=2" : work.blueprintKey === "code" ? "?words=2" : ""}`;

/** `null` is a file known to be too big for a face; `undefined` is one not read yet. */
async function keptFace(work: PreviewSource): Promise<WorkPreview | null | undefined> {
  if (typeof caches === "undefined") return undefined;
  try {
    const kept = await (await caches.open(FACE_CACHE)).match(faceUrl(work));
    if (!kept) return undefined;
    const entry = (await kept.json()) as { updatedAt: number; preview: WorkPreview | null };
    return entry.updatedAt === work.updatedAt ? entry.preview : undefined;
  } catch {
    return undefined;
  }
}

async function keepFace(work: PreviewSource, preview: WorkPreview | null) {
  if (typeof caches === "undefined") return;
  try {
    const store = await caches.open(FACE_CACHE);
    await store.put(faceUrl(work), new Response(JSON.stringify({ updatedAt: work.updatedAt, preview })));
    const keys = await store.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - FACE_CACHE_ENTRIES)).map((key) => store.delete(key)));
  } catch {
    // Storage can be full or blocked; the card just reads again next time.
  }
}
/** The width a PDF's first page is drawn at, about twice a card's. */
const PAGE_WIDTH = 480;
class TooBigForAFace extends Error {}
/** How many of a thread's latest messages it takes to find its last exchange. */
const THREAD_TAIL = 6;

async function previewFor(work: PreviewSource, signal: AbortSignal) {
  if (work.blueprintKey === "thread_reference") {
    const { messages } = await getSpectraThreadMessages(work._id, undefined, THREAD_TAIL);
    return threadPreview(messages);
  }
  const face = fileFace(work);
  if (face) return filePreview(work._id, face, signal);
  const { artifact } = await getSpectraArtifact(work._id, { signal });
  if (work.blueprintKey === "sheets") return sheetFace(artifact.content);
  return workPreview(work.blueprintKey, artifact.content, work._id);
}

/** A block of a file's text in the shape a document's card reads. */
function faceBlock(block: RichBlock) {
  if (block.type !== "heading" && block.type !== "paragraph" && block.type !== "list") return [];
  const words = richContentToPlainText(richContentAst([block])).replace(/\s+/g, " ").trim();
  return words ? [{ type: block.type === "heading" ? "heading" : "paragraph", text: words }] : [];
}

/** A file's face from its kept copy; nothing when there is no copy or it is too big. */
async function filePreview(workId: string, face: "pdf" | "image" | "document" | "sheet" | "slides", signal: AbortSignal): Promise<WorkPreview | null> {
  const response = await fetch(`/api/spectra/native?artifactId=${encodeURIComponent(workId)}&atMost=${FILE_FACE_LIMIT}`, { signal });
  if (!response.ok || Number(response.headers.get("content-length")) > FILE_FACE_LIMIT) {
    void response.body?.cancel();
    if (response.ok || response.status === 413) throw new TooBigForAFace();
    return null;
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > FILE_FACE_LIMIT) throw new TooBigForAFace();
  if (face === "pdf") return pdfFace(bytes);
  if (face === "image") return pictureFace(bytes);
  const read = await readOfficeBytes({ kind: face, bytes }, signal);
  if (read.kind === "slides") return workPreview("presentation", read.deck);
  if (read.kind === "document") return workPreview("document", { blocks: read.ast.blocks.slice(0, FACE_BLOCKS).flatMap(faceBlock) });
  if (read.kind !== "sheet") return null;
  const sheet = read.sheets.find((candidate) => candidate.id === read.activeSheetId) ?? read.sheets[0];
  return sheet ? cornerPreview(sheet.cells, (cell) => (cell as { text?: string }).text?.slice(0, 40) ?? "") : null;
}

/** A PDF's first page, drawn once at card size and kept as a picture. */
async function pdfFace(bytes: ArrayBuffer): Promise<WorkPreview | null> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useWorkerFetch: false, disableFontFace: true, ...pdfParts(pdfjs.version) });
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: PAGE_WIDTH / Math.max(1, page.getViewport({ scale: 1 }).width) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) return null;
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    return { kind: "page", image: canvas.toDataURL("image/webp", 0.82), pages: pdf.numPages };
  } finally {
    await task.destroy();
  }
}

/** A picture, drawn once at card size and kept small. */
async function pictureFace(bytes: ArrayBuffer): Promise<WorkPreview | null> {
  const bitmap = await createImageBitmap(new Blob([bytes])).catch(() => null);
  if (!bitmap) return null;
  try {
    const scale = Math.min(1, PAGE_WIDTH / Math.max(1, bitmap.width));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { kind: "picture", image: canvas.toDataURL("image/webp", 0.82) };
  } finally {
    bitmap.close();
  }
}

const PARALLEL_READS = 6;
let reading = 0;
const waiting: Array<() => void> = [];

/** Take a read slot, waiting for one when all are busy; a finished read hands its slot straight on. */
async function acquire() {
  if (reading < PARALLEL_READS) reading += 1;
  else await new Promise<void>((resolve) => waiting.push(resolve));
}

function release() {
  const next = waiting.shift();
  if (next) next();
  else reading -= 1;
}

const askedAgain = new Map<string, number>();
const againListeners = new Set<(key: string) => void>();
const ASK_AGAIN_MS = [15_000, 45_000, 120_000];
/** A file this long without a copy is one that stays on its computer: asking again would not bring it. */
const ARRIVING_MS = 15 * 60_000;

/** Lets a file whose copy had not arrived be read again later, a few times. */
function askAgain(work: PreviewSource) {
  const key = keyOf(work);
  const times = askedAgain.get(key) ?? 0;
  if (times >= ASK_AGAIN_MS.length || Date.now() - work.updatedAt > ARRIVING_MS) return;
  askedAgain.set(key, times + 1);
  setTimeout(() => {
    if (cache.get(key) !== null) return;
    cache.delete(key);
    for (const listener of againListeners) listener(key);
  }, ASK_AGAIN_MS[times]);
}

/** Counts up when one of these works may be read again. */
function useAskedAgain(keys: string) {
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const listener = (key: string) => {
      if (keys.split("|").includes(key)) setAgain((count) => count + 1);
    };
    againListeners.add(listener);
    return () => void againListeners.delete(listener);
  }, [keys]);
  return again;
}

/** An unopened Office file or OneNote page is translated ahead of its first opening. */
function warm(work: PreviewSource) {
  if (work.blueprintKey !== "resource" || work.owned === false) return;
  warmNativeWork(work._id, work.nativeFormat);
}

/** Read one work's preview into the cache, unless the reader stopped wanting it while it waited. */
async function readPreview(work: PreviewSource, signal: AbortSignal) {
  await acquire();
  try {
    if (signal.aborted || cache.has(keyOf(work))) return;
    const kept = await keptFace(work);
    let tooBig = kept === null;
    const preview = kept !== undefined ? kept : await previewFor(work, signal).catch((error) => {
      if (!(error instanceof TooBigForAFace)) throw error;
      tooBig = true;
      return null;
    });
    // A file found a moment ago has no kept copy yet: its card asks again.
    if (!preview && !tooBig && fileFace(work)) askAgain(work);
    if ((preview || tooBig) && kept === undefined && !signal.aborted) void keepFace(work, preview);
    if (!signal.aborted) {
      cache.set(keyOf(work), preview);
      lastFinished.set(work._id, preview);
    }
  } catch {
    if (signal.aborted) return;
    cache.set(keyOf(work), null);
    if (fileFace(work)) askAgain(work);
  } finally {
    release();
  }
}

/** `undefined` while the work is being read. */
function previewOf(work: PreviewSource): WorkPreview | null | undefined {
  return readable(work) ? cache.get(keyOf(work)) ?? lastFinished.get(work._id) : null;
}

/** Previews for a short, fixed set of cards, read as soon as they are known. */
export function useWorkPreviews(works: readonly PreviewSource[] | null) {
  const [, setVersion] = useState(0);
  const busy = useBusyArtifacts(works?.map((work) => work._id) ?? []);
  const signature = works?.map(keyOf).join("|") ?? "";
  const again = useAskedAgain(signature);

  useEffect(() => {
    if (!works) return;
    const controller = new AbortController();
    const missing = works.filter((work) => !busy.has(work._id) && readable(work) && !cache.has(keyOf(work)));
    works.forEach(warm);
    for (const work of missing)
      void readPreview(work, controller.signal).finally(() => {
        if (!controller.signal.aborted) setVersion((version) => version + 1);
      });
    return () => controller.abort();
    // `signature` names exactly the works and versions in `works`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, busy, again]);

  return (work: PreviewSource) => busy.has(work._id) ? lastFinished.get(work._id) : previewOf(work);
}

/** One card's preview, read only once the card comes near the screen. */
export function useWorkPreview(work: PreviewSource, target: RefObject<Element | null>) {
  const [, setVersion] = useState(0);
  const busy = useBusyArtifacts([work._id]).has(work._id);
  const key = keyOf(work);
  const again = useAskedAgain(key);

  useEffect(() => {
    const element = target.current;
    const unopened = work.blueprintKey === "resource" && Boolean(work.nativeFormat);
    const unread = !busy && readable(work) && !cache.has(key);
    if (!element || (!unread && !unopened)) return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        warm(work);
        if (!unread) return;
        void readPreview(work, controller.signal).finally(() => {
          if (!controller.signal.aborted) setVersion((version) => version + 1);
        });
      },
      { rootMargin: "240px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      controller.abort();
    };
    // `key` names the work and its version; `target` is a stable ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, busy, again]);

  return busy ? lastFinished.get(work._id) : previewOf(work);
}
