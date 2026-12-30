"use client";

import { useCallback } from "react";
import { useMutation } from "convex/react";
import { toast } from "@/components/ui/toast";
import { textEmbedIds, withTextEmbeds } from "../../../../shared/text-embeds";
import { describeFailure } from "@/components/ui/truthful-state";
import { api } from "../../../../convex/_generated/api";

/** What copies of embeds are given instead of the ones they were copied from; null where one can't stand here. */
export type CopyEmbeds = (copies: ReadonlyArray<{ embedId: string; regionId: string }>) => Promise<Array<string | null>>;

/**
 * A copy of something that holds an embed holds an embed of its own: changing
 * or removing one leaves the other alone, also when it was copied from
 * another artifact.
 */
export function useCopiedEmbeds(hostId: string): CopyEmbeds {
  const copyInto = useMutation(api.artifactEmbeds.copyInto);
  return useCallback(
    async (copies) => {
      if (!copies.length) return [];
      const made = await copyInto({ containerId: hostId, copies: copies.map(({ embedId, regionId }) => ({ embedId, containerRegionId: regionId })) });
      const lost = made.filter((embedId) => !embedId).length;
      if (lost) toast.error(lost === 1 ? "One embedded artifact can't stand here, so it was left out." : `${lost} embedded artifacts can't stand here, so they were left out.`);
      return made.map((embedId) => (embedId ? String(embedId) : null));
    },
    [copyInto, hostId],
  );
}

/** The copied things, each embed among them with its own record; those that can't stand here are left out. */
export async function withOwnEmbeds<T>(items: readonly T[], embedIdOf: (item: T) => string | null, regionOf: (item: T) => string, withEmbed: (item: T, embedId: string) => T, copy: CopyEmbeds): Promise<T[]> {
  const holding = items.filter((item) => embedIdOf(item));
  if (!holding.length) return [...items];
  const made = await copy(holding.map((item) => ({ embedId: embedIdOf(item)!, regionId: regionOf(item) })));
  return items.flatMap((item) => {
    const at = holding.indexOf(item);
    if (at < 0) return [item];
    const embedId = made[at];
    return embedId ? [withEmbed(item, embedId)] : [];
  });
}

/** A question or a card to be put in again: each artifact embedded in its words gets a record of its own. */
export function useTextWithOwnEmbeds(hostId: string) {
  const copy = useCopiedEmbeds(hostId);
  return useCallback(
    async <T>(item: T): Promise<T> => {
      const ids = textEmbedIds(item);
      if (!ids.length) return item;
      const made = await copy(ids.map((embedId) => ({ embedId, regionId: "artifact:structure" }))).catch((error) => {
        toast.error(describeFailure(error, { fallback: "The embedded artifacts could not be copied, so the copy has only the words." }).message);
        return ids.map(() => null);
      });
      return withTextEmbeds(item, new Map(ids.map((embedId, index) => [embedId, made[index] ?? null])));
    },
    [copy],
  );
}
