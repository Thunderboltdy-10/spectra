"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useAction, useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { ProposalRead } from "../../../../convex/proposals";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { continueWork } from "../work-units/open-work";

const LOOKED_KEY = "spectra.proposals.looked";
const LOOK_EVERY_MS = 3 * 60 * 60 * 1_000;
const NONE: readonly ProposalRead[] = [];

/** What an answer came to, for the line that takes the card's place. */
export type Answered = { proposalId: string; title: string; accepted: boolean; also: Array<{ proposalId: string; title: string }>; done?: ProposalRead["done"]; /** The first setup from ChatGPT or Claude. */ setUp?: true };

/**
 * Everything waiting for an answer. While few wait, Spectra looks for something
 * itself, every few hours at most and only while someone is here to see it; the
 * server does nothing when nothing came in since (convex/proposals.ts, `look`).
 */
export function useProposals(on = true): readonly ProposalRead[] {
  const waiting: ProposalRead[] | undefined = useQuery(api.proposals.pending, useAuthedArgs(on ? {} : "skip"));
  const look = useAction(api.proposals.look);
  const few = waiting !== undefined && waiting.length < 3;
  useEffect(() => {
    if (!few) return;
    let since: number;
    try {
      since = Number(window.localStorage.getItem(LOOKED_KEY) ?? 0) || 0;
      if (Date.now() - since < LOOK_EVERY_MS) return;
      // Written first: one that fails waits for tomorrow like one that found nothing.
      window.localStorage.setItem(LOOKED_KEY, String(Date.now()));
    } catch {
      return;
    }
    void look({ since }).catch(() => undefined);
  }, [few, look]);
  return waiting ?? NONE;
}

/** Those about one place in the Library; without a place, its top, with what is about no place at all. */
export function useProposalsAt(nodeId: string | null) {
  const all = useProposals();
  return useMemo(() => all.filter(({ at, setUp }) => !setUp && (at.some((place) => (place ?? null) === nodeId) || (nodeId === null && !at.length))), [all, nodeId]);
}

export function useProposalAnswers() {
  const send = useMutation(api.proposals.answer);
  const undo = useMutation(api.proposals.undo);
  const answer = useCallback(
    async (proposalId: string, accept: boolean, choice: { leaveOut?: string[]; name?: string } = {}): Promise<Answered> => {
      const { title, also, done, setUp } = await send({ proposalId, accept, ...choice });
      return { proposalId, title, accepted: accept, also, ...(done ? { done } : {}), ...(setUp ? { setUp: true as const } : {}) };
    },
    [send],
  );
  const takeBack = useCallback((given: Answered) => undo({ proposalIds: [given.proposalId, ...[...given.also].reverse().map((base) => base.proposalId)] }), [undo]);
  return { answer, takeBack };
}

/** Where what was accepted is: its new place, or the work. */
export function useOpenDone() {
  const router = useRouter();
  return useCallback(
    (done: NonNullable<ProposalRead["done"]>) => {
      if (done.nodeId) router.push(placeAddress(done.nodeId));
      else if (done.workUnitId) continueWork(done.workUnitId, "overview");
      // A first setup spreads over Spectra: opens on what there is most to see of.
      else router.push(!done.added || done.added.subjects ? "/library" : done.added.works ? "/" : done.added.dates ? "/calendar" : "/profile");
    },
    [router],
  );
}

export const placeAddress = (nodeId: string) => `/library?nodeId=${encodeURIComponent(nodeId)}`;
