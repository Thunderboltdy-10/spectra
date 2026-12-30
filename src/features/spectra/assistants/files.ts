import "server-only";
import { createHash } from "node:crypto";
import type { Id } from "../../../../convex/_generated/dataModel";
import { MAX_IMPORT_REQUEST_BYTES } from "../../../../shared/intake-limits";
import { normalizeMediaType } from "../../../../shared/intake-integrity";
import { TEXT_COLUMN_EMU } from "../../../../shared/document-projection.mjs";
import { encodeArtifactContentForStorage } from "../../../../shared/sheet-cells";
import { createImportedArtifact } from "@/lib/connectors/create-imported";
import { convexAction, convexMutation, convexQuery, storeArtifactContent } from "@/lib/convex-server";
import { importResource, mediaTypeFromName } from "@/lib/import-resource-server";
import { signTrustedIntakeAttestation } from "@/lib/server-secrets";
import { isSvg } from "../compute/files/image-kind";
import { classifyLibraryImport } from "../organization/import-kinds";
import { sha256 } from "./tokens";

/*
 * Files a person puts in a chat. The chat hands over a short-lived address;
 * the file is read from it once, and only from where the assistant keeps such
 * files, then comes into the Library as a file added there would.
 */

/** Before the address of a file in the chat, where a picture's place is asked for (harness/pictures.ts). */
export const CHAT_FILE = "chat:";

export type ChatFile = { download_url: string; file_id: string; mime_type?: string; file_name?: string };
type Read = { name: string; mediaType: string; bytes: Buffer };

const MOST_BYTES = MAX_IMPORT_REQUEST_BYTES;
const MOST_HOPS = 3;
const READ_LIMIT_MS = 25_000;

/**
 * Where ChatGPT keeps what people upload to it or it draws for them. The last
 * is its storage by region, such as oaisdmntprnortheu. OpenAI lists none of
 * these; they are what it really sends, and a refused one is logged by name.
 */
export function chatFileAddress(address: string, base?: string) {
  let url: URL;
  try {
    url = new URL(address, base);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (process.env.NODE_ENV !== "production" && url.protocol === "http:" && url.hostname === "localhost") return url;
  const known = url.hostname === "chatgpt.com" || /(?:^|\.)(?:oaiusercontent|openai)\.com$/.test(url.hostname);
  const stored = /^oaisdmntpr[a-z0-9]+\.blob\.core\.windows\.net$/.test(url.hostname);
  return (known || stored) && url.protocol === "https:" && !url.port ? url : null;
}

async function boundedBytes(response: Response) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MOST_BYTES) throw new Error(`ASSISTANT_FILE_TOO_LARGE: That file is over ${Math.floor(MOST_BYTES / 1_000_000)} MB. The user can add it to their Library in Spectra instead.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readChatFile(file: ChatFile, signal: AbortSignal): Promise<Read> {
  let url = chatFileAddress(file.download_url);
  const within = AbortSignal.any([signal, AbortSignal.timeout(READ_LIMIT_MS)]);
  for (let hop = 0; url && hop <= MOST_HOPS; hop += 1) {
    const response = await fetch(url, { redirect: "manual", signal: within, cache: "no-store" });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      url = chatFileAddress(response.headers.get("location") ?? "", url.href);
      continue;
    }
    if (!response.ok || !response.body) throw new Error("ASSISTANT_FILE_GONE: The chat no longer gives that file. The user can add it to the chat again.");
    const bytes = await boundedBytes(response);
    if (!bytes.length) throw new Error("ASSISTANT_FILE_EMPTY: That file is empty.");
    const said = file.mime_type || response.headers.get("content-type")?.split(";", 1)[0] || "";
    const name = file.file_name?.split(/[\\/]/).pop()?.trim().slice(0, 200) || `File.${said.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "bin"}`;
    const mediaType = normalizeMediaType(said && said !== "application/octet-stream" ? said : mediaTypeFromName(name));
    return { name, mediaType, bytes };
  }
  // Only the host is logged: the rest of the address opens the file.
  if (!url) console.warn("[assistants] a file from an unknown place was refused", URL.canParse(file.download_url) ? new URL(file.download_url).hostname : "not an address");
  throw new Error("ASSISTANT_FILE_REFUSED: Spectra can only take files that were put in this chat.");
}

/** Word, Excel and PowerPoint files keep their original beside them, so what Spectra doesn't edit stays as it was. */
async function bringOffice(title: string, bytes: Buffer, format: "docx" | "xlsx" | "pptx") {
  const [{ BLUEPRINT_OF, officeContent, openOffice }, { uploadNativePayload }] = await Promise.all([
    import("@/lib/connectors/microsoft/office"),
    import("../lenses/native-payload-server"),
  ]);
  const projection = await openOffice(format, new Uint8Array(bytes)).then(
    (opened) => opened.projection as Parameters<typeof officeContent>[1],
    () => {
      throw new Error("ASSISTANT_FILE_UNREADABLE: That Office file can't be opened. It may be damaged or locked with a password.");
    },
  );
  const blueprintKey = BLUEPRINT_OF[format];
  const { artifactId } = await convexMutation<object, { artifactId: string }>("spectraArtifacts:create", { blueprintKey, title, tags: ["imported"], source: "manual" });
  try {
    const workId = artifactId as Id<"spectraArtifacts">;
    const hash = createHash("sha256").update(bytes).digest("hex");
    const kept = await uploadNativePayload(workId, new Uint8Array(bytes), hash, format);
    const content = await storeArtifactContent(artifactId, encodeArtifactContentForStorage(blueprintKey, officeContent(format, projection, { workId: artifactId, hash })));
    await convexMutation("spectraArtifacts:adoptImportedContent", { artifactId, content, textIndex: title });
    await convexMutation("replicas:attachPortablePayload", { workId, payloadRef: kept.payloadRef, contentHash: hash, nativeFormat: format, projectionBaseContent: content });
    return artifactId;
  } catch (error) {
    // An empty artifact with the file's name would look like a file that lost everything.
    await convexMutation("spectraArtifacts:permanentlyDelete", { artifactId }).catch(() => undefined);
    throw error;
  }
}

/** Brings a file into the Library: something to edit when Spectra can, the file itself otherwise. */
export async function bringIn({ name, mediaType, bytes }: Read, asked?: string): Promise<string> {
  const title = (asked ?? name.replace(/\.[^.]+$/, "")).trim().slice(0, 200) || "Untitled file";
  const { blueprintKey, nativeFormat, kind } = classifyLibraryImport({ name, type: mediaType });
  if (nativeFormat === "docx" || nativeFormat === "xlsx" || nativeFormat === "pptx") return bringOffice(title, bytes, nativeFormat);
  if (kind === "work" && blueprintKey) {
    const { codeFromFile, documentFromMarkdownFile, sheetFromDelimited } = await import("../organization/text-import");
    const text = new TextDecoder("utf-8", { fatal: true });
    const words = (() => {
      try {
        return text.decode(bytes);
      } catch {
        return null;
      }
    })();
    const content = words === null ? null : blueprintKey === "sheets" ? sheetFromDelimited(name, words) : blueprintKey === "code" ? codeFromFile(name, words) : documentFromMarkdownFile(words);
    if (content) return (await createImportedArtifact({ blueprintKey, title, content, tags: ["imported"], source: "manual" })).artifactId;
  }
  return (await importResource({ name, bytes, mimeType: mediaType, title })).artifactId;
}

type Kept = { state: "new"; editId: string; executionId: string } | { state: "saved"; receipt?: string } | { state: "running" | "uncertain" };

/**
 * A chat's file, brought in once: the same file asked for again gives the artifact it already became,
 * unless that has left the Library since.
 */
export async function addChatFile({ file, title, grantId, assistantName, signal, stillThere }: {
  file: ChatFile;
  title?: string;
  grantId: string;
  assistantName: string;
  signal: AbortSignal;
  stillThere: (artifactId: string) => Promise<boolean>;
}): Promise<{ artifactId: string; replayed: boolean }> {
  const digest = sha256(JSON.stringify(["file", file.file_id, title ?? ""]));
  const begin = (key: string) => convexMutation<object, Kept>("assistantGrants:beginEdit", { grantId, key, digest, instruction: `Add a file from ${assistantName}` });
  let began = await begin(digest);
  for (let turn = 0; began.state === "saved"; turn += 1) {
    const before = JSON.parse(began.receipt ?? "{}") as { artifactId?: string; at?: number };
    if (before.artifactId && (await stillThere(before.artifactId))) return { artifactId: before.artifactId, replayed: true };
    if (turn === 5) throw new Error("ASSISTANT_FILE_REPEATED: That file was added and removed several times. The user can add it in Spectra's Library.");
    began = await begin(`${digest}:${before.at}`);
  }
  if (began.state !== "new") throw new Error("ASSISTANT_FILE_IN_PROGRESS: That file is still being added. Look in the Library in a moment. Don't send it again.");
  const { editId, executionId } = began;
  const settle = (saved: boolean, receipt: object) => convexMutation("assistantGrants:settleEdit", { editId, executionId, saved, receipt: JSON.stringify(receipt) });
  try {
    const artifactId = await bringIn(await readChatFile(file, signal), title);
    await settle(true, { artifactId, at: Date.now() });
    return { artifactId, replayed: false };
  } catch (error) {
    await settle(false, { text: "The file wasn't added." }).catch(() => undefined);
    throw error;
  }
}

const MOST_PIXELS = 3_000;
const MOST_HEIGHT_EMU = 6_400_000;

async function drawnPicture(svg: Buffer) {
  const { drawSvg } = await import("../widgets/draw-svg-server");
  return drawSvg(svg, { side: 1_600 }).catch((error: unknown) => {
    throw new Error(`ASSISTANT_FILE_NOT_PICTURE: ${error instanceof Error ? error.message : "The drawing can't be read."}`);
  });
}

/** A picture as every reader of a document can show it: PNG or JPEG, upright, no larger than a page needs. */
export async function readyPicture(sent: Buffer) {
  // A drawing (SVG) becomes a picture in a process of its own: drawing one follows whatever is written in it.
  const bytes = isSvg(sent) ? await drawnPicture(sent) : sent;
  const { default: sharp } = await import("sharp");
  const picture = sharp(bytes);
  const seen = await picture.metadata().catch(() => null);
  if (!seen?.width || !seen.height || !["png", "jpeg", "webp", "gif", "heif", "avif", "tiff"].includes(seen.format ?? "")) throw new Error("ASSISTANT_FILE_NOT_PICTURE: That isn't a picture Spectra can put in a document. Use a PNG, JPEG, WebP, GIF or SVG.");
  const mediaType = seen.format === "jpeg" ? ("image/jpeg" as const) : ("image/png" as const);
  const asIs = (seen.format === "jpeg" || seen.format === "png") && (seen.orientation ?? 1) === 1 && Math.max(seen.width, seen.height) <= MOST_PIXELS;
  if (asIs) return { bytes, mediaType, width: seen.width, height: seen.height };
  const made = await picture.rotate().resize({ width: MOST_PIXELS, height: MOST_PIXELS, fit: "inside", withoutEnlargement: true }).toFormat(mediaType === "image/jpeg" ? "jpeg" : "png").toBuffer({ resolveWithObject: true });
  return { bytes: made.data, mediaType, width: made.info.width, height: made.info.height };
}

/** Its size on the page: as wide as it is, up to the text's width. */
export function pictureSize(width: number, height: number) {
  const scale = Math.min(1, TEXT_COLUMN_EMU / (width * 9_525), MOST_HEIGHT_EMU / (height * 9_525));
  return { widthEmu: Math.round(width * 9_525 * scale), heightEmu: Math.round(height * 9_525 * scale) };
}

/** Stores a picture with its document. The same picture twice is stored once. */
export async function storePicture(artifactId: string, clerkId: string, picture: Awaited<ReturnType<typeof readyPicture>>, altText: string) {
  const { bytes, mediaType, width, height } = picture;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const extension = mediaType === "image/jpeg" ? "jpg" : "png";
  const begun = await convexMutation<object, { assetId: string; reused: boolean; status?: string; uploadReceipt?: string; uploadUrl?: string }>("artifactAssets:beginUpload", {
    artifactId,
    blobs: true,
    path: `document/images/${sha256}.${extension}`,
    name: `image-${sha256.slice(0, 12)}.${extension}`,
    mediaType,
    bytes: bytes.byteLength,
    sha256,
    width,
    height,
    altText,
  });
  if (begun.reused && begun.status !== "uploading") return begun.assetId;
  if (!begun.uploadUrl || !begun.uploadReceipt) throw new Error("ASSET_UPLOAD_INTENT_MISSING");
  const uploaded = await fetch(begun.uploadUrl, { method: "POST", headers: { "Content-Type": mediaType }, body: new Uint8Array(bytes) });
  if (!uploaded.ok) throw new Error("ASSET_STORAGE_UPLOAD_FAILED");
  // The blob Worker (R2) answers with its receipt, Convex storage with a file id.
  const answer = (await uploaded.json()) as { storageId?: string; receipt?: string };
  const storageId = answer.receipt ?? answer.storageId;
  const me = await convexQuery<object, { accountId: string } | null>("identity:me", {});
  if (!storageId || !me) throw new Error("ASSET_STORAGE_ID_MISSING");
  const attestation = signTrustedIntakeAttestation({ kind: "asset", actorClerkId: clerkId, actorAccountId: me.accountId, targetId: begun.assetId, attemptId: begun.uploadReceipt, storageId, bytes: bytes.byteLength, sha256, mediaType: normalizeMediaType(mediaType) });
  const stored = await convexAction<object, { assetId: string; status?: string; errorCode?: string }>("artifactIntakeActions:verifyUploadedStorage", {
    assetId: begun.assetId,
    ...(answer.receipt ? { receipt: answer.receipt } : { storageId: answer.storageId }),
    uploadReceipt: begun.uploadReceipt,
    attestation,
  });
  if (stored.status && stored.status !== "active") throw new Error(stored.errorCode ?? "ASSET_UPLOAD_INTEGRITY_FAILED");
  return stored.assetId;
}
