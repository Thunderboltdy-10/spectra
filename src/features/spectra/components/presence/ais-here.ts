"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { stableAiActorId } from "../../collaboration/ai-actor-id";
import { followAiActor, getFollowAi } from "../../collaboration/follow-ai";
import { ownAccountId } from "../../collaboration/signature";
import type { CollaborationPresence } from "../../collaboration/types";
import { useWorkDraft } from "../../hand/drafts";
import { isAtWork, ownAiLook } from "../../hand/hand";

/*
 * The AIs at work in an artifact, for its header. An AI has a connection only
 * while it saves an edit, and none while its first words are written on the
 * page, so its frames alone would have it come and go. It is here from its
 * first sign until a while after its last: longer while its task still goes on.
 */

const STAYS_MS = 9_000;
/** One's own, thinking between two edits. */
const THINKS_MS = 45_000;

export const aiActorOf = (person: CollaborationPresence) => stableAiActorId({ clientId: person.clientId, runId: person.runId ?? person.interactionState?.actor?.runId }) ?? person.clientId;
const signOf = (person: CollaborationPresence) => `${person.interactionState?.at ?? 0}|${person.interactionState?.lifecycle ?? ""}|${person.previewSequence ?? ""}|${person.previewPhase ?? ""}`;

/** Someone else's AI says nothing when its task is over: watching it ends once it has been quiet for a while. */
const quiet = new Map<string, ReturnType<typeof setTimeout>>();
function heard(actorId: string) {
  clearTimeout(quiet.get(actorId));
  quiet.set(
    actorId,
    setTimeout(() => {
      quiet.delete(actorId);
      const { followedActorId, leftActorId } = getFollowAi();
      if (followedActorId === actorId || leftActorId === actorId) followAiActor(null);
    }, STAYS_MS),
  );
}

type Seen = { person: CollaborationPresence; sign: string; at: number };

export function useAisHere(presence: readonly CollaborationPresence[], accountId?: string, artifactId = ""): CollaborationPresence[] {
  const seen = useRef(new Map<string, Seen>());
  const [now, setNow] = useState(0);
  const draft = useWorkDraft(artifactId);
  const runId = draft?.runId;

  const here = useMemo(() => {
    const at = Math.max(now, Date.now());
    for (const person of presence) {
      if (person.actorKind !== "ai") continue;
      const actorId = aiActorOf(person);
      const sign = signOf(person);
      const before = seen.current.get(actorId);
      if (before && before.sign === sign) continue;
      seen.current.set(actorId, { person, sign, at });
    }
    const own = accountId ?? ownAccountId();
    // Its first words are written on this page before any of it is in the room.
    if (runId && !seen.current.has(runId))
      seen.current.set(runId, { person: { clientId: `writing:${runId}`, actorKind: "ai", name: ownAiLook().name, runId, ...(own ? { accountId: own } : {}) }, sign: "", at });
    if (runId) seen.current.get(runId)!.at = at;
    for (const [actorId, entry] of seen.current) if (at - entry.at > (isAtWork(actorId) ? THINKS_MS : STAYS_MS)) seen.current.delete(actorId);
    return [...seen.current.values()].map((entry) => entry.person);
  }, [accountId, now, presence, runId]);

  useEffect(() => {
    const own = accountId ?? ownAccountId();
    for (const person of presence) if (person.actorKind === "ai" && person.accountId !== own) heard(aiActorOf(person));
  }, [accountId, presence]);

  const anyone = here.length > 0;
  useEffect(() => {
    if (!anyone) return;
    const timer = setInterval(() => setNow(Date.now()), 2_000);
    return () => clearInterval(timer);
  }, [anyone]);
  return here;
}

