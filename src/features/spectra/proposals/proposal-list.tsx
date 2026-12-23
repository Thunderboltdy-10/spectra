"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import type { ProposalRead } from "../../../../convex/proposals";
import { ProposalCard } from "./proposal-card";
import { SetUpCard } from "./setup-card";
import { answeredWords, failureWords, proposalLine } from "./proposal-words";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { useOpenDone, useProposalAnswers, useProposals, useProposalsAt, type Answered } from "./use-proposals";

/*
 * Proposals where they show: the first one drawn whole, the others a line
 * each until they are pressed. An answer leaves one line behind with Open and
 * Undo, so nothing jumps to somewhere else on the screen.
 */
export function ProposalList({ proposals, onOpen, onAnswered, onUndone }: {
  proposals: readonly ProposalRead[];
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
    setAnswers((now) => [...now, given]);
    onAnswered?.(given);
  };

  return (
    <div className="proposals">
      {past.map(({ proposalId, title, done, setUp }) => (
        <Done key={proposalId} given={{ proposalId, title, accepted: true, also: [], done, ...(setUp ? { setUp: true } : {}) }} onOpen={onOpen} />
      ))}
      {answers.map((given) => (
        <Done
          key={given.proposalId}
          given={given}
          onOpen={onOpen}
          // A setup they said no to isn't kept, so there is nothing to bring back.
          onUndo={given.setUp && !given.accepted ? undefined : () => {
            setFailed(null);
            takeBack(given).then(
              () => {
                setAnswers((now) => now.filter((other) => other !== given));
                onUndone?.();
              },
              (error: unknown) => setFailed(failureWords(error)),
            );
          }}
        />
      ))}
      {failed ? (
        <p role="alert" className="proposal-note" data-failed>
          {failed}
        </p>
      ) : null}
      {open.map((proposal) =>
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

/** On Home: everything waiting, whatever it is about. */
export function HomeProposals() {
  const proposals = useProposals();
  return <Section proposals={proposals} title="Suggested for your Library" />;
}

/** In the Library, at the place they are about. */
export function PlaceProposals({ nodeId }: { nodeId: string | null }) {
  const proposals = useProposalsAt(nodeId);
  return <Section key={nodeId ?? "top"} proposals={proposals} title="Suggested here" />;
}

function Section({ proposals, title }: { proposals: readonly ProposalRead[]; title: string }) {
  const open = useOpenDone();
  // Once there was one, the section stays for the line its answer leaves.
  const [had, setHad] = useState(false);
  if (proposals.length && !had) setHad(true);
  if (!proposals.length && !had) return null;
  return (
    <section aria-label={title} className="proposal-section">
      {proposals.length ? <h2>{title}</h2> : null}
      <ProposalList proposals={proposals} onOpen={open} />
    </section>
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
      <ProposalList proposals={here} onOpen={open} />
    </div>
  );
}
