"use client";

import { Eye } from "@/components/icons/glyph-icons";
import { useFollowAi } from "../collaboration/follow-ai";
import { useWatch, type Watch } from "../collaboration/use-watch";

/** Spectra takes the page for this task; pressing it again, or doing anything yourself, takes it back. */
export function WatchButton({ watch }: { watch: Watch }) {
  return (
    <button
      type="button"
      data-spectra-follow-control=""
      onClick={watch.toggle}
      className="spectra-follow-toggle pointer-events-auto shrink-0"
      data-following={watch.watching ? "true" : undefined}
      aria-pressed={watch.watching}
    >
      <Eye className="h-3.5 w-3.5" />
      <span>{watch.label}</span>
    </button>
  );
}

/** Over the island while the page is Spectra's, or was a moment ago: the thread it belongs to may be covered by what it opened. */
export function WatchPill() {
  const { following, followedActorId, leftActorId } = useFollowAi();
  const watch = useWatch(following ? followedActorId : leftActorId);
  if (!following && !leftActorId) return null;
  return (
    <div className="absolute bottom-full mb-1">
      <WatchButton watch={watch} />
    </div>
  );
}
