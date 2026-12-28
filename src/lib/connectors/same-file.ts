import "server-only";

import { convexMutation, convexQuery } from "@/lib/convex-server";
import { importResource, mediaTypeFromName } from "@/lib/import-resource-server";
import { sendPayload } from "@/lib/payload-upload-server";
import { createHash } from "crypto";

/** What Spectra already has of a file (convex/sourcesShared.ts `findSameFile`). */
export type SameFile =
  | { match: "link" | "computer" | "resource"; workId: string }
  | { match: "elsewhere"; workId: string; title: string; placeName?: string }
  | null;

export const sameFile = (args: Record<string, unknown>) =>
  convexQuery<Record<string, unknown>, SameFile>("sources:sameFile", args).catch(() => null);

/** The Library folder for a folder a walk met: the synced folder's own, or a plain one for a copy. */
export async function walkFolder(sourceMountId: string | undefined, child: { id: string; name: string; parentId: string; placeKey?: string; driveKey?: string }, parentNodeId: string) {
  if (sourceMountId)
    return (await convexMutation<Record<string, unknown>, { nodeId: string | null }>("sourceMounts:folderFor", {
      sourceMountId, externalId: child.id, title: child.name, parentExternalId: child.parentId,
      ...(child.placeKey ? { placeKey: child.placeKey } : {}), ...(child.driveKey ? { driveKey: child.driveKey } : {}),
    })).nodeId;
  return (await convexMutation<Record<string, unknown>, { nodeId: string }>("orgTree:createFolder", { name: child.name.slice(0, 200), parentId: parentNodeId })).nodeId;
}

/**
 * A PDF or picture a walk met. In a synced folder: one Spectra has whose bytes
 * changed gets the new bytes in the same file, its place and history kept; one
 * the source already has under another id (a switch of account, a computer) is
 * found by its bytes or its name where it lands; anything else comes in.
 */
export async function bringResource(input: {
  provider: "microsoft" | "google";
  file: { id: string; name: string; mimeType?: string };
  /** What its bytes are at the source (a content tag or checksum). */
  mark: string | undefined;
  /** When it was last edited there. */
  modifiedAt: number;
  parentNodeId: string;
  sourceMountId?: string;
  known: boolean;
  download: () => Promise<Uint8Array>;
}) {
  const { file, sourceMountId, parentNodeId } = input;
  const bytes = await input.download();
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const mimeType = file.mimeType || mediaTypeFromName(file.name);
  const version = input.mark ? { version: input.mark } : {};
  const remember = (workId: string) => convexMutation("sourceMounts:rememberResource", {
    sourceMountId, externalId: file.id, workId, sha256, size: bytes.byteLength, ...version,
  });
  if (sourceMountId && input.known) {
    const held = await convexQuery<Record<string, unknown>, { workId: string; contentHash: string | null } | null>("sourceMounts:resourceFor", { sourceMountId, externalId: file.id });
    // The person deleted it in Spectra: it stays deleted.
    if (!held) return;
    if (held.contentHash === sha256) {
      await remember(held.workId);
      return;
    }
    const stored = await sendPayload({ workId: held.workId, bytes, mediaType: mimeType, hash: sha256, failure: "RESOURCE_PAYLOAD_UPLOAD_FAILED" });
    await convexMutation("sourceMounts:renewResource", { sourceMountId, externalId: file.id, payloadRef: stored.payloadRef, sha256, size: bytes.byteLength, ...version });
    return;
  }
  if (sourceMountId) {
    const same = await sameFile({
      provider: input.provider, sourceMountId, parentNodeId, title: file.name.replace(/\.[^.]+$/, "").trim(), want: "resource", sha256,
    });
    if (same?.match === "resource") {
      await remember(same.workId);
      return;
    }
  }
  const made = await importResource({ name: file.name, bytes: Buffer.from(bytes), mimeType, parentNodeId, modifiedAt: input.modifiedAt });
  if (sourceMountId) await remember(made.artifactId);
}
