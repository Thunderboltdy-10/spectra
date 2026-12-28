import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { convexMutation } from "@/lib/convex-server";
import { GOOGLE_MIME, liveFile, type GoogleKind } from "@/lib/connectors/google/api";
import { bringInGoogle, drivePort, linkGoogleFile } from "@/lib/connectors/google/bring-in";
import { emptyBase, seedGoogleLink } from "@/lib/connectors/google/jobs";
import { ownGoogleConnection } from "@/lib/connectors/google/owned";
import { priorLink, unlink } from "@/lib/connectors/link-guard";
import { continueFolderImport, recordWalkFailure, startFolderImport } from "@/lib/connectors/folder-import";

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

const MIME: Record<GoogleKind, string> = { google_doc: GOOGLE_MIME.doc, google_sheet: GOOGLE_MIME.sheet, google_slides: GOOGLE_MIME.slides };

const fileIdOf = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,200}$/.test(value)) throw new Error("REMOTE_INVALID: Pick a Google file.");
  return value;
};

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const body = (await request.json().catch(() => ({}))) as Body;
    // A synced folder's next round whose account can't be reached counts as a failed round, so it backs off.
    const continuing = body.mode === "folder" && typeof body.sourceMountId === "string" && body.sourceMountId ? body.sourceMountId : null;
    const { connection, client } = await ownGoogleConnection(body.connectionId).catch(async (error: unknown) => {
      if (continuing) await recordWalkFailure(continuing, error);
      throw error;
    });

    const parentNodeId = typeof body.parentNodeId === "string" && body.parentNodeId ? body.parentNodeId : undefined;

    if (body.mode === "import") {
      const file = await liveFile(client, fileIdOf(body.fileId));
      return NextResponse.json({ ok: true, ...(await bringInGoogle({ connection, client }, file, { parentNodeId, copy: body.copy === true })) });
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
          port: (marks) => drivePort({ connection, client }, { copy, sourceMountId, marks }),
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
        bindingId = await linkGoogleFile({ workId: body.workId, connectionId: connection._id, kind, file });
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
