"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { readDeviceWork, useDeviceState } from "../bridge/device-works";
import type { SpectraArtifactEmbed } from "../data/api";

type Stored = Awaited<ReturnType<typeof readDeviceWork>>;

/**
 * Spectra holds only the name of work kept on a computer, so an embed of it reads
 * the rest from there. Until it has answered the embed is still being read, never
 * empty; when it can't answer, the embed says where the work is. It is asked again
 * by itself once this computer's app is up.
 */
export function useEmbedFromDevice(embed: SpectraArtifactEmbed): { embed: SpectraArtifactEmbed; reading: boolean; retry: () => void } {
  const source = embed.source;
  // Someone else's computer never answers this browser: whose it is, is already said.
  const artifactId = source?.storageHome === "device" && embed.versionPolicy === "live" && !embed.keptOn?.owner ? source.artifactId : null;
  const updatedAt = source?.updatedAt;
  const { storeId } = useDeviceState();
  const [stored, setStored] = useState<{ artifactId: string; row: Stored } | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!artifactId) return;
    let live = true;
    readDeviceWork(artifactId).catch(() => null).then((row) => {
      if (live) setStored({ artifactId, row });
    });
    return () => {
      live = false;
    };
  }, [artifactId, updatedAt, storeId, asked]);
  const retry = useCallback(() => {
    setStored(null);
    setAsked((times) => times + 1);
  }, []);
  const shown = useMemo(() => {
    if (!artifactId || stored?.artifactId !== artifactId) return embed;
    if (!stored.row || stored.row.content === undefined || stored.row.content === null)
      return { ...embed, keptOn: embed.keptOn ?? {} };
    return {
      ...embed,
      keptOn: undefined,
      source: {
        ...embed.source!,
        snapshot: {
          ...embed.source!.snapshot,
          title: stored.row.title ?? embed.source!.title,
          content: stored.row.content,
        },
      },
    };
  }, [artifactId, embed, stored]);
  return { embed: shown, reading: Boolean(artifactId) && stored?.artifactId !== artifactId, retry };
}
