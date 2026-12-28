import "server-only";

import { convexMutation } from "@/lib/convex-server";
import { uploadNativePayload } from "@/features/spectra/lenses/native-payload-server";
import type { Id } from "../../../../convex/_generated/dataModel";
import { createImportedArtifact, dateOf } from "../create-imported";
import type { WalkPort } from "../folder-walk";
import { alreadyLinked, discardWork, existingLink, priorLink, unlink } from "../link-guard";
import { bringResource, sameFile, walkFolder } from "../same-file";
import { createHash } from "crypto";
import { graphRemoteError, kindOfName, oneDriveKeys, type DriveItem, type GraphClient, type MicrosoftConnection } from "./api";
import { oneDriveMark, readOneDriveFile, seedMicrosoftLink } from "./jobs";
import { officeContent } from "./office";

/*
 * OneDrive files into Spectra, for a pick or a folder's walk, asked by the
 * person's page or by the server as them (walk-job.ts).
 */

const LABEL = { onedrive_docx: "Word document", onedrive_xlsx: "Excel workbook", onedrive_pptx: "PowerPoint deck" } as const;

export type BroughtIn = {
  workId: string; bindingId?: string; reused?: boolean; matched?: boolean; throughComputer?: boolean;
  alreadyIn?: { title: string; place: string | null };
};

/**
 * One OneDrive file into Spectra. The same file already there (sources):
 * in this source as a work that can take the link, it links to it, keeping
 * its history and place; in this source through a computer, it stays with
 * that route; elsewhere, a pick says so instead of bringing a second copy.
 */
export async function bringInOneDrive(
  { connection, client }: { connection: MicrosoftConnection; client: GraphClient },
  file: DriveItem,
  options: { parentNodeId?: string; copy: boolean; sourceMountId?: string; ask?: boolean },
): Promise<BroughtIn> {
  const { parentNodeId, copy, sourceMountId } = options;
  const [prior, read] = await Promise.all([
    copy ? null : priorLink({ connectionId: connection._id, externalId: file.id }),
    readOneDriveFile(client, file),
  ]);
  if (prior?.reuse) return { workId: prior.reuse.workId, bindingId: prior.reuse.bindingId, reused: true };
  const link = (workId: string) => convexMutation<Record<string, unknown>, string>("cloudConnections:link", {
    workId, connectionId: connection._id, kind: read.kind, externalId: file.id,
    externalTitle: file.name, ...(file.webUrl ? { externalUrl: file.webUrl } : {}),
    ...(sourceMountId ? { sourceMountId } : {}), sha256: read.sha256, size: read.size,
  });
  if (!copy) {
    const same = await sameFile({
      provider: "microsoft", title: read.title, sha256: read.sha256, want: "work", blueprint: read.blueprintKey,
      ...(sourceMountId ? { sourceMountId } : {}), ...(parentNodeId ? { parentNodeId } : {}),
    });
    if (same?.match === "link") {
      const bindingId = await link(same.workId);
      try {
        // What the work holds may differ from the file: its first sync brings the two together.
        await seedMicrosoftLink({ bindingId, file, base: read.base, hash: read.hash, pull: true });
      } catch (error) {
        await unlink(bindingId);
        throw error;
      }
      return { workId: same.workId, bindingId, reused: true, matched: true };
    }
    if (same?.match === "computer") return { workId: same.workId, reused: true, throughComputer: true };
    if (same?.match === "elsewhere" && options.ask) return { workId: same.workId, alreadyIn: { title: same.title, place: same.placeName ?? null } };
  }
  // The file is kept with the work, so its pictures and slide media show from it. If that fails, a first sync does it.
  let kept = false;
  const created = await createImportedArtifact({
    blueprintKey: read.blueprintKey,
    title: read.title.slice(0, 300),
    content: read.content,
    tags: copy ? ["onedrive", "copied"] : ["onedrive"],
    source: "manual",
    contextSummary: copy ? `Copied from a ${LABEL[read.kind]} in OneDrive.` : `Synced with a ${LABEL[read.kind]} in OneDrive.`,
    ...(parentNodeId ? { parentNodeId } : {}),
    modifiedAt: dateOf(file.lastModifiedDateTime),
  }, async (workId) => {
    try {
      await uploadNativePayload(workId as Id<"spectraArtifacts">, read.bytes, read.sha256, read.format);
      kept = true;
      return officeContent(read.format, read.base.projection, { workId, hash: read.sha256 });
    } catch {
      return read.content;
    }
  });
  if (copy) return { workId: created.artifactId };
  let bindingId: string;
  try {
    bindingId = await link(created.artifactId);
  } catch (error) {
    await discardWork(created.artifactId);
    const winner = alreadyLinked(error) ? await existingLink({ connectionId: connection._id, externalId: file.id }) : null;
    if (winner) return { workId: winner.workId, bindingId: winner.bindingId, reused: true };
    throw error;
  }
  try {
    await seedMicrosoftLink({ bindingId, file, base: read.base, hash: read.hash, pull: !kept });
  } catch (error) {
    await unlink(bindingId);
    await discardWork(created.artifactId);
    throw error;
  }
  return { workId: created.artifactId, bindingId };
}

/** A OneDrive folder's walk: how it lists, makes folders and brings files in. `marks`: what each PDF or picture already in held. */
export function oneDrivePort(
  owner: { connection: MicrosoftConnection; client: GraphClient },
  options: { copy: boolean; sourceMountId?: string; marks?: Readonly<Record<string, string>> },
): WalkPort {
  const { copy, sourceMountId, marks = {} } = options;
  const seen = new Map<string, DriveItem>();
  let drive: Promise<{ id: string; driveType?: string; webUrl?: string } | undefined> | null = null;
  /** Where a sub-folder is in its drive: one a computer syncs on its own is that folder, not a second one. */
  const placeOf = async (id: string) => {
    const [folder, own] = await Promise.all([
      seen.get(id) ?? owner.client.item(id).catch(() => undefined),
      (drive ??= owner.client.drive().catch(() => undefined)),
    ]);
    return folder ? oneDriveKeys(folder, own, (value) => createHash("sha256").update(value).digest("hex")) : {};
  };
  return {
    list: async (id) => {
      const { items } = await owner.client.allChildren(id).catch(graphRemoteError);
      return items.filter((item) => !item.deleted).map((item) => {
        seen.set(item.id, item);
        return { id: item.id, name: item.name, folder: Boolean(item.folder), size: item.size, mimeType: item.file?.mimeType };
      });
    },
    isWork: (child) => Boolean(kindOfName(child.name)),
    changed: (child) => {
      const mark = marks[child.id];
      const item = seen.get(child.id);
      // One brought in before content tags were kept holds its other tag.
      return mark !== undefined && item !== undefined && mark !== item.cTag && mark !== item.eTag;
    },
    makeFolder: async (child, parentNodeId) => walkFolder(sourceMountId, sourceMountId ? { ...child, ...(await placeOf(child.id)) } : child, parentNodeId),
    bring: async (child, as, parentNodeId) => {
      const item = seen.get(child.id);
      if (!item) throw new Error("REMOTE_GONE");
      if (as === "work") {
        await bringInOneDrive(owner, item, { parentNodeId, copy, sourceMountId });
        return;
      }
      await bringResource({
        provider: "microsoft", file: { id: item.id, name: item.name, mimeType: item.file?.mimeType }, mark: oneDriveMark(item), modifiedAt: dateOf(item.lastModifiedDateTime),
        parentNodeId, sourceMountId, known: marks[item.id] !== undefined,
        download: () => owner.client.download(item.id).catch(graphRemoteError),
      });
    },
  };
}
