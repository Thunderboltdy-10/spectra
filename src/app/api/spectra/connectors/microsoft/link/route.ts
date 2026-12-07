import { createImportedArtifact } from "@/lib/connectors/create-imported";
import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { createHash } from "crypto";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { graphRemoteError, kindOfName, oneDriveIdentity, oneDriveKeys, type DriveItem } from "@/lib/connectors/microsoft/api";
import { readOneDriveFile, seedMicrosoftLink } from "@/lib/connectors/microsoft/jobs";
import { ownMicrosoftConnection } from "@/lib/connectors/microsoft/owned";
import { alreadyLinked, discardWork, existingLink, priorLink, unlink } from "@/lib/connectors/link-guard";
import { continueFolderImport, recordWalkFailure, startFolderImport } from "@/lib/connectors/folder-import";
import type { WalkPort } from "@/lib/connectors/folder-walk";
import { importResource, mediaTypeFromName } from "@/lib/import-resource-server";

/*
 * Bringing OneDrive files in (03, "Microsoft"). `import`: Word, Excel and
 * PowerPoint files the person picked in OneDrive's picker each become a
 * Spectra work of the same kind, synced (or copied, with `copy`). `folder`:
 * a OneDrive folder comes in whole, sub-folders and PDFs and pictures
 * included, inside a Library folder that counts as a synced folder. Each link
 * starts from a base both sides agree on, and its first sync fills in what
 * only the kept file can show.
 */

export const runtime = "nodejs";
export const maxDuration = 120;

type Body = {
  mode?: "import" | "folder" | "switch";
  /** `switch`: the source to sync through this account, found in its OneDrive by name and place. */
  sourceId?: string; copy?: boolean; connectionId?: string; itemIds?: unknown; itemId?: string; parentNodeId?: string;
  /** The next round of a folder walk: a synced folder's, or a copy's carried walk. */
  sourceMountId?: string; walk?: string;
  /** Switching a source to this account: the folder picked fills that source's Library folder. */
  joinSourceId?: string;
  /** Bring picked files in even when Spectra already has them elsewhere. */
  force?: boolean;
};

/** What Spectra already has of a file (convex/sourcesShared.ts `findSameFile`). */
type SameFile =
  | { match: "link" | "computer" | "resource"; workId: string }
  | { match: "elsewhere"; workId: string; title: string; placeName?: string }
  | null;

const sameFile = (args: Record<string, unknown>) =>
  convexQuery<Record<string, unknown>, SameFile>("sources:sameFile", args).catch(() => null);

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

const itemIdOf = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9!._-]{4,200}$/.test(value)) throw new Error("REMOTE_INVALID: Pick a OneDrive file.");
  return value;
};

const LABEL = { onedrive_docx: "Word document", onedrive_xlsx: "Excel workbook", onedrive_pptx: "PowerPoint deck" } as const;

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const body = (await request.json().catch(() => ({}))) as Body;
    // A synced folder's next round whose account can't be reached counts as a failed round, so it backs off.
    const continuing = body.mode === "folder" && typeof body.sourceMountId === "string" && body.sourceMountId ? body.sourceMountId : null;
    const { connection, client } = await ownMicrosoftConnection(body.connectionId).catch(async (error: unknown) => {
      if (continuing) await recordWalkFailure(continuing, error);
      throw error;
    });

    /**
     * One OneDrive file into Spectra. The same file already there (sources):
     * in this source as a work that can take the link, it links to it, keeping
     * its history and place; in this source through a computer, it stays with
     * that route; elsewhere, a pick says so instead of bringing a second copy.
     */
    const bringIn = async (
      file: DriveItem, parentNodeId: string | undefined, copy: boolean, sourceMountId?: string, options: { ask?: boolean } = {},
    ): Promise<{ workId: string; bindingId?: string; reused?: boolean; matched?: boolean; throughComputer?: boolean; alreadyIn?: { title: string; place: string | null } }> => {
      if (!copy) {
        const { reuse } = await priorLink({ connectionId: connection._id, externalId: file.id });
        if (reuse) return { workId: reuse.workId, bindingId: reuse.bindingId, reused: true };
      }
      const read = await readOneDriveFile(client, file);
      if (!copy) {
        const same = await sameFile({
          provider: "microsoft", title: read.title, sha256: read.sha256, want: "work", blueprint: read.blueprintKey,
          ...(sourceMountId ? { sourceMountId } : {}), ...(parentNodeId ? { parentNodeId } : {}),
        });
        if (same?.match === "link") {
          const bindingId = await convexMutation<Record<string, unknown>, string>("cloudConnections:link", {
            workId: same.workId, connectionId: connection._id, kind: read.kind, externalId: file.id,
            externalTitle: file.name, ...(file.webUrl ? { externalUrl: file.webUrl } : {}),
            ...(sourceMountId ? { sourceMountId } : {}), sha256: read.sha256, size: read.size,
          });
          try {
            await seedMicrosoftLink({ bindingId, file, base: read.base, hash: read.hash, pull: true });
          } catch (error) {
            await unlink(bindingId);
            throw error;
          }
          await convexMutation("cloudConnections:syncNow", { workId: same.workId }).catch(() => undefined);
          return { workId: same.workId, bindingId, reused: true, matched: true };
        }
        if (same?.match === "computer") return { workId: same.workId, reused: true, throughComputer: true };
        if (same?.match === "elsewhere" && options.ask) return { workId: same.workId, alreadyIn: { title: same.title, place: same.placeName ?? null } };
      }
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
          ...(sourceMountId ? { sourceMountId } : {}), sha256: read.sha256, size: read.size,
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
    const copy = body.copy === true || (body.mode === "folder" && !continuing && typeof body.walk === "string");

    if (body.mode === "import") {
      const ids = (Array.isArray(body.itemIds) ? body.itemIds : [body.itemId]).slice(0, 25).map(itemIdOf);
      const results = [];
      const already: { name: string; workId: string; title: string; place: string | null }[] = [];
      let skipped = 0;
      for (const id of ids) {
        try {
          const file = await client.item(id).catch(graphRemoteError);
          if (!kindOfName(file.name)) {
            skipped += 1;
            continue;
          }
          const brought = await bringIn(file, parentNodeId, copy, undefined, { ask: body.force !== true });
          if (brought.alreadyIn) already.push({ name: file.name, workId: brought.workId, ...brought.alreadyIn });
          else results.push(brought);
        } catch (error) {
          // One file that can't come in never stops the rest; a single pick says why.
          if (ids.length === 1) throw error;
          skipped += 1;
        }
      }
      // One pick answers as the other providers do: the work it became. What Spectra had already is listed, not brought twice.
      return NextResponse.json({ ok: true, added: results.length, skipped, works: results, workId: results[0]?.workId, reused: results[0]?.reused, already });
    }

    /*
     * A source synced through this account instead, in place (sources and
     * routes): a computer's OneDrive folder, or a folder another account
     * synced. Its folder is found in this OneDrive by name and by where it is
     * in its drive, then walked as a route of the same source, so every file
     * finds the work it already is (by its bytes, else its name) and keeps its
     * history and place. Not found: nothing changes, and the answer says so.
     */
    if (body.mode === "switch") {
      if (typeof body.sourceId !== "string" || !body.sourceId) throw new Error("CONNECTOR_REQUEST_INVALID");
      const place = await convexQuery<Record<string, unknown>, {
        title: string; names: string[]; placeKey?: string; driveKey?: string; connections: string[];
      } | null>("sources:placeOf", { sourceId: body.sourceId });
      if (!place) throw new Error("SOURCE_NOT_FOUND: That synced folder is gone.");
      const drive = await client.drive().catch(() => undefined);
      // The same drive (a computer's folder): its keys say so. Another account: the same path, else the one folder of that name.
      const sameDrive = Boolean(place.driveKey && drive && oneDriveIdentity(drive));
      const candidates: DriveItem[] = [];
      for (const name of place.names) {
        const hits = await client.searchItems(name).catch(() => [] as DriveItem[]);
        for (const hit of hits) {
          if (!hit.folder || hit.name.trim().toLowerCase() !== name.toLowerCase() || candidates.some((known) => known.id === hit.id)) continue;
          candidates.push(hit.parentReference?.path ? hit : await client.item(hit.id).catch(() => hit));
        }
      }
      const byDrive = sameDrive ? candidates.find((item) => oneDriveKeys(item, drive, digest).driveKey === place.driveKey) : undefined;
      const byPath = place.placeKey ? candidates.find((item) => oneDriveKeys(item, drive, digest).placeKey === place.placeKey) : undefined;
      const found = byDrive ?? (sameDrive ? undefined : byPath ?? (candidates.length === 1 && !place.driveKey ? candidates[0] : undefined));
      if (!found) return NextResponse.json({ ok: true, found: false, title: place.title });
      const started = await startFolderImport({
        connectionId: connection._id, provider: "microsoft", folder: { id: found.id, name: found.name }, copy: false,
        ...oneDriveKeys(found, drive, digest), joinSourceId: body.sourceId,
      });
      return NextResponse.json({ ok: true, found: true, title: place.title, ...started });
    }

    /*
     * A OneDrive folder, whole: sub-folders, Office files that sync, PDFs and
     * pictures as they are (folder-walk.ts). The first request makes the
     * Library folder and the walk and answers at once; each request with
     * `sourceMountId` (or a copy's `walk`) is one more round.
     */
    if (body.mode === "folder") {
      const sourceMountId = typeof body.sourceMountId === "string" && body.sourceMountId ? body.sourceMountId : undefined;
      if (sourceMountId || typeof body.walk === "string") {
        const round = await continueFolderImport({
          sourceMountId, walk: body.walk,
          port: (): WalkPort => {
            const seen = new Map<string, DriveItem>();
            return {
              list: async (id) => {
                const { items } = await client.allChildren(id).catch(graphRemoteError);
                return items.filter((item) => !item.deleted).map((item) => {
                  seen.set(item.id, item);
                  return { id: item.id, name: item.name, folder: Boolean(item.folder), size: item.size, mimeType: item.file?.mimeType };
                });
              },
              isWork: (child) => Boolean(kindOfName(child.name)),
              makeFolder: async (child, parentNodeId) => sourceMountId
                ? (await convexMutation<Record<string, unknown>, { nodeId: string | null }>("sourceMounts:folderFor", {
                  sourceMountId, externalId: child.id, title: child.name, parentExternalId: child.parentId,
                })).nodeId
                : (await convexMutation<Record<string, unknown>, { nodeId: string }>("orgTree:createFolder", { name: child.name.slice(0, 200), parentId: parentNodeId })).nodeId,
              bring: async (child, as, parentNodeId) => {
                const item = seen.get(child.id);
                if (!item) throw new Error("REMOTE_GONE");
                if (as === "work") {
                  await bringIn(item, parentNodeId, copy, sourceMountId);
                  return;
                }
                // A PDF or picture a source this route joined already has, by its name where it lands.
                if (sourceMountId) {
                  const same = await sameFile({
                    provider: "microsoft", sourceMountId, parentNodeId, title: item.name.replace(/\.[^.]+$/, "").trim(), want: "resource",
                  });
                  if (same?.match === "resource") {
                    await convexMutation("sourceMounts:rememberResource", {
                      sourceMountId, externalId: item.id, workId: same.workId, ...(item.size !== undefined ? { size: item.size } : {}), ...(item.eTag ? { version: item.eTag } : {}),
                    });
                    return;
                  }
                }
                const bytes = await client.download(item.id).catch(graphRemoteError);
                const sha256 = createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
                const remember = (workId: string) => convexMutation("sourceMounts:rememberResource", {
                  sourceMountId, externalId: item.id, workId, sha256, size: bytes.byteLength, ...(item.eTag ? { version: item.eTag } : {}),
                });
                // Or by its bytes, wherever it was put in the source.
                if (sourceMountId) {
                  const same = await sameFile({ provider: "microsoft", sourceMountId, parentNodeId, title: item.name.replace(/\.[^.]+$/, "").trim(), want: "resource", sha256 });
                  if (same?.match === "resource") {
                    await remember(same.workId);
                    return;
                  }
                }
                const made = await importResource({
                  name: item.name, bytes: Buffer.from(bytes), mimeType: item.file?.mimeType || mediaTypeFromName(item.name), parentNodeId,
                });
                if (sourceMountId) await remember(made.artifactId);
              },
            };
          },
        });
        return NextResponse.json({ ok: true, ...round, sourceMountId: sourceMountId ?? null });
      }
      const folder = await client.item(itemIdOf(body.itemId)).catch(graphRemoteError);
      if (!folder.folder) throw new Error("REMOTE_INVALID: Pick a OneDrive folder.");
      const started = await startFolderImport({
        connectionId: connection._id, provider: "microsoft", folder: { id: folder.id, name: folder.name }, copy, parentNodeId,
        ...oneDriveKeys(folder, await client.drive().catch(() => undefined), digest),
        ...(typeof body.joinSourceId === "string" && body.joinSourceId ? { joinSourceId: body.joinSourceId } : {}),
      });
      return NextResponse.json({ ok: true, added: 0, ...started });
    }

    throw new Error("CONNECTOR_REQUEST_INVALID");
  }, request);
}
