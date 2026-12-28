import "server-only";

import { createHash } from "crypto";
import { convexMutation } from "@/lib/convex-server";
import { createImportedArtifact, dateOf } from "../create-imported";
import type { WalkPort } from "../folder-walk";
import { alreadyLinked, discardWork, existingLink, priorLink, unlink } from "../link-guard";
import { bringResource, sameFile, walkFolder } from "../same-file";
import { GOOGLE_MIME, kindOfMime, type DriveFile, type GoogleClient, type GoogleConnection, type GoogleKind } from "./api";
import { driveMark, readGoogleFile, seedGoogleLink } from "./jobs";

/*
 * Google files into Spectra, for a pick or a folder's walk, asked by the
 * person's page or by the server as them (walk-job.ts).
 */

/** A Drive shortcut points at a file elsewhere: the file itself comes in where it lives, if at all. */
const GOOGLE_SHORTCUT = "application/vnd.google-apps.shortcut";
const LABEL: Record<GoogleKind, string> = { google_doc: "Google Doc", google_sheet: "Google Sheet", google_slides: "Google Slides deck" };

export function linkGoogleFile(input: { workId: string; connectionId: string; kind: GoogleKind; file: DriveFile; sourceMountId?: string; print?: string }) {
  return convexMutation<Record<string, unknown>, string>("cloudConnections:link", {
    workId: input.workId, connectionId: input.connectionId, kind: input.kind, externalId: input.file.id,
    externalTitle: input.file.name, ...(input.file.webViewLink ? { externalUrl: input.file.webViewLink } : {}),
    ...(input.sourceMountId ? { sourceMountId: input.sourceMountId } : {}),
    ...(input.print ? { sha256: input.print } : {}),
  });
}

/**
 * A Google Doc, Sheet or Slides deck has no bytes of its own: what it holds,
 * read the way Spectra reads it and without its name, stands in for them. The
 * same file in another Google account (a source switched account) is found by
 * it, as a OneDrive file is by its bytes.
 */
const contentPrint = (base: unknown) =>
  createHash("sha256").update(`spectra-google-content:${JSON.stringify({ ...(base as Record<string, unknown>), title: "" })}`).digest("hex");

/**
 * One Google file into the Library. Sync links it; Copy (`copy`) makes
 * Spectra's own work from it and links nothing, so it can be copied again
 * even while another work syncs with it.
 */
export async function bringInGoogle(
  { connection, client }: { connection: GoogleConnection; client: GoogleClient },
  file: DriveFile,
  options: { parentNodeId?: string; copy: boolean; sourceMountId?: string },
): Promise<{ workId: string; bindingId?: string; reused?: boolean }> {
  const { parentNodeId, copy, sourceMountId } = options;
  const kind = kindOfMime(file.mimeType);
  if (!kind) throw new Error("REMOTE_INVALID: Pick a Google Doc, Sheet or Slides deck.");
  if (!copy) {
    const { reuse } = await priorLink({ connectionId: connection._id, externalId: file.id });
    if (reuse) return { workId: reuse.workId, bindingId: reuse.bindingId, reused: true };
  }
  const read = await readGoogleFile(client, connection._id, kind, file);
  const print = contentPrint(read.base);
  // A source switched to this account already has this file as a work (by what it holds, or its name where it lands): it links to that one.
  if (!copy && sourceMountId) {
    const same = await sameFile({
      provider: "google", sourceMountId, title: (file.name || "Untitled").slice(0, 300), want: "work", blueprint: read.blueprintKey,
      sha256: print, ...(parentNodeId ? { parentNodeId } : {}),
    });
    if (same?.match === "link") {
      const bindingId = await linkGoogleFile({ workId: same.workId, connectionId: connection._id, kind, file, sourceMountId, print });
      try {
        await seedGoogleLink({ bindingId, file, base: read.base, hash: read.hash });
      } catch (error) {
        await unlink(bindingId);
        throw error;
      }
      return { workId: same.workId, bindingId, reused: true };
    }
  }
  const created = await createImportedArtifact({
    blueprintKey: read.blueprintKey,
    title: (file.name || "Untitled").slice(0, 300),
    content: read.content,
    tags: copy ? ["google", "copied"] : ["google"],
    source: "manual",
    contextSummary: copy ? `Copied from a ${LABEL[kind]}.` : `Imported from a ${LABEL[kind]} the student linked.`,
    ...(parentNodeId ? { parentNodeId } : {}),
    modifiedAt: dateOf(file.modifiedTime),
  });
  if (copy) return { workId: created.artifactId };
  let bindingId: string;
  try {
    bindingId = await linkGoogleFile({ workId: created.artifactId, connectionId: connection._id, kind, file, print, ...(sourceMountId ? { sourceMountId } : {}) });
  } catch (error) {
    await discardWork(created.artifactId);
    // Another request linked this file first: its work is the one.
    const winner = alreadyLinked(error) ? await existingLink({ connectionId: connection._id, externalId: file.id }) : null;
    if (winner) return { workId: winner.workId, bindingId: winner.bindingId, reused: true };
    throw error;
  }
  try {
    await seedGoogleLink({ bindingId, file, base: read.base, hash: read.hash });
  } catch (error) {
    await unlink(bindingId);
    await discardWork(created.artifactId);
    throw error;
  }
  return { workId: created.artifactId, bindingId };
}

/** A Drive folder's walk: how it lists, makes folders and brings files in. `marks`: what each PDF or picture already in held. */
export function drivePort(
  owner: { connection: GoogleConnection; client: GoogleClient },
  options: { copy: boolean; sourceMountId?: string; marks?: Readonly<Record<string, string>> },
): WalkPort {
  const { copy, sourceMountId, marks = {} } = options;
  const seen = new Map<string, DriveFile>();
  return {
    list: async (id) => {
      const { items } = await owner.client.allChildren(id);
      return items.filter((file) => !file.trashed && file.mimeType !== GOOGLE_SHORTCUT).map((file) => {
        seen.set(file.id, file);
        return { id: file.id, name: file.name, folder: file.mimeType === GOOGLE_MIME.folder, size: file.size ? Number(file.size) : undefined, mimeType: file.mimeType };
      });
    },
    isWork: (child) => Boolean(kindOfMime(seen.get(child.id)?.mimeType ?? "")),
    changed: (child) => {
      const mark = marks[child.id];
      const file = seen.get(child.id);
      // One brought in before checksums were kept holds Drive's version number.
      return mark !== undefined && file !== undefined && mark !== file.md5Checksum && mark !== file.version;
    },
    makeFolder: (child, parentNodeId) => walkFolder(sourceMountId, child, parentNodeId),
    bring: async (child, as, parentNodeId) => {
      const file = seen.get(child.id);
      if (!file) throw new Error("REMOTE_GONE");
      if (as === "work") {
        await bringInGoogle(owner, file, { parentNodeId, copy, sourceMountId });
        return;
      }
      await bringResource({
        provider: "google", file, mark: driveMark(file), modifiedAt: dateOf(file.modifiedTime), parentNodeId, sourceMountId, known: marks[file.id] !== undefined,
        download: () => owner.client.download(file.id),
      });
    },
  };
}
