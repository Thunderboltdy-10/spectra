import { v, type Validator } from "convex/values";

export const ARTIFACT_EMBED_CONTAINER_TYPES = ["artifact", "thread"] as const;
export const ARTIFACT_EMBED_MODES = ["compact", "expanded"] as const;
export const ARTIFACT_EMBED_INTERACTIONS = [
  "read",
  "interact",
  "edit",
] as const;
export const ARTIFACT_EMBED_VERSION_POLICIES = ["live", "pinned"] as const;
export const ARTIFACT_EMBED_CONTEXT_POLICIES = [
  "none",
  "summary",
  "visible_region",
] as const;
export const ARTIFACT_EMBED_STATES = [
  "ready",
  "no_access",
  "deleted",
  "archived",
  "version_unavailable",
  "removed",
] as const;

function literalUnion<const Values extends readonly string[]>(values: Values) {
  return v.union(...values.map((value) => v.literal(value))) as Validator<
    Values[number]
  >;
}

/**
 * Runtime validators and TypeScript unions are derived from the same literal
 * lists. Convex functions, the database table, editor nodes, and render hosts
 * therefore cannot acquire separate hand-maintained enum schemas again.
 */
export const artifactEmbedContainerTypeValidator = literalUnion(
  ARTIFACT_EMBED_CONTAINER_TYPES,
);
export const artifactEmbedModeValidator = literalUnion(ARTIFACT_EMBED_MODES);
export const artifactEmbedInteractionValidator = literalUnion(
  ARTIFACT_EMBED_INTERACTIONS,
);
export const artifactEmbedVersionPolicyValidator = literalUnion(
  ARTIFACT_EMBED_VERSION_POLICIES,
);
export const artifactEmbedContextPolicyValidator = literalUnion(
  ARTIFACT_EMBED_CONTEXT_POLICIES,
);
export const artifactEmbedStateValidator = literalUnion(ARTIFACT_EMBED_STATES);

export type ArtifactEmbedContainerType =
  (typeof ARTIFACT_EMBED_CONTAINER_TYPES)[number];
export type ArtifactEmbedMode = (typeof ARTIFACT_EMBED_MODES)[number];
export type ArtifactEmbedInteraction =
  (typeof ARTIFACT_EMBED_INTERACTIONS)[number];
export type ArtifactEmbedVersionPolicy =
  (typeof ARTIFACT_EMBED_VERSION_POLICIES)[number];
export type ArtifactEmbedContextPolicy =
  (typeof ARTIFACT_EMBED_CONTEXT_POLICIES)[number];
export type ArtifactEmbedState = (typeof ARTIFACT_EMBED_STATES)[number];

/**
 * The one portable embed record shared by Convex, editor nodes, boards, chat,
 * export fallbacks, and render hosts. Source content and access projections are
 * deliberately separate so a stored host node cannot retain a title after
 * source access is revoked.
 */
export type ArtifactEmbedReference = {
  embedId: string;
  placementOperationId?: string;
  containerType: ArtifactEmbedContainerType;
  containerId: string;
  containerRegionId: string;
  sourceArtifactId: string;
  mode: ArtifactEmbedMode;
  interaction: ArtifactEmbedInteraction;
  versionPolicy: ArtifactEmbedVersionPolicy;
  pinnedVersionId?: string;
  contextPolicy: ArtifactEmbedContextPolicy;
  displayPreferences?: Record<string, unknown>;
  sourceUnavailable?: boolean;
  state: ArtifactEmbedState;
  createdAt?: number;
  updatedAt?: number;
};

/** Where a conversation shows a work under the reply of one run (Spectra's show_work). */
export function replyEmbedRegion(runId: string) {
  return `reply:${runId}`;
}

/**
 * The artifacts one reply shows, each once: the first placement wins, whether it
 * was placed twice by an older reply or by a step that ran again. `textAt` is how
 * much of the reply was written when it was placed; without it, it follows the reply.
 */
export function replyWorks<T extends Pick<ArtifactEmbedReference, "embedId" | "containerRegionId"> & { sourceArtifactId?: unknown; displayPreferences?: Record<string, unknown> }>(
  embeds: readonly T[] | undefined,
  runId: string | undefined,
): Array<{ embed: T; textAt?: number }> {
  if (!embeds?.length || !runId) return [];
  const region = replyEmbedRegion(runId);
  const seen = new Set<string>();
  return embeds.flatMap((embed) => {
    if (embed.containerRegionId !== region || seen.has(String(embed.sourceArtifactId))) return [];
    seen.add(String(embed.sourceArtifactId));
    const at = embed.displayPreferences?.textAt;
    return [{ embed, ...(typeof at === "number" && Number.isFinite(at) && at >= 0 ? { textAt: at } : {}) }];
  });
}

export function isReplyEmbedRegion(regionId: string) {
  return regionId.startsWith("reply:");
}
