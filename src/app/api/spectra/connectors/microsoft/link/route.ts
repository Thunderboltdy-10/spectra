import { createImportedArtifact } from "@/lib/connectors/create-imported";
import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { convexMutation } from "@/lib/convex-server";
import { graphRemoteError, kindOfName, type DriveItem } from "@/lib/connectors/microsoft/api";
import { readOneDriveFile, seedMicrosoftLink } from "@/lib/connectors/microsoft/jobs";
import { ownMicrosoftConnection } from "@/lib/connectors/microsoft/owned";
import { alreadyLinked, discardWork, existingLink, priorLink, unlink } from "@/lib/connectors/link-guard";

/*
 * Bringing OneDrive files in (03, "Microsoft"). `import`: Word, Excel and
 * PowerPoint files the person picked in OneDrive's picker each become a
 * Spectra work of the same kind, synced (or copied, with `copy`). `folder`:
 * a OneDrive folder's Office files come in together inside a Library folder
 * that counts as a synced folder. Each link starts from a base both sides
 * agree on, and its first sync fills in what only the kept file can show.
 */

export const runtime = "nodejs";
export const maxDuration = 120;

type Body = { mode?: "import" | "folder"; copy?: boolean; connectionId?: string; itemIds?: unknown; itemId?: string; parentNodeId?: string };

const itemIdOf = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9!._-]{4,200}$/.test(value)) throw new Error("REMOTE_INVALID: Pick a OneDrive file.");
  return value;
};

const LABEL = { onedrive_docx: "Word document", onedrive_xlsx: "Excel workbook", onedrive_pptx: "PowerPoint deck" } as const;

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const body = (await request.json().catch(() => ({}))) as Body;
    const { connection, client } = await ownMicrosoftConnection(body.connectionId);

    const bringIn = async (file: DriveItem, parentNodeId: string | undefined, copy: boolean, sourceMountId?: string) => {
      if (!copy) {
        const { reuse } = await priorLink({ connectionId: connection._id, externalId: file.id });
        if (reuse) return { workId: reuse.workId, bindingId: reuse.bindingId, reused: true };
      }
      const read = await readOneDriveFile(client, file);
      const created = await createImportedArtifact({
        blueprintKey: read.blueprintKey,
        title: read.title.slice(0, 300),
        content: read.content,
        tags: copy ? ["onedrive", "copied"] : ["onedrive"],
        source: "manual",
        contextSummary: copy ? `Copied from a ${LABEL[read.kind]} in OneDrive.` : `Synced with a ${LABEL[read.kind]} in OneDrive.`,
        ...(parentNodeId ? { parentNodeId } : {}),
      });
      if (copy) return { workId: created.artifactId };
      let bindingId: string;
      try {
        bindingId = await convexMutation<Record<string, unknown>, string>("cloudConnections:link", {
          workId: created.artifactId, connectionId: connection._id, kind: read.kind, externalId: file.id,
          externalTitle: file.name, ...(file.webUrl ? { externalUrl: file.webUrl } : {}),
          ...(sourceMountId ? { sourceMountId } : {}),
        });
      } catch (error) {
        await discardWork(created.artifactId);
        const winner = alreadyLinked(error) ? await existingLink({ connectionId: connection._id, externalId: file.id }) : null;
        if (winner) return { workId: winner.workId, bindingId: winner.bindingId, reused: true };
        throw error;
      }
      try {
        await seedMicrosoftLink({ bindingId, file, base: read.base, hash: read.hash, pull: true });
      } catch (error) {
        await unlink(bindingId);
        await discardWork(created.artifactId);
        throw error;
      }
      await convexMutation("cloudConnections:syncNow", { workId: created.artifactId }).catch(() => undefined);
      return { workId: created.artifactId, bindingId };
    };
    const parentNodeId = typeof body.parentNodeId === "string" && body.parentNodeId ? body.parentNodeId : undefined;
    const copy = body.copy === true;

    if (body.mode === "import") {
      const ids = (Array.isArray(body.itemIds) ? body.itemIds : [body.itemId]).slice(0, 25).map(itemIdOf);
      const results = [];
      let skipped = 0;
      for (const id of ids) {
        try {
          const file = await client.item(id).catch(graphRemoteError);
          if (!kindOfName(file.name)) {
            skipped += 1;
            continue;
          }
          results.push(await bringIn(file, parentNodeId, copy));
        } catch (error) {
          // One file that can't come in never stops the rest; a single pick says why.
          if (ids.length === 1) throw error;
          skipped += 1;
        }
      }
      // One pick answers as the other providers do: the work it became.
      return NextResponse.json({ ok: true, added: results.length, skipped, works: results, workId: results[0]?.workId, reused: results[0]?.reused });
    }

    if (body.mode === "folder") {
      const folder = await client.item(itemIdOf(body.itemId)).catch(graphRemoteError);
      if (!folder.folder) throw new Error("REMOTE_INVALID: Pick a OneDrive folder.");
      const inside = (await client.children(folder.id)).filter((child) => !child.folder && kindOfName(child.name));
      if (!inside.length) return NextResponse.json({ ok: true, added: 0, folderNodeId: null });
      const name = (folder.name || "OneDrive folder").slice(0, 200);
      const made = copy
        ? { ...(await convexMutation<Record<string, unknown>, { nodeId: string }>("orgTree:createFolder", { name, parentId: parentNodeId ?? null })), sourceMountId: undefined }
        : await convexMutation<Record<string, unknown>, { rootNodeId: string; sourceMountId: string }>("sourceMounts:begin", {
          connectionId: connection._id, provider: "microsoft", rootExternalId: folder.id, title: name, followsNew: true,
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

    throw new Error("CONNECTOR_REQUEST_INVALID");
  }, request);
}
