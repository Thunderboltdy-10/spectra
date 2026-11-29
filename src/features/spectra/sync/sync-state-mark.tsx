"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons/icon";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { SOURCE_LOOK, SYNC_STATES, SYNCING_SHOWS_AFTER_MS, cueShows, type SyncCue, type SyncSource } from "./states";

/** The hover words for a cue: the state's word, then why, when there's a reason. */
export function cueWords(cue: SyncCue): string {
  const look = SYNC_STATES[cue.state];
  const word = cue.state === "syncing" && cue.count && cue.count > 1 ? `${look.word} ${cue.count}` : look.word;
  return cue.why ? `${word}: ${cue.why}` : word;
}

/**
 * One synced thing's state as a single glyph beside its name, with the
 * source muted next to it. Synced draws nothing; Syncing waits two seconds
 * before it appears so a quick save never flickers. The word shows on hover.
 */
export function SyncStateMark({
  cue,
  source,
  className,
}: {
  cue: SyncCue | null | undefined;
  source?: SyncSource;
  className?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  const waitingToShow = cue?.state === "syncing" && cue.since !== undefined && !cueShows(cue, now);
  useEffect(() => {
    if (!waitingToShow || cue?.since === undefined) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, cue.since + SYNCING_SHOWS_AFTER_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [waitingToShow, cue?.since]);

  const shows = cue ? cueShows(cue, now) : false;
  if (!shows && !source) return null;
  const look = cue ? SYNC_STATES[cue.state] : null;
  const words = cue && shows ? cueWords(cue) : null;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1", className)} data-sync-state={cue?.state ?? "synced"}>
      {shows && look?.glyph && words ? (
        <Tooltip label={words}>
          <span className="inline-flex items-center gap-0.5" tabIndex={0} aria-label={words} role="img">
            <Icon name={look.glyph} size={14} accent={look.accent} animate={cue?.state === "syncing"} />
            {cue?.state === "syncing" && cue.count && cue.count > 1 ? (
              <span className="text-micro tabular-nums text-[var(--text-tertiary)]">{cue.count}</span>
            ) : null}
          </span>
        </Tooltip>
      ) : null}
      {source ? (
        <Tooltip label={SOURCE_LOOK[source].word}>
          <span className="inline-flex text-[var(--text-tertiary)]" tabIndex={-1} aria-label={SOURCE_LOOK[source].word} role="img">
            <Icon name={SOURCE_LOOK[source].glyph} size={13} />
          </span>
        </Tooltip>
      ) : null}
    </span>
  );
}
