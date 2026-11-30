"use client";

import { useEffect, useRef } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { importNotionTree } from "./cloud-links";

/** A scan that failed waits this long before the Library tries it again. */
const RETRY_MS = 10 * 60_000;

/**
 * New subpages follow a synced Notion page in (docs/workspace/10-sequence.md,
 * the Notion child pages experiment). Notion says a page was made under one a
 * synced folder holds; the next time the Library is open it brings it in, in
 * the background, wherever the person has moved things since.
 */
export function useFollowNewAtSource() {
  const waiting = useQuery(api.sourceMounts.waiting, {});
  const running = useRef(new Map<string, number>());

  useEffect(() => {
    for (const mount of waiting ?? []) {
      if (mount.provider !== "notion") continue;
      const key = `${mount.sourceMountId}:${mount.seenAt}`;
      const last = running.current.get(key);
      if (last !== undefined && (last === 0 || Date.now() - last < RETRY_MS)) continue;
      running.current.set(key, 0);
      importNotionTree({ connectionId: mount.connectionId, pageId: mount.rootExternalId, scan: true })
        .catch(() => running.current.set(key, Date.now()));
    }
  }, [waiting]);
}
