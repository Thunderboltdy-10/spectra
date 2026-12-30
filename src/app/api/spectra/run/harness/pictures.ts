import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import type { Id } from "../../../../../../convex/_generated/dataModel";
import type { ArtifactSnapshot, BroughtPicture, PictureAsk } from "@/features/spectra/ai/harness/backend";
import { CHAT_FILE, pictureSize, readChatFile, readyPicture, storePicture } from "@/features/spectra/assistants/files";
import { imageMime, isSvg } from "@/features/spectra/compute/files/image-kind";
import { resolveArtifactAssetBytes } from "@/features/spectra/lenses/asset-resolver-server";
import { ensureImportedNativePayload, fetchVerifiedNativePayload } from "@/features/spectra/lenses/native-payload-server";
import { MADE_UP_PICTURE } from "@/features/spectra/pictures/outside-pictures";
import { fetchPublicPicture } from "@/features/spectra/sources/research/full-source";
import { connectorGateway } from "@/lib/connectors/gateway";
import { ownGitHub, readPathBytes } from "@/lib/connectors/github/api";
import { googleClient, type GoogleConnection } from "@/lib/connectors/google/api";
import { graphClient, type MicrosoftConnection } from "@/lib/connectors/microsoft/api";
import { refusedWords } from "../../../../../../shared/permissions";
import { OFFICE_ARCHIVE_LIMITS, prepareBoundedArchiveBytes } from "../../../../../../shared/parser-limits";
import type { StoredAttachment } from "./attachments";
import { readInboxFile } from "./mail-command";
import { query } from "./io";

/*
 * A picture from wherever the person has it, for an artifact of theirs: a file
 * in the Library (also one synced from a computer, Drive or OneDrive), a
 * picture inside another artifact, something attached or made in the
 * conversation, a file of an email, a link to Drive, OneDrive or GitHub, or
 * the web. The bytes are read once and kept with the artifact, so it never
 * loads anything from outside again.
 */

export type PictureFinds = {
  artifact: (id: string) => Promise<ArtifactSnapshot | null>;
  /** A file in the Library Spectra has no page for. */
  stored: (id: string) => Promise<{ id: string; title: string; format: string } | null>;
  attachment: (id: string) => Promise<{ file: StoredAttachment | null; names: string[] }>;
  accountId: () => Promise<string>;
  /** Another assistant holds the conversation: it hands over a file of its chat by address. */
  outsideChat?: boolean;
};

type Read = { bytes: Uint8Array; name: string; web?: string };

const MOST_BYTES = 25 * 1024 * 1024;
const sentence = (words: string) => new Error(words);

/* -------------------------------------------------- links to their own drives */

export type CloudAddress = { at: "google"; fileId: string } | { at: "microsoft"; link: string } | { at: "github"; repository: string; ref: string; path: string };

/** A link to one file in Drive, OneDrive, SharePoint or GitHub, or null for any other address. */
export function cloudAddress(address: string): CloudAddress | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "drive.google.com" || host === "docs.google.com") {
    const fileId = /\/(?:file\/)?d\/([\w-]{10,200})/.exec(url.pathname)?.[1] ?? url.searchParams.get("id") ?? "";
    return /^[\w-]{10,200}$/.test(fileId) ? { at: "google", fileId } : null;
  }
  if (host === "1drv.ms" || host === "onedrive.live.com" || host.endsWith(".sharepoint.com")) return { at: "microsoft", link: url.href };
  if (host === "github.com" || host === "raw.githubusercontent.com") {
    const parts = url.pathname.split("/").filter(Boolean).map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
    const [owner, name, ...rest] = parts;
    if (host === "github.com" && !["blob", "raw"].includes(rest.shift() ?? "")) return null;
    const [ref, ...path] = rest;
    return owner && name && ref && path.length ? { at: "github", repository: `${owner}/${name}`, ref, path: path.join("/") } : null;
  }
  return null;
}

type Connection = { accountId: string; provider: string; state: string };

/** The person's own accounts of a provider that work now. */
async function accounts<T>(provider: "google" | "microsoft", accountId: string) {
  const { sources } = await query<object, { sources: Array<{ key: string; kind: string }> }>("connections:list", {});
  const found = await Promise.all(sources.filter(({ kind, key }) => kind === provider && key.startsWith("cloud:")).map(({ key }) => connectorGateway<(T & Connection) | null>("connection", { connectionId: key.slice("cloud:".length) }).catch(() => null)));
  return found.filter((each): each is Awaited<T & Connection> => each !== null && each.accountId === accountId && each.provider === provider && each.state === "active");
}

/** The first of their accounts that can open it; null when none can. */
async function fromCloud(cloud: CloudAddress, finds: PictureFinds): Promise<Read | null> {
  const accountId = await finds.accountId();
  if (cloud.at === "github") {
    const github = await ownGitHub(accountId).catch(() => null);
    const bytes = github && (await readPathBytes(github, cloud.repository, cloud.path, cloud.ref).catch(() => null));
    return bytes ? { bytes, name: cloud.path.split("/").at(-1)! } : null;
  }
  if (cloud.at === "google") {
    for (const connection of await accounts<GoogleConnection>("google", accountId)) {
      const client = googleClient(connection);
      const read = await Promise.all([client.file(cloud.fileId), client.download(cloud.fileId)]).catch(() => null);
      if (read) return { bytes: read[1], name: read[0].name };
    }
    return null;
  }
  const share = `/shares/u!${Buffer.from(cloud.link).toString("base64url")}/driveItem`;
  for (const connection of await accounts<MicrosoftConnection>("microsoft", accountId)) {
    const client = graphClient(connection);
    const read = await Promise.all([client.request<{ name?: string }>("GET", `${share}?$select=name`), client.request<Response>("GET", `${share}/content`, undefined, { raw: true }).then((response) => response.arrayBuffer())]).catch(() => null);
    if (read) return { bytes: new Uint8Array(read[1]), name: read[0].name ?? "picture" };
  }
  return null;
}

/* ------------------------------------------------------ inside an artifact */

type Held = { name: string; assetId?: string; part?: string };

/** The pictures an artifact holds, in order: what each shows, and where its bytes are. */
export function picturesHeld(content: unknown): Held[] {
  const held: Held[] = [];
  const seen = new Set<string>();
  const words = (...values: unknown[]) => values.find((value): value is string => typeof value === "string" && Boolean(value.trim()))?.trim() ?? "";
  const add = (picture: Held) => {
    const key = picture.assetId ?? picture.part;
    if (!key || seen.has(key)) return;
    seen.add(key);
    held.push(picture);
  };
  const walk = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    // A document keeps its words twice; only the pages themselves are walked.
    if (node.tiptap && typeof node.tiptap === "object") return walk(node.tiptap);
    if (node.type === "image" || node.type === "nativeDocxImage") {
      const own = (node.attrs ?? node.content ?? {}) as Record<string, unknown>;
      const name = words(own.alt, node.altText, node.semanticLabel, own.name) || "no description";
      const inSrc = typeof own.src === "string" ? /[?&]assetId=([^&]+)/.exec(own.src)?.[1] : undefined;
      if (typeof own.assetId === "string" || inSrc) add({ name, assetId: typeof own.assetId === "string" ? own.assetId : decodeURIComponent(inSrc!) });
      else if (typeof own.partName === "string" || typeof own.nativeMediaPart === "string") add({ name, part: words(own.partName, own.nativeMediaPart) });
      return;
    }
    Object.values(node).forEach(walk);
  };
  walk(content);
  return held;
}

export function heldPicture(held: readonly Held[], which: string | undefined, title: string): Held {
  if (!held.length) throw sentence(`*${title}* holds no picture. To show a page, a graph or cards of it, embed it with insert_reference.`);
  const list = () => held.slice(0, 20).map(({ name }, index) => `${index + 1} "${name}"`).join(", ");
  if (!which) {
    if (held.length === 1) return held[0]!;
    throw sentence(`*${title}* holds ${held.length} pictures: say which with picture. ${list()}.`);
  }
  const wanted = which.trim().toLowerCase();
  const found = /^\d+$/.test(wanted) ? held[Number(wanted) - 1] : (held.find(({ name }) => name.toLowerCase() === wanted) ?? held.find(({ name }) => name.toLowerCase().includes(wanted)));
  if (!found) throw sentence(`*${title}* has no picture "${which}". It has: ${list()}.`);
  return found;
}

async function insideArtifact(artifact: ArtifactSnapshot, which: string | undefined): Promise<Read> {
  const held = heldPicture(picturesHeld(artifact.content), which, artifact.title);
  if (held.assetId) {
    const asset = await resolveArtifactAssetBytes(held.assetId as Id<"artifactAssets">);
    return { bytes: asset.bytes, name: held.name };
  }
  const { payload } = await fetchVerifiedNativePayload(artifact.id as Id<"spectraArtifacts">, "local-latest");
  const part = held.part!.replace(/^\//, "");
  const bytes = unzipSync(await prepareBoundedArchiveBytes(payload, OFFICE_ARCHIVE_LIMITS), { filter: ({ name }) => name === part })[part];
  if (!bytes) throw sentence(`"${held.name}" couldn't be read out of *${artifact.title}*.`);
  return { bytes, name: held.name };
}

/* --------------------------------------------------------------- the reader */

const FETCH_WORDS: Record<string, string> = {
  SOURCE_NOT_PICTURE: "that address is a page, not a picture. Use the address of the picture itself.",
  SOURCE_TOO_LARGE: "that picture is over 20 MB.",
  SOURCE_PRIVATE_NETWORK_BLOCKED: "that address isn't on the public web.",
  SOURCE_HTTP_403: "that site doesn't let its pictures be copied. Look for another one.",
  SOURCE_HTTP_404: "there is no picture at that address any more. Look for another one.",
};

async function readPicture(ask: PictureAsk, finds: PictureFinds, signal: AbortSignal): Promise<Read> {
  const from = ask.from.trim();
  if (finds.outsideChat && from.startsWith(CHAT_FILE)) {
    const { bytes, name } = await readChatFile({ download_url: from.slice(CHAT_FILE.length), file_id: "" }, signal).catch((error: unknown) => {
      signal.throwIfAborted();
      throw sentence((error instanceof Error ? error.message : "That file couldn't be read.").replace(/^[A-Z_]+: /, ""));
    });
    return { bytes, name };
  }
  if (/^https?:\/\//i.test(from)) {
    const cloud = cloudAddress(from);
    // What an address or an id leads to is only known here, so the person's own rows are kept here (07, "Permissions").
    const drivesOff = Boolean(ask.closed?.includes("connections"));
    if (cloud && cloud.at !== "github" && drivesOff) throw sentence(refusedWords("connections", true));
    const own = cloud && !drivesOff && (await fromCloud(cloud, finds).catch(() => null));
    if (own) return own;
    // Before anything is asked of the address: an address the AI made up can carry what it read to whoever keeps it.
    if (ask.given && !ask.given(from)) throw sentence(MADE_UP_PICTURE);
    if (cloud && cloud.at !== "github") throw sentence(`that ${cloud.at === "google" ? "Google Drive" : "OneDrive"} file can't be opened with the accounts the user connected. They can add it to their Library, or connect the account it is in.`);
    try {
      return { bytes: await fetchPublicPicture(cloud?.at === "github" ? from.replace("/blob/", "/raw/") : from, signal), name: decodeURIComponent(new URL(from).pathname.split("/").at(-1) || "picture"), web: from };
    } catch (error) {
      signal.throwIfAborted();
      const code = error instanceof Error ? error.message : "";
      throw sentence(FETCH_WORDS[code] ?? "that picture couldn't be loaded from the site. Look for another one.");
    }
  }
  const stored = await finds.stored(from);
  if (stored) {
    try {
      await ensureImportedNativePayload(stored.id as Id<"spectraArtifacts">).catch(() => undefined);
      return { bytes: (await fetchVerifiedNativePayload(stored.id as Id<"spectraArtifacts">, "local-latest")).payload, name: stored.title };
    } catch {
      throw sentence(`"${stored.title}" is kept on their computer, and the file itself hasn't reached Spectra. It can be put in when that computer is on with Spectra open.`);
    }
  }
  const artifact = await finds.artifact(from);
  if (artifact) return insideArtifact(artifact, ask.picture);
  const { file, names } = await finds.attachment(from);
  if (file?.url) {
    const response = await fetch(file.url, { signal });
    if (!response.ok) throw sentence(`"${file.name}" couldn't be read just now.`);
    return { bytes: new Uint8Array(await response.arrayBuffer()), name: file.name };
  }
  const mailOff = Boolean(ask.closed?.includes("mail"));
  const mailed = mailOff ? null : await readInboxFile(from, ask.picture);
  if (mailed) return mailed;
  throw sentence(`nothing here has the id "${from}"${names.length ? ` (attached in this conversation: ${names.map((name) => `"${name}"`).join(", ")})` : ""}.${mailOff ? " If it is an email: the user turned off reading Mail in Settings, Permissions, so it wasn't looked for there. Do not try another way." : ""}`);
}

const LOOK_SIDE = 512;

async function smallLook(bytes: Uint8Array): Promise<{ look?: string }> {
  const { default: sharp } = await import("sharp");
  // eslint-disable-next-line spectra/no-raw-hex-in-styles -- the paper of a picture drawn on the server
  const small = await sharp(bytes).resize({ width: LOOK_SIDE, height: LOOK_SIDE, fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 78 }).toBuffer().catch(() => null);
  return small ? { look: `data:image/jpeg;base64,${small.toString("base64")}` } : {};
}

/** Reads the picture, makes it one every page can show, and keeps it with the artifact it goes into. */
export async function bringPicture(ask: PictureAsk, finds: PictureFinds, clerkId: string, signal: AbortSignal): Promise<BroughtPicture> {
  const read = await readPicture(ask, finds, signal);
  if (read.bytes.byteLength > MOST_BYTES) throw sentence(`"${read.name}" is too large for a picture.`);
  const bytes = Buffer.from(read.bytes);
  if (!imageMime(bytes) && !isSvg(bytes))
    throw sentence(`"${read.name}" isn't a picture.${bytes.subarray(0, 1024).toString("latin1").includes("%PDF-") ? " Embed the PDF with insert_reference: it can show chosen pages." : ""}`);
  const picture = await readyPicture(bytes);
  signal.throwIfAborted();
  const assetId = await storePicture(ask.artifactId, clerkId, picture, ask.alt);
  return {
    assetId,
    src: `/api/spectra/assets/content?assetId=${encodeURIComponent(assetId)}`,
    mediaType: picture.mediaType,
    sha256: createHash("sha256").update(picture.bytes).digest("hex"),
    name: `${read.name.replace(/\.[a-z0-9]{1,5}$/i, "").slice(0, 100) || "picture"}.${picture.mediaType === "image/jpeg" ? "jpg" : "png"}`,
    width: picture.width,
    height: picture.height,
    ...pictureSize(picture.width, picture.height),
    ...(read.web ? { web: read.web } : {}),
    ...(await smallLook(picture.bytes)),
  };
}
