"use client";

import { followAiActor, hasEnded, useFollowAi } from "./follow-ai";

export type Watch = {
  watching: boolean;
  /** What the button says: it starts, ends, or goes back to watching this run. */
  label: "Watch" | "Stop watching" | "Back to Spectra";
  toggle: () => void;
};

/** The one Watch button's words and press, for a run, wherever it stands. */
export function useWatch(runId: string | null | undefined): Watch {
  const follow = useFollowAi();
  const watching = follow.following && (!runId || follow.followedActorId === null || follow.followedActorId === runId);
  const actor = runId ?? [follow.leftActorId, follow.location?.actorId].find((id) => id && !hasEnded(id)) ?? null;
  return {
    watching,
    label: watching ? "Stop watching" : actor && follow.leftActorId === actor ? "Back to Spectra" : "Watch",
    toggle: () => {
      if (watching) followAiActor(null);
      else if (actor) followAiActor(actor);
      else follow.setFollowing(true);
    },
  };
}
