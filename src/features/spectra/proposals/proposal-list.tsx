"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import type { ProposalRead } from "../../../../convex/proposals";
import { ProposalCard } from "./proposal-card";
import { SetUpCard } from "./setup-card";
import { SuggestionCard } from "./suggestion-card";
import { answeredWords, failureWords, proposalLine } from "./proposal-words";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { useOpenDone, useProposalAnswers, type Answered } from "./use-proposals";

/*
 * Proposals in a conversation: one is drawn whole, several stand side by side
 * as cards (in ChatGPT and Claude, the others a line each until pressed). On
 * Home and in the Library each is a card among the others (suggestion-card.tsx). An answer leaves one line behind with Open and
 * Undo, so nothing jumps to somewhere else on the screen.
 */
/** What was answered since this tab opened: its Undo stays when the card is drawn anew, as when the reply it came with is saved. */
const answeredHere = new Map<string, Answered>();

export function ProposalList({ proposals, onOpen, onAnswered, onUndone, cards = false }: {
  proposals: readonly ProposalRead[];
  /** Several stand side by side as cards, a press away from the whole drawing. */
  cards?: boolean;
  onOpen: (done: NonNullable<ProposalRead["done"]>, title: string) => void;
  onAnswered?: (answered: Answered) => void;
  onUndone?: () => void;
}) {
  const { takeBack } = useProposalAnswers();
  const [answers, setAnswers] = useState<Answered[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const settled = new Set(answers.flatMap((given) => [given.proposalId, ...given.also.map((base) => base.proposalId)]));
  const open = proposals.filter((proposal) => proposal.status === "offered" && proposal.alive && !settled.has(proposal.proposalId));
  // Accepted before this was on the screen.
  const past = proposals.filter((proposal) => proposal.status === "accepted" && proposal.done && !settled.has(proposal.proposalId));
  const whole = open.find((proposal) => proposal.proposalId === picked) ?? open[0];
  const settle = (given: Answered) => {
    answeredHere.set(given.proposalId, given);
    setAnswers((now) => [...now, given]);
    onAnswered?.(given);
  };

  const undo = (given: Answered) => {
    setFailed(null);
    takeBack(given).then(
      () => {
        answeredHere.delete(given.proposalId);
        setAnswers((now) => now.filter((other) => other.proposalId !== given.proposalId));
        onUndone?.();
      },
      (error: unknown) => setFailed(failureWords(error)),
    );
  };

  return (
    <div className="proposals">
      {past.map(({ proposalId, title, done, setUp }) => (
        <Done key={proposalId} given={{ proposalId, title, accepted: true, also: [], done, ...(setUp ? { setUp: true } : {}) }} onOpen={onOpen} onUndo={answeredHere.has(proposalId) ? () => undo(answeredHere.get(proposalId)!) : undefined} />
      ))}
      {answers.map((given) => (
        <Done
          key={given.proposalId}
          given={given}
          onOpen={onOpen}
          // A setup they said no to isn't kept, so there is nothing to bring back.
          onUndo={given.setUp && !given.accepted ? undefined : () => undo(given)}
        />
      ))}
      {failed ? (
        <p role="alert" className="proposal-note" data-failed>
          {failed}
        </p>
      ) : null}
      {cards && open.length > 1 ? (
        <div className="unit-desk proposal-desk">
          {open.map((proposal) => (
            <SuggestionCard key={proposal.proposalId} proposal={proposal} onAnswered={settle} />
          ))}
        </div>
      ) : null}
      {(cards && open.length > 1 ? [] : open).map((proposal) =>
        proposal !== whole ? (
          <Row key={proposal.proposalId} proposal={proposal} onPick={() => setPicked(proposal.proposalId)} />
        ) : proposal.setUp ? (
          <SetUpCard key={proposal.proposalId} proposal={proposal} setUp={proposal.setUp} onAnswered={settle} />
        ) : (
          <ProposalCard key={proposal.proposalId} proposal={proposal} onAnswered={settle} />
        ),
      )}
    </div>
  );
}

function Row({ proposal, onPick }: { proposal: ProposalRead; onPick: () => void }) {
  const { icon, does, about } = proposalLine(proposal);
  return (
    <button type="button" className="proposal-row" onClick={onPick}>
      <Icon name={icon} size={16} />
      <span className="proposal-row-title">{does}</span>
      <span className="proposal-row-why">{about}</span>
    </button>
  );
}

function Done({ given, onOpen, onUndo }: { given: Answered; onOpen: (done: NonNullable<ProposalRead["done"]>, title: string) => void; onUndo?: () => void }) {
  const { done } = given;
  return (
    <p className="proposal-done" role="status">
      <Icon name={given.accepted ? "check" : "close"} size={15} />
      <span className="min-w-0">{answeredWords(given)}</span>
      {done ? (
        <button type="button" className="today-link" onClick={() => onOpen(done, given.title)}>
          Open
        </button>
      ) : null}
      {onUndo ? (
        <button type="button" className="today-link" onClick={onUndo}>
          Undo
        </button>
      ) : null}
    </p>
  );
}

/** Under the reply that made them. */
export function ReplyProposals({ threadId, runId }: { threadId: string | null | undefined; runId: string | null | undefined }) {
  const all: ProposalRead[] | undefined = useQuery(api.proposals.inThread, useAuthedArgs(threadId && runId ? { threadId } : "skip"));
  const open = useOpenDone();
  // Kept once shown, so declining it leaves its line with Undo.
  const [had, setHad] = useState(false);
  const here = (all ?? []).filter((proposal) => proposal.runId === runId);
  if (here.length && !had) setHad(true);
  if (!here.length && !had) return null;
  return (
    <div className="reply-proposals">
      <ProposalList cards proposals={here} onOpen={open} />
    </div>
  );
}
