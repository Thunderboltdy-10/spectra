import { createImportedArtifact } from "@/lib/connectors/create-imported";
import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { convexMutation } from "@/lib/convex-server";
import { GOOGLE_MIME, kindOfMime, liveFile, type DriveFile, type GoogleKind } from "@/lib/connectors/google/api";
import { emptyBase, readGoogleFile, seedGoogleLink } from "@/lib/connectors/google/jobs";
import { ownGoogleConnection } from "@/lib/connectors/google/owned";
import { alreadyLinked, discardWork, existingLink, priorLink, unlink } from "@/lib/connectors/link-guard";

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
};

const MIME: Record<GoogleKind, string> = { google_doc: GOOGLE_MIME.doc, google_sheet: GOOGLE_MIME.sheet, google_slides: GOOGLE_MIME.slides };
const LABEL: Record<GoogleKind, string> = { google_doc: "Google Doc", google_sheet: "Google Sheet", google_slides: "Google Slides deck" };

const fileIdOf = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,200}$/.test(value)) throw new Error("REMOTE_INVALID: Pick a Google file.");
  return value;
};

async function link(input: { workId: string; connectionId: string; kind: GoogleKind; file: DriveFile; sourceMountId?: string }) {
  return convexMutation<Record<string, unknown>, string>("cloudConnections:link", {
    workId: input.workId, connectionId: input.connectionId, kind: input.kind, externalId: input.file.id,
    externalTitle: input.file.name, ...(input.file.webViewLink ? { externalUrl: input.file.webViewLink } : {}),
    ...(input.sourceMountId ? { sourceMountId: input.sourceMountId } : {}),
  });
}

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const body = (await request.json().catch(() => ({}))) as Body;
    const { connection, client } = await ownGoogleConnection(body.connectionId);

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
        bindingId = await link({ workId: created.artifactId, connectionId: connection._id, kind, file, ...(sourceMountId ? { sourceMountId } : {}) });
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
     * experiment's "no" branch): its Docs, Sheets and Slides come in once,
     * each synced on its own, inside a Library folder of the same name that
     * counts as a synced folder (`sourceMounts`, not following new files: the
     * drive.file permission can't see files added in Drive later). A Copy
     * makes a plain folder.
     */
    if (body.mode === "folder") {
      const folder = await liveFile(client, fileIdOf(body.fileId));
      if (folder.mimeType !== GOOGLE_MIME.folder) throw new Error("REMOTE_INVALID: Pick a Drive folder.");
      const inside = (await client.children(folder.id)).filter((child) => kindOfMime(child.mimeType));
      if (!inside.length) return NextResponse.json({ ok: true, added: 0, folderNodeId: null });
      const copy = body.copy === true;
      const name = (folder.name || "Drive folder").slice(0, 200);
      const made = copy
        ? { ...(await convexMutation<Record<string, unknown>, { nodeId: string }>("orgTree:createFolder", { name, parentId: parentNodeId ?? null })), sourceMountId: undefined }
        : await convexMutation<Record<string, unknown>, { rootNodeId: string; sourceMountId: string }>("sourceMounts:begin", {
          connectionId: connection._id, provider: "google", rootExternalId: folder.id, title: name, followsNew: false,
          ...(parentNodeId ? { parentNodeId } : {}),
        }).then((begun) => ({ nodeId: begun.rootNodeId, sourceMountId: begun.sourceMountId }));
      let added = 0;
      for (const child of inside.slice(0, 50)) {
        try {
          await bringIn(child, made.nodeId, copy, made.sourceMountId);
          added += 1;
        } catch {
          // One file that can't come in never stops the rest.
        }
      }
      return NextResponse.json({ ok: true, added, folderNodeId: made.nodeId, skipped: inside.length - added });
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
