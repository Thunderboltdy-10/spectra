import { createHash } from "crypto";
import { convexMutation } from "@/lib/convex-server";
import { sendPayload } from "@/lib/payload-upload-server";
import { nativeMediaType } from "../../shared/native-formats";
import type { Id } from "../../convex/_generated/dataModel";

export type ImportedResource = { artifactId: string; nodeId: string; nativeFormat: string; bytes: number; sha256: string };

const MEDIA_TYPES: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json", html: "text/html",
};

export function nativeFormatFromName(name: string, mimeType: string) {
  const extension = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  if (extension && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(extension)) return extension;
  if (mimeType.startsWith("image/")) return mimeType.slice("image/".length) || "img";
  if (mimeType === "application/pdf") return "pdf";
  return "bin";
}

/** The media type a file name stands for, when nothing else says. */
export function mediaTypeFromName(name: string) {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  return MEDIA_TYPES[extension] ?? nativeMediaType(extension);
}

async function discardHollowImport(artifactId: string) {
  // Best-effort compensation: never mask the original upload failure.
  await convexMutation("spectraArtifacts:permanentlyDelete", { artifactId }).catch(() => undefined);
}

/**
 * A file into the Library as it is (CANON D29): a resource whose bytes are kept
 * as a cloud payload. The row comes first (the upload needs its id), so a
 * failure after it takes the row away again.
 */
export async function importResource(input: {
  name: string;
  bytes: Buffer;
  mimeType: string;
  title?: string;
  workspaceId?: string;
  parentNodeId?: string;
  /** When the file was last edited where it comes from; 0 when that isn't known. */
  modifiedAt?: number;
}): Promise<ImportedResource> {
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const title = (input.title ?? input.name.replace(/\.[^.]+$/, "")).trim() || "Untitled file";
  const nativeFormat = nativeFormatFromName(input.name, input.mimeType);
  const created = await convexMutation<Record<string, unknown>, { artifactId: string; nodeId: string }>("spectraArtifacts:createImportedResource", {
    title,
    nativeFormat,
    bytes: input.bytes.byteLength,
    contentHash: sha256,
    mimeType: input.mimeType,
    tags: ["imported"],
    ...(input.modifiedAt !== undefined ? { modifiedAt: input.modifiedAt } : {}),
    ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    ...(input.parentNodeId ? { parentNodeId: input.parentNodeId } : {}),
  });
  const workId = created.artifactId as Id<"spectraArtifacts">;
  try {
    const payload = await sendPayload({ workId, bytes: input.bytes, mediaType: input.mimeType, hash: sha256, failure: "RESOURCE_PAYLOAD_UPLOAD_FAILED" });
    await convexMutation("replicas:attachPortablePayload", { workId, payloadRef: payload.payloadRef, contentHash: sha256, nativeFormat });
    return { artifactId: created.artifactId, nodeId: created.nodeId, nativeFormat, bytes: input.bytes.byteLength, sha256 };
  } catch (error) {
    await discardHollowImport(created.artifactId);
    throw error;
  }
}
