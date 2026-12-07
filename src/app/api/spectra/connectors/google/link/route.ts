import { createHash } from "crypto";
import { createImportedArtifact } from "@/lib/connectors/create-imported";
import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { GOOGLE_MIME, kindOfMime, liveFile, type DriveFile, type GoogleKind } from "@/lib/connectors/google/api";
import { emptyBase, readGoogleFile, seedGoogleLink } from "@/lib/connectors/google/jobs";
import { ownGoogleConnection } from "@/lib/connectors/google/owned";
import { alreadyLinked, discardWork, existingLink, priorLink, unlink } from "@/lib/connectors/link-guard";
import { continueFolderImport, recordWalkFailure, startFolderImport } from "@/lib/connectors/folder-import";
import type { WalkPort } from "@/lib/connectors/folder-walk";
import { importResource, mediaTypeFromName } from "@/lib/import-resource-server";

/*
 * Making a Google link. `import`: a file the student picked becomes a new
 * Spectra work of the same kind, linked. `export`: a new Google file is made
 * for a Spectra work, linked, and the first sync fills it. Either way the link
 * starts from a base both sides agree on, so nothing is doubled. A repeated
 * request reuses the link it made; a step that fails undoes the ones before it.
 */

export const runtime = "nodejs";
export const maxDuration = 120;

type Body = {
  mode?: "import" | "export" | "folder";
  /** Copy instead of Sync: Spectra's own work, linked to nothing. */
  copy?: boolean;
  connectionId?: string;
  fileId?: string;
  workId?: string;
  kind?: GoogleKind;
  title?: string;
  parentNodeId?: string;
  /** The next round of a folder walk: a synced folder's, or a copy's carried walk. */
  sourceMountId?: string;
  walk?: string;
  /** Switching a source to this account: the folder picked fills that source's Library folder. */
  joinSourceId?: string;
};

/** A Drive shortcut points at a file elsewhere: the file itself comes in where it lives, if at all. */
const GOOGLE_SHORTCUT = "application/vnd.google-apps.shortcut";

const MIME: Record<GoogleKind, string> = { google_doc: GOOGLE_MIME.doc, google_sheet: GOOGLE_MIME.sheet, google_slides: GOOGLE_MIME.slides };
const LABEL: Record<GoogleKind, string> = { google_doc: "Google Doc", google_sheet: "Google Sheet", google_slides: "Google Slides deck" };

const fileIdOf = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,200}$/.test(value)) throw new Error("REMOTE_INVALID: Pick a Google file.");
  return value;
};

async function link(input: { workId: string; connectionId: string; kind: GoogleKind; file: DriveFile; sourceMountId?: string; print?: string }) {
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

const bytesPrint = (bytes: ArrayBuffer | Uint8Array) => createHash("sha256").update(new Uint8Array(bytes)).digest("hex");

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const body = (await request.json().catch(() => ({}))) as Body;
    // A synced folder's next round whose account can't be reached counts as a failed round, so it backs off.
    const continuing = body.mode === "folder" && typeof body.sourceMountId === "string" && body.sourceMountId ? body.sourceMountId : null;
    const { connection, client } = await ownGoogleConnection(body.connectionId).catch(async (error: unknown) => {
      if (continuing) await recordWalkFailure(continuing, error);
      throw error;
    });

    /**
     * One Google file into the Library. Sync links it; Copy (`copy`) makes
     * Spectra's own work from it and links nothing, so it can be copied again
     * even while another work syncs with it.
     */
    const bringIn = async (file: DriveFile, parentNodeId: string | undefined, copy: boolean, sourceMountId?: string) => {
      if (!copy) {
        const { reuse } = await priorLink({ connectionId: connection._id, externalId: file.id });
        if (reuse) return { workId: reuse.workId, bindingId: reuse.bindingId, reused: true };
      }
      const kind = kindOfMime(file.mimeType);
      if (!kind) throw new Error("REMOTE_INVALID: Pick a Google Doc, Sheet or Slides deck.");
      const read = await readGoogleFile(client, connection._id, kind, file);
      const print = contentPrint(read.base);
      // A source switched to this account already has this file as a work (by what it holds, or its name where it lands): it links to that one.
      if (!copy && sourceMountId) {
        const same = await convexQuery<Record<string, unknown>, { match: string; workId: string } | null>("sources:sameFile", {
          provider: "google", sourceMountId, title: (file.name || "Untitled").slice(0, 300), want: "work", blueprint: read.blueprintKey,
          sha256: print, ...(parentNodeId ? { parentNodeId } : {}),
        }).catch(() => null);
        if (same?.match === "link") {
          const bindingId = await link({ workId: same.workId, connectionId: connection._id, kind, file, sourceMountId, print });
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
      });
      if (copy) return { workId: created.artifactId };
      let bindingId: string;
      try {
        bindingId = await link({ workId: created.artifactId, connectionId: connection._id, kind, file, print, ...(sourceMountId ? { sourceMountId } : {}) });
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
    };
    const parentNodeId = typeof body.parentNodeId === "string" && body.parentNodeId ? body.parentNodeId : undefined;

    if (body.mode === "import") {
      const file = await liveFile(client, fileIdOf(body.fileId));
      return NextResponse.json({ ok: true, ...(await bringIn(file, parentNodeId, body.copy === true)) });
    }

    /*
     * A Drive folder (docs/workspace/10-sequence.md, the folder-pick
     * experiment's "no" branch), whole: its sub-folders, its Docs, Sheets and
     * Slides each synced on its own, and its PDFs and pictures as they are
     * (folder-walk.ts), inside a Library folder of the same name that counts
     * as a synced folder (`sourceMounts`). With only the drive.file
     * permission Drive shows what was shared with Spectra, which may be less.
     * The first request makes the folder and the walk; each request with
     * `sourceMountId` (or a copy's `walk`) is one more round.
     */
    if (body.mode === "folder") {
      const copy = body.copy === true || (body.mode === "folder" && !continuing && typeof body.walk === "string");
      const sourceMountId = typeof body.sourceMountId === "string" && body.sourceMountId ? body.sourceMountId : undefined;
      if (sourceMountId || typeof body.walk === "string") {
        const round = await continueFolderImport({
          sourceMountId, walk: body.walk,
          port: (): WalkPort => {
            const seen = new Map<string, DriveFile>();
            return {
              list: async (id) => {
                const { items } = await client.allChildren(id);
                return items.filter((file) => !file.trashed && file.mimeType !== GOOGLE_SHORTCUT).map((file) => {
                  seen.set(file.id, file);
                  return { id: file.id, name: file.name, folder: file.mimeType === GOOGLE_MIME.folder, size: file.size ? Number(file.size) : undefined, mimeType: file.mimeType };
                });
              },
              isWork: (child) => Boolean(kindOfMime(seen.get(child.id)?.mimeType ?? "")),
              makeFolder: async (child, parentNodeId) => sourceMountId
                ? (await convexMutation<Record<string, unknown>, { nodeId: string | null }>("sourceMounts:folderFor", {
                  sourceMountId, externalId: child.id, title: child.name, parentExternalId: child.parentId,
                })).nodeId
                : (await convexMutation<Record<string, unknown>, { nodeId: string }>("orgTree:createFolder", { name: child.name.slice(0, 200), parentId: parentNodeId })).nodeId,
              bring: async (child, as, parentNodeId) => {
                const file = seen.get(child.id);
                if (!file) throw new Error("REMOTE_GONE");
                if (as === "work") {
                  await bringIn(file, parentNodeId, copy, sourceMountId);
                  return;
                }
                const bytes = await client.download(file.id);
                const sha256 = bytesPrint(bytes);
                const remember = (workId: string) => convexMutation("sourceMounts:rememberResource", {
                  sourceMountId, externalId: file.id, workId, sha256, size: bytes.byteLength, ...(file.version ? { version: file.version } : {}),
                });
                // A PDF or picture this source already has (a switch of account), by its bytes or its name where it lands.
                if (sourceMountId) {
                  const same = await convexQuery<Record<string, unknown>, { match: string; workId: string } | null>("sources:sameFile", {
                    provider: "google", sourceMountId, parentNodeId, title: file.name.replace(/\.[^.]+$/, "").trim(), want: "resource", sha256,
                  }).catch(() => null);
                  if (same?.match === "resource") {
                    await remember(same.workId);
                    return;
                  }
                }
                const made = await importResource({ name: file.name, bytes: Buffer.from(bytes), mimeType: file.mimeType || mediaTypeFromName(file.name), parentNodeId });
                if (sourceMountId) await remember(made.artifactId);
              },
            };
          },
        });
        return NextResponse.json({ ok: true, ...round, sourceMountId: sourceMountId ?? null });
      }
      const folder = await liveFile(client, fileIdOf(body.fileId));
      if (folder.mimeType !== GOOGLE_MIME.folder) throw new Error("REMOTE_INVALID: Pick a Drive folder.");
      const started = await startFolderImport({
        connectionId: connection._id, provider: "google", folder: { id: folder.id, name: folder.name }, copy, parentNodeId,
        ...(typeof body.joinSourceId === "string" && body.joinSourceId ? { joinSourceId: body.joinSourceId } : {}),
      });
      return NextResponse.json({ ok: true, added: 0, ...started });
    }

    if (body.mode === "export") {
      if (typeof body.workId !== "string" || !body.workId) throw new Error("WORK_NOT_FOUND");
      const kind = body.kind;
      if (kind !== "google_doc" && kind !== "google_sheet" && kind !== "google_slides") throw new Error("CONNECTOR_REQUEST_INVALID");
      const title = (typeof body.title === "string" ? body.title.trim() : "").slice(0, 1_000) || "Untitled";
      const { reuse, cleared } = await priorLink({ connectionId: connection._id, workId: body.workId });
      if (reuse && reuse.connectionId !== connection._id) throw new Error("ALREADY_LINKED: This work is already linked to a Google file in another account.");
      if (reuse) return NextResponse.json({ ok: true, bindingId: reuse.bindingId, url: reuse.externalUrl, reused: true });
      // A file an earlier export made and never filled: it goes with its half-made link.
      if (cleared && !cleared.seeded && cleared.connectionId === connection._id)
        await client.trashFile(cleared.externalId).catch(() => undefined);
      const file = await client.createFile(title, MIME[kind]);
      let bindingId: string;
      try {
        bindingId = await link({ workId: body.workId, connectionId: connection._id, kind, file });
      } catch (error) {
        // The file was only made for this link: don't leave an empty one behind.
        await client.trashFile(file.id).catch(() => undefined);
        throw error;
      }
      const empty = emptyBase(kind, title);
      try {
        await seedGoogleLink({ bindingId, file, base: empty.base, hash: empty.hash });
      } catch (error) {
        await unlink(bindingId);
        await client.trashFile(file.id).catch(() => undefined);
        throw error;
      }
      // The first sync writes the work into the new file.
      await convexMutation("cloudConnections:syncNow", { workId: body.workId });
      return NextResponse.json({ ok: true, bindingId, url: file.webViewLink });
    }

    throw new Error("CONNECTOR_REQUEST_INVALID");
  }, request);
}
