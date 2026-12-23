import { proposedRef } from "../../../../../../shared/proposals";

/*
 * What the AI hears back about a proposal (docs/product/PROPOSALS.md), here
 * and in an outside assistant.
 */

export type ProposalOfferAnswer = { proposalId: string | null; reason: null | "declined" | "exists" | "waiting"; workUnitId?: string; places: Array<{ key: string; name: string }>; leftOut: number };
export type ProposalAnswered = {
  proposalId: string;
  title: string;
  status: string;
  also: Array<{ proposalId: string; title: string }>;
  done?: { nodeId?: string; kind?: string; workUnitId?: string; moved: number; renamed: number };
};

const NOT_OFFERED = {
  declined: "Not shown: they turned down the same thing before. Don't raise it again unless they do.",
  exists: "Not shown: it is that way already, or a work already holds all of these.",
  waiting: "Not shown: another one is waiting for their answer.",
} as const;

export function proposedResult(answer: ProposalOfferAnswer) {
  const leftOut = answer.leftOut > 0 ? { leftOut: `${answer.leftOut} could not go in it: already there, not theirs to move, or placed by the school sync.` } : {};
  if (!answer.proposalId) return { ok: true, offered: false, message: NOT_OFFERED[answer.reason ?? "exists"], ...(answer.workUnitId ? { workId: answer.workUnitId } : {}), ...leftOut };
  const { proposalId } = answer;
  return {
    ok: true,
    offered: true,
    proposalId,
    ...(answer.places.length ? { places: answer.places.map(({ key, name }) => ({ name, into: proposedRef(proposalId, key) })) } : {}),
    ...leftOut,
    message: "It is drawn under your reply, and waits on Home and in their Library, with Accept and Decline. Nothing has changed: don't say it is done, list it again in words or ask whether to go ahead. To build on a new place before they answer, use its into value in another proposal.",
  };
}

export function answeredResult(answer: ProposalAnswered) {
  if (answer.status !== "accepted") return { ok: true, title: answer.title, message: "Declined. Nothing changed." };
  return {
    ok: true,
    title: answer.title,
    ...(answer.done?.nodeId ? { nodeId: answer.done.nodeId } : {}),
    ...(answer.done?.workUnitId ? { workId: answer.done.workUnitId } : {}),
    moved: answer.done?.moved ?? 0,
    renamed: answer.done?.renamed ?? 0,
    ...(answer.also.length ? { alsoAccepted: answer.also.map((base) => base.title) } : {}),
    message: "Done, and they can undo it.",
  };
}
