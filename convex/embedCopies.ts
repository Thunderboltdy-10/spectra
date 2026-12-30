import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { evaluateAccessForActor } from "./authorityShared";
import { getAuthenticatedActor } from "./identityShared";
import { heldEmbedIds, withOwnEmbeds } from "../shared/text-embeds";

type Actor = NonNullable<Awaited<ReturnType<typeof getAuthenticatedActor>>>;

/** An embed's row for a copy of it in another artifact: the same thing shown the same way. */
export function copiedEmbed(embed: Doc<"artifactEmbeds">, copy: { actor: Actor; containerId: string; containerRegionId: string; mayModify: boolean; now: number }) {
  return {
    containerType: "artifact" as const,
    containerId: copy.containerId,
    containerRegionId: copy.containerRegionId,
    sourceArtifactId: embed.sourceArtifactId,
    schoolId: copy.actor.schoolId,
    mode: embed.mode,
    interaction: embed.interaction === "edit" && !copy.mayModify ? ("read" as const) : embed.interaction,
    versionPolicy: embed.versionPolicy,
    pinnedVersionId: embed.pinnedVersionId,
    displayPreferences: embed.displayPreferences,
    contextPolicy: embed.contextPolicy,
    createdByAccountId: copy.actor.accountId,
    createdAt: copy.now,
    updatedAt: copy.now,
    placementState: "confirmed" as const,
  };
}

/**
 * An old version belongs to the owner's history; others see one only where it
 * was put for them. So a copy keeps the version, and the part and size chosen
 * there, when this person can open what holds the first one, or was given that
 * artifact's content by Spectra (`from`). An id alone brings only the artifact as it is now.
 */
export async function carriedEmbed(ctx: MutationCtx, actor: Actor, embed: Doc<"artifactEmbeds">, from?: Id<"spectraArtifacts">): Promise<Doc<"artifactEmbeds">> {
  if (embed.containerType === "artifact") {
    if (from && embed.containerId === String(from)) return embed;
    const hostId = ctx.db.normalizeId("spectraArtifacts", embed.containerId);
    if (hostId && (await evaluateAccessForActor(ctx, actor, "artifact", hostId)).capabilities.includes("read")) return embed;
  } else {
    const threadId = ctx.db.normalizeId("spectraThreads", embed.containerId);
    const thread = threadId ? await ctx.db.get(threadId) : null;
    if (thread && thread.status !== "deleted" && thread.ownerAccountId === actor.accountId && thread.schoolId === actor.schoolId) return embed;
  }
  return { ...embed, versionPolicy: "live", pinnedVersionId: undefined, displayPreferences: undefined };
}

const MOST = 200;

/**
 * A new artifact made from the content of another ("Make a copy", a copy
 * somebody sent, a member's copy of an assignment) gets embeds of its own.
 * With the first one's, removing one here took it out there too. What this
 * person can't open keeps the first one's: it says so, and they can ask.
 * `from`: the artifact Spectra itself took this content from. Content a page sends may name any embed.
 */
export async function giveOwnEmbeds(ctx: MutationCtx, hostId: Id<"spectraArtifacts">, content: unknown, from?: Id<"spectraArtifacts">) {
  const ids = heldEmbedIds(content).slice(0, MOST);
  if (!ids.length) return null;
  const actor = await getAuthenticatedActor(ctx);
  if (!actor) return null;
  const now = Date.now();
  const given: Record<string, string> = {};
  for (const id of ids) {
    const embedId = ctx.db.normalizeId("artifactEmbeds", id);
    const embed = embedId ? await ctx.db.get(embedId) : null;
    if (!embed || embed.removedAt || embed.containerType !== "artifact" || embed.containerId === String(hostId) || embed.schoolId !== actor.schoolId) continue;
    const source = await ctx.db.get(embed.sourceArtifactId);
    if (!source || source.status === "deleted") continue;
    const decision = await evaluateAccessForActor(ctx, actor, source.blueprintKey === "agent" ? "agent" : "artifact", source._id);
    if (!decision.capabilities.includes("read")) continue;
    given[id] = String(await ctx.db.insert("artifactEmbeds", copiedEmbed(await carriedEmbed(ctx, actor, embed, from), { actor, containerId: String(hostId), containerRegionId: embed.containerRegionId, mayModify: decision.capabilities.includes("modify"), now })));
  }
  return Object.keys(given).length ? { given, content: withOwnEmbeds(content, given, String(hostId)) } : null;
}
