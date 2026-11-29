import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

/**
 * The artifact's live frontier lives in its own small row (06's "hot fields live apart"). Readers go
 * through `liveVectorOf`; every writer goes through `setLiveVector`, so the row, once made, is the
 * only truth and the artifact's legacy field is never read again for that artifact.
 */
type Reader = Pick<QueryCtx, "db">;
type Writer = Pick<MutationCtx, "db">;
type ArtifactRef = Pick<Doc<"spectraArtifacts">, "_id" | "liveStateVectorHash">;

/** The artifact's row-level fields an append still writes, at most this often. */
export const ARTIFACT_ROW_TOUCH_MS = 30_000;

export function liveStateRow(ctx: Reader, artifactId: Id<"spectraArtifacts">) {
  return ctx.db
    .query("artifactLiveState")
    .withIndex("by_artifact", (q) => q.eq("artifactId", artifactId))
    .unique();
}

export async function liveVectorOf(ctx: Reader, artifact: ArtifactRef): Promise<string | undefined> {
  const row = await liveStateRow(ctx, artifact._id);
  return row ? row.stateVectorHash : artifact.liveStateVectorHash;
}

/** `null` clears the frontier (a reset room); `editedAt` records a person's saved edit. */
export async function setLiveVector(
  ctx: Writer,
  artifactId: Id<"spectraArtifacts">,
  stateVectorHash: string | null,
  options: { editedAt?: number; now?: number } = {},
) {
  const now = options.now ?? Date.now();
  const row = await liveStateRow(ctx, artifactId);
  const fields = {
    stateVectorHash: stateVectorHash ?? undefined,
    synchronizedAt: now,
    ...(options.editedAt !== undefined ? { editedAt: options.editedAt } : {}),
  };
  if (row) await ctx.db.patch(row._id, fields);
  else await ctx.db.insert("artifactLiveState", { artifactId, ...fields });
}

export async function deleteLiveState(ctx: Writer, artifactId: Id<"spectraArtifacts">) {
  const row = await liveStateRow(ctx, artifactId);
  if (row) await ctx.db.delete(row._id);
}

/** The artifact with its live frontier read from the live-state row, for code that compares `liveStateVectorHash`. */
export async function withLiveVector<T extends ArtifactRef>(ctx: Reader, artifact: T): Promise<T>;
export async function withLiveVector<T extends ArtifactRef>(ctx: Reader, artifact: T | null): Promise<T | null>;
export async function withLiveVector<T extends ArtifactRef>(ctx: Reader, artifact: T | null) {
  if (!artifact) return null;
  return { ...artifact, liveStateVectorHash: await liveVectorOf(ctx, artifact) };
}
