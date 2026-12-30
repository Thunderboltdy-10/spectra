import * as Y from "yjs";
import type { Id } from "../../../../../../convex/_generated/dataModel";
import type { ArtifactTypeKey } from "@/features/spectra/artifacts/types";
import { readBundleEntry } from "@/features/spectra/bridge/away-copy-bundle";
import { readLiveYjsDocument } from "@/features/spectra/ai/yjs-artifact-operation";
import { imageMime, isSvg } from "@/features/spectra/compute/files/image-kind";
import type { HarnessContentPart } from "@/features/spectra/ai/harness/types";
import { prepareAttachments, type AttachmentInput } from "@/features/spectra/compute/files/attachment-preprocessor";
import { ensureImportedNativePayload, fetchVerifiedNativePayload } from "@/features/spectra/lenses/native-payload-server";
import { isOneNoteFormat, isSyncableNativeFormat, lensRouteFor, nativeFormatFor } from "../../../../../../shared/native-formats";
import { attachmentParts } from "./environment";
import { query } from "./io";

/*
 * Files the Library holds that are not (yet) something Spectra authors: a
 * synced Word file nobody opened, an imported PDF, a picture. The AI opens
 * them as a person's click does, or reads their bytes when there is nothing
 * to open.
 */

const PAGE_WAIT_MS = 25_000;
const FILE_WAIT_MS = 12_000;
const PAGE_POLL_MS = 1_200;

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

export type OpenedFile = "opened" | "not_here_yet" | "no_lens";

/** Opens a synced Office file or OneNote page for the first time, as pressing it does. */
export async function openSyncedFile(artifactId: string, nativeFormat: string, signal: AbortSignal): Promise<OpenedFile> {
  if (!isSyncableNativeFormat(nativeFormat)) return "no_lens";
  if (isOneNoteFormat(nativeFormat)) {
    const { openOnenoteArtifact } = await import("@/features/spectra/lenses/onenote/server");
    const until = Date.now() + PAGE_WAIT_MS;
    for (let quiet = false; ; quiet = true) {
      const opened = (await openOnenoteArtifact(artifactId as Id<"spectraArtifacts">, quiet)) as { deferredNative?: boolean; exportRequested?: boolean };
      if (!opened.deferredNative) return "opened";
      // Listed but never read: the computer was asked for it just now.
      if ((!quiet && !opened.exportRequested) || Date.now() > until || signal.aborted) return "not_here_yet";
      await pause(PAGE_POLL_MS, signal);
    }
  }
  const route = lensRouteFor(nativeFormat);
  if (!route) return "no_lens";
  const { POST } = route.endsWith("/docx")
    ? await import("@/app/api/spectra/lenses/docx/route")
    : await import("@/app/api/spectra/lenses/office/route");
  // A file that has just started to sync is listed a moment before its bytes are here.
  const until = Date.now() + FILE_WAIT_MS;
  for (;;) {
    const response = await POST(new Request(`http://spectra.internal${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "open", artifactId }),
    }));
    const result = (await response.json().catch(() => null)) as { deferredNative?: boolean } | null;
    if (!response.ok) return "no_lens";
    if (!result?.deferredNative) return "opened";
    if (Date.now() > until || signal.aborted) return "not_here_yet";
    await pause(PAGE_POLL_MS, signal);
  }
}

const TEXT_BYTES = 2 * 1024 * 1024;

/** The bytes of a stored file as something to read, or null when its kind has no words or picture to give. */
export function asReadable(name: string, nativeFormat: string, mediaType: string, bytes: Uint8Array): AttachmentInput | null {
  const base64 = (mime: string) => `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  const picture = imageMime(bytes);
  if (picture && ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(picture))
    return { name, mimeType: picture, size: bytes.byteLength, handling: "image", data: base64(picture) };
  if (Buffer.from(bytes.subarray(0, 1024)).toString("latin1").includes("%PDF-"))
    return { name, mimeType: "application/pdf", size: bytes.byteLength, handling: "pdf", data: base64("application/pdf") };
  const format = nativeFormatFor(nativeFormat)?.key;
  if (format && format !== "onenote") return { name, mimeType: mediaType, size: bytes.byteLength, handling: format, data: base64(mediaType) };
  const sample = bytes.subarray(0, 8_000);
  if (sample.includes(0)) return null;
  const words = new TextDecoder("utf-8").decode(bytes.subarray(0, TEXT_BYTES));
  // Mostly unreadable: not text, whatever its name says.
  const strange = words.slice(0, 4_000).split("�").length - 1;
  if (strange > 40) return null;
  return { name, mimeType: "text/plain", size: Math.min(bytes.byteLength, TEXT_BYTES), handling: "text", data: words };
}

export type StoredFileRead = { title: string; parts: HarnessContentPart[] } | { title: string; problem: string };

/*
 * A file's reading, by the hash of its bytes: a PDF's words are taken out once
 * per version, not each time the AI opens it. Who may read is still asked of
 * Convex first (the bytes come through a checked query), and the hash names
 * the version, so a kept reading can never be another revision's.
 */
const KEPT_READING_CHARS = 24_000_000;
const KEPT_READING_MS = 30 * 60_000;
const keptReadings = new Map<string, { parts: HarnessContentPart[]; size: number; at: number }>();

function partSize(parts: HarnessContentPart[]) {
  return parts.reduce((sum, part) => sum + JSON.stringify(part).length, 0);
}

export function keptReading(hash: string) {
  const kept = keptReadings.get(hash);
  if (!kept || Date.now() - kept.at > KEPT_READING_MS) {
    keptReadings.delete(hash);
    return null;
  }
  keptReadings.delete(hash);
  keptReadings.set(hash, { ...kept, at: Date.now() });
  return kept.parts;
}

export function keepReading(hash: string, parts: HarnessContentPart[]) {
  const size = partSize(parts);
  if (size > KEPT_READING_CHARS / 4) return;
  keptReadings.set(hash, { parts, size, at: Date.now() });
  let total = 0;
  for (const entry of keptReadings.values()) total += entry.size;
  for (const [key, entry] of keptReadings) {
    if (total <= KEPT_READING_CHARS) break;
    total -= entry.size;
    keptReadings.delete(key);
  }
}

/** A Library file read from its own bytes. */
export async function readStoredFile(artifactId: string, title: string, nativeFormat: string): Promise<StoredFileRead> {
  const workId = artifactId as Id<"spectraArtifacts">;
  let bytes: Uint8Array;
  let mediaType: string;
  let hash: string;
  try {
    await ensureImportedNativePayload(workId).catch(() => undefined);
    const stored = await fetchVerifiedNativePayload(workId, "cloud");
    bytes = stored.payload;
    mediaType = stored.truth.mediaType;
    hash = stored.truth.hash;
  } catch {
    return {
      title,
      problem: isOneNoteFormat(nativeFormat)
        ? "is listed, but its words haven't come from OneNote yet. They come when OneNote and Spectra are open on the computer that has it."
        : "is listed, but the file itself hasn't reached Spectra yet. It comes when the computer that has it is on with Spectra running.",
    };
  }
  const kept = keptReading(hash);
  if (kept) return { title, parts: kept };
  const name = /\.\w{1,6}$/.test(title) ? title : `${title}.${nativeFormat}`;
  const readable = asReadable(name, nativeFormat, mediaType, bytes);
  if (!readable) return { title, problem: `is a ${nativeFormat.toUpperCase()} file, a kind Spectra keeps but can't read.` };
  try {
    const parts = attachmentParts(await prepareAttachments([readable], { whole: true }), { whole: true })
      .map((part) => (part.type === "text" ? { ...part, text: part.text.replace(/^Attached (file|image)/, (_, kind: string) => (kind === "file" ? "File" : "Picture")) } : part));
    // A drawing is seen as well as read; one that can't be drawn is still its words.
    if (readable.handling === "text" && isSvg(bytes)) {
      const { drawSvg } = await import("@/features/spectra/widgets/draw-svg-server");
      const drawn = await drawSvg(bytes, { side: 1_500 }).catch(() => null);
      if (drawn) parts.push({ type: "text", text: `"${name}" as it looks:` }, { type: "image_url", image_url: { url: `data:image/png;base64,${drawn.toString("base64")}` } });
    }
    keepReading(hash, parts);
    return { title, parts };
  } catch {
    return { title, problem: `couldn't be read: ${bytes.byteLength > 8 * 1024 * 1024 ? "it is too large." : "the file may be damaged or protected."}` };
  }
}

/** What the work held at its last backup, when the computer it is kept on can't be reached. */
export async function readFromBackup(artifactId: string, typeKey: ArtifactTypeKey) {
  const copy = await query<unknown & object, { at: number | null; computerName: string | null; backups: Array<{ url: string | null }> } | null>("deviceWorks:awayCopy", { artifactId }).catch(() => null);
  if (!copy?.backups.length) return null;
  const document = new Y.Doc();
  try {
    let found = false;
    for (const backup of copy.backups) {
      if (!backup.url) continue;
      const response = await fetch(backup.url, { cache: "no-store" });
      if (!response.ok) return null;
      const entry = await readBundleEntry(new Uint8Array(await response.arrayBuffer()), artifactId);
      if (!entry) continue;
      Y.applyUpdate(document, entry.body);
      found = true;
    }
    const value = found ? readLiveYjsDocument(document, typeKey) : null;
    return value ? { value, at: copy.at, computerName: copy.computerName } : null;
  } catch {
    return null;
  } finally {
    document.destroy();
  }
}

/** The work a Library row stands for, when a row's id was given instead of the work's. */
export async function workBehindRow(id: string): Promise<{ workId?: string; folder?: string } | null> {
  const found = await query<unknown & object, { node?: { kind?: string; name?: string; sourceId?: string; target?: { kind?: string; name?: string; sourceId?: string } } } | null>("orgTree:path", { nodeId: id }).catch(() => null);
  const node = found?.node?.kind === "link" ? found.node.target : found?.node;
  if (!node) return null;
  if (node.kind === "work" && node.sourceId) return { workId: node.sourceId };
  return node.kind === "folder" || node.kind === "workspace" ? { folder: node.name ?? "" } : null;
}
