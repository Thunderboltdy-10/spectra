import type { Doc, Id } from "./_generated/dataModel";
import type { DatabaseReader, DatabaseWriter } from "./_generated/server";
import { isDurableContentRef } from "../shared/durable-content";

/*
 * How large a work is, kept on its Library row so a folder can be ordered by
 * size from an index. A file weighs what the file weighs; an artifact made in
 * Spectra weighs what it holds. Two figures are kept: that is what is shown,
 * and an edit that doesn't change them writes nothing.
 */

export function roundedSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return 0;
  const step = 10 ** Math.max(0, Math.floor(Math.log10(bytes)) - 1);
  return Math.round(bytes / step) * step;
}

/** What an artifact made here holds; a file's size comes from its copy instead. */
export function contentSize(artifact: Pick<Doc<"spectraArtifacts">, "content" | "nativeFormat">) {
  if (artifact.nativeFormat || artifact.content === null || artifact.content === undefined) return undefined;
  if (isDurableContentRef(artifact.content)) return roundedSize(artifact.content.spectraContentRef.byteLength);
  return roundedSize(JSON.stringify(artifact.content).length);
}

/** The size of a work's file: Spectra's own copy of it. */
export async function fileSize(db: DatabaseReader, workId: Id<"spectraArtifacts">) {
  const cloud = await db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", workId).eq("kind", "cloud")).first();
  return payloadSize(db, cloud?.payloadRef);
}

export async function payloadSize(db: DatabaseReader, payloadRef: string | undefined) {
  const id = payloadRef ? db.normalizeId("payloadObjects", payloadRef) : null;
  const payload = id ? await db.get(id) : null;
  return payload ? roundedSize(payload.bytes) : undefined;
}

export async function setNodeSize(db: DatabaseWriter, workId: Id<"spectraArtifacts">, size: number | undefined) {
  if (size === undefined) return;
  const nodes = await db.query("orgNodes").withIndex("by_kind_source", (q) => q.eq("kind", "work").eq("sourceId", workId)).collect();
  for (const node of nodes) if (node.size !== size) await db.patch(node._id, { size, indexedAt: Date.now() });
}
