import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { createHash } from "crypto";
import { convexQuery } from "@/lib/convex-server";
import { graphRemoteError, kindOfName, oneDriveAbove, oneDriveIdentity, oneDriveKeys, type DriveItem } from "@/lib/connectors/microsoft/api";
import { bringInOneDrive, oneDrivePort } from "@/lib/connectors/microsoft/bring-in";
import { ownMicrosoftConnection } from "@/lib/connectors/microsoft/owned";
import { continueFolderImport, recordWalkFailure, startFolderImport } from "@/lib/connectors/folder-import";

/*
 * Bringing OneDrive files in (03, "Microsoft"). `import`: Word, Excel and
 * PowerPoint files the person picked in OneDrive's picker each become a
 * Spectra work of the same kind, synced (or copied, with `copy`). `folder`:
 * a OneDrive folder comes in whole, sub-folders and PDFs and pictures
 * included, inside a Library folder that counts as a synced folder. Each link
 * starts from a base both sides agree on, and its first sync fills in what
 * only the kept file can show. `plan` brings nothing in: it says what adding
 * the picked files and folders would come to (convex/addPlan.ts).
 */

export const runtime = "nodejs";
export const maxDuration = 120;

type Body = {
  mode?: "import" | "folder" | "switch" | "plan";
  /** `switch`: the source to sync through this account, found in its OneDrive by name and place. */
  sourceId?: string; copy?: boolean; connectionId?: string; itemIds?: unknown; itemId?: string; parentNodeId?: string;
  /** The next round of a folder walk: a synced folder's, or a copy's carried walk. */
  sourceMountId?: string; walk?: string;
  /** Switching a source to this account: the folder picked fills that source's Library folder. */
  joinSourceId?: string;
  /** Bring picked files in even when Spectra already has them elsewhere. */
  force?: boolean;
};

/** Picks a plan reads at most, and how many folder names it looks for inside each. */
const PLAN_ITEMS = 12;
const PLAN_NAMES = 6;

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

const itemIdOf = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9!._-]{4,200}$/.test(value)) throw new Error("REMOTE_INVALID: Pick a OneDrive file.");
  return value;
};

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const body = (await request.json().catch(() => ({}))) as Body;
    // A synced folder's next round whose account can't be reached counts as a failed round, so it backs off.
    const continuing = body.mode === "folder" && typeof body.sourceMountId === "string" && body.sourceMountId ? body.sourceMountId : null;
    const { connection, client } = await ownMicrosoftConnection(body.connectionId).catch(async (error: unknown) => {
      if (continuing) await recordWalkFailure(continuing, error);
      throw error;
    });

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
          const brought = await bringInOneDrive({ connection, client }, file, { parentNodeId, copy, ask: body.force !== true });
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
     * Before anything is added: where each pick is in its drive, and for a
     * folder, which folders computers sync are somewhere inside it, asked of
     * OneDrive by name. At most a handful of reads, side by side.
     */
    if (body.mode === "plan") {
      const ids = (Array.isArray(body.itemIds) ? body.itemIds : []).slice(0, PLAN_ITEMS).map(itemIdOf);
      const [drive, computers, picked] = await Promise.all([
        client.drive().catch(() => undefined),
        convexQuery<Record<string, unknown>, Array<{ name: string; placeKey?: string; driveKey?: string }>>("addPlan:computerFolders", {}),
        Promise.all(ids.map((id) => client.item(id).catch(() => null))),
      ]);
      const names = [...new Map(computers.map((folder) => [folder.name.trim().toLowerCase(), folder.name.trim()])).values()].filter(Boolean).slice(0, PLAN_NAMES);
      const found = picked.filter((item) => item !== null);
      const items = await Promise.all(found.map(async (item) => {
        const inside = !item.folder || !names.length ? [] : (await Promise.all(names.map(async (name) => {
          const hits = await client.searchInside(item.id, name).catch(() => [] as DriveItem[]);
          const folders = hits.filter((hit) => hit.folder && hit.id !== item.id && hit.name.trim().toLowerCase() === name.toLowerCase()).slice(0, 4);
          // A search leaves out where each one is: that is asked for by id.
          return Promise.all(folders.map(async (hit) => oneDriveKeys(hit.parentReference?.path ? hit : await client.item(hit.id).catch(() => hit), drive, digest)));
        }))).flat().filter((keys) => keys.placeKey || keys.driveKey);
        return {
          externalId: item.id, name: item.name, folder: Boolean(item.folder),
          ...(item.folder ? oneDriveKeys(item, drive, digest) : {}), above: oneDriveAbove(item, drive, digest), ...(inside.length ? { holds: inside } : {}),
        };
      }));
      return NextResponse.json({ ok: true, items: await convexQuery("addPlan:look", { connectionId: connection._id, items }) });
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
        ...oneDriveKeys(found, drive, digest), above: oneDriveAbove(found, drive, digest), joinSourceId: body.sourceId,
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
          port: (marks) => oneDrivePort({ connection, client }, { copy, sourceMountId, marks }),
        });
        return NextResponse.json({ ok: true, ...round, sourceMountId: sourceMountId ?? null });
      }
      const folder = await client.item(itemIdOf(body.itemId)).catch(graphRemoteError);
      if (!folder.folder) throw new Error("REMOTE_INVALID: Pick a OneDrive folder.");
      const drive = await client.drive().catch(() => undefined);
      const started = await startFolderImport({
        connectionId: connection._id, provider: "microsoft", folder: { id: folder.id, name: folder.name }, copy, parentNodeId,
        ...oneDriveKeys(folder, drive, digest), above: oneDriveAbove(folder, drive, digest),
        ...(typeof body.joinSourceId === "string" && body.joinSourceId ? { joinSourceId: body.joinSourceId } : {}),
      });
      return NextResponse.json({ ok: true, added: 0, ...started });
    }

    throw new Error("CONNECTOR_REQUEST_INVALID");
  }, request);
}
