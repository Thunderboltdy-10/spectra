"use client";

import { useState, type CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/icons";
import { SpectraMark } from "@/components/spectra-mark";
import { toast } from "@/components/ui/toast";
import type { ProposalRead } from "../../../../convex/proposals";
import { presentNode, presentWork, type PresentedWorkType } from "../artifacts/presentation";
import { useWorkPreviews } from "../artifacts/use-work-previews";
import { openWorkInSide } from "../components/side-open";
import { WorkCardBody, workCardStyle } from "../components/work-card";
import { workspaceInk } from "../organization/node-identity";
import { coverInk, useEngravingFor } from "../organization/workspace-engraving";
import { Engraving } from "../organization/workspace-motif";
import { dueWords } from "../work/continue-card";
import { ProposalCard } from "./proposal-card";
import { answeredWords, failureWords, itemsWords, proposalLine, suggestionLine } from "./proposal-words";
import { SetUpCard } from "./setup-card";
import { suggestionKind } from "./suggestions";
import { useOpenDone, useProposalAnswers, type Answered } from "./use-proposals";

/*
 * A suggestion as one more of the things it stands among (docs/product/PROPOSALS.md):
 * the same card in the same grid, with a dashed edge because it isn't there
 * yet, and its answer on it. A press on the card shows all of it, where parts
 * can be left out or named differently. Its answer is a word at the side with
 * Undo, and what was accepted takes its place in the grid.
 */

type Props = { proposal: ProposalRead; /** Told the answer instead of a word at the side. */ onAnswered?: (answered: Answered) => void };

function useSuggestion({ proposal, onAnswered }: Props) {
  const { answer, takeBack } = useProposalAnswers();
  const show = useOpenDone();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const tell = (given: Answered) => {
    setOpen(false);
    if (onAnswered) return onAnswered(given);
    const { done } = given;
    toast.success(
      <span>
        {answeredWords(given)}{" "}
        {done ? (
          <button type="button" className="today-link" onClick={() => show(done)}>
            Open
          </button>
        ) : null}
      </span>,
      {
        id: `suggestion:${given.proposalId}`,
        duration: 12_000,
        // A setup they said no to isn't kept, so there is nothing to bring back.
        ...(given.setUp && !given.accepted
          ? {}
          : { action: { label: "Undo", onClick: () => void takeBack(given).catch((error: unknown) => toast.error(failureWords(error))) } }),
      },
    );
  };
  const respond = (accept: boolean) => {
    setBusy(true);
    answer(proposal.proposalId, accept).then(tell, (error: unknown) => {
      setBusy(false);
      toast.error(failureWords(error));
    });
  };
  return { busy, respond, open, setOpen, tell };
}

function Whole({ proposal, suggestion: { open, setOpen, tell } }: { proposal: ProposalRead; suggestion: ReturnType<typeof useSuggestion> }) {
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-[760px]" aria-describedby={undefined}>
        <DialogTitle className={proposal.setUp ? "sr-only" : "pr-10"}>{proposalLine(proposal).does}</DialogTitle>
        <div className="proposals">
          {proposal.setUp ? <SetUpCard proposal={proposal} setUp={proposal.setUp} onAnswered={tell} /> : <ProposalCard proposal={proposal} onAnswered={tell} onLook={() => setOpen(false)} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Says it is Spectra's idea and not theirs yet, on the edge of whatever it stands on. */
const Mark = () => (
  <span aria-hidden className="suggested-mark">
    <SpectraMark size={14} />
    Suggested
  </span>
);

const PAPERS = 2;
type Paper = { _id: string; blueprintKey: PresentedWorkType; title: string; updatedAt: number; read: boolean };

/** What would stand out of it: a work's artifacts, or the first things that would go in. */
function papersOf({ works, places, renames }: ProposalRead): Paper[] {
  const own = works.length > 1 ? works.flatMap(({ artifacts }) => artifacts.slice(0, 1)) : (works[0]?.artifacts ?? []);
  if (own.length) return own.slice(0, PAPERS).map(({ artifactId, title, type, updatedAt }) => ({ _id: String(artifactId), blueprintKey: type as PresentedWorkType, title, updatedAt, read: true }));
  const items = places.flatMap((place) => place.items);
  const things = items.length ? items : renames.map((each) => ({ ...each, title: each.from, artifactId: undefined, updatedAt: 0 }));
  return things.slice(0, PAPERS).map(({ id, artifactId, title, typeKey, updatedAt }) => ({ _id: artifactId ?? id, blueprintKey: (typeKey ?? "document") as PresentedWorkType, title, updatedAt: updatedAt ?? 0, read: Boolean(artifactId) }));
}

const hueOf = (paper: Paper | undefined) => (paper ? (presentWork(paper.blueprintKey, paper.title) ?? presentWork("resource")).color : "var(--text-tertiary)");

/** Among the works, and on Home whatever it would make: the size and make of a work's card. */
export function SuggestionCard(props: Props) {
  const { proposal } = props;
  const suggestion = useSuggestion(props);
  const kind = suggestionKind(proposal);
  const made = proposal.places.find((place) => place.isNew);
  const [work] = proposal.works;
  const papers = papersOf(proposal);
  const previewOf = useWorkPreviews(papers.filter((paper) => paper.read));
  const { title, line, next } = suggestionLine(proposal);
  const due = proposal.works.length === 1 && work?.dueDay ? dueWords(work.dueDay, work.dueTime) : null;
  const motif = useEngravingFor(kind === "workspace" ? made!.name : "");
  // Many things at once are looked at before they are taken on.
  const many = Boolean(proposal.setUp) || proposal.works.length > 1;
  const ink = kind === "workspace" ? "var(--class-ink)" : kind === "folder" ? "var(--folder-kraft)" : null;
  return (
    <article
      className="unit-card suggestion"
      data-proposed
      data-of={kind}
      aria-label={`Suggested: ${title}`}
      style={{ ...(kind === "workspace" ? coverInk(workspaceInk(made!.color)) : {}), "--sleeve-a": ink ?? hueOf(papers[0]), "--sleeve-b": ink ?? hueOf(papers[1] ?? papers[0]) } as CSSProperties}
    >
      <button type="button" className="unit-card-open" aria-label={`Look at ${title}`} onClick={() => suggestion.setOpen(true)} />
      {/* What isn't an artifact has nothing to read on it, so only its top stands out. */}
      <div className="unit-card-papers" data-count={papers.length} data-low={papers.every((paper) => !paper.read) || undefined}>
        {papers.map((paper) => (
          <button
            key={paper._id}
            type="button"
            className="unit-card-paper"
            style={workCardStyle(paper.blueprintKey, null, paper.title)}
            aria-label={paper.read ? `Open ${paper.title}` : `Look at ${title}`}
            title={paper.title}
            onClick={() => (paper.read ? openWorkInSide(paper._id) : suggestion.setOpen(true))}
          >
            <WorkCardBody bare type={paper.blueprintKey} title={paper.title} preview={paper.read ? previewOf(paper) : undefined} />
          </button>
        ))}
      </div>
      <span aria-hidden className="unit-card-sleeve" onClick={() => suggestion.setOpen(true)}>
        <Mark />
      </span>
      {kind === "workspace" ? (
        <span aria-hidden className="suggestion-engraving">
          <Engraving key={motif} motif={motif} seed={made!.id} />
        </span>
      ) : null}
      <div className="unit-card-words">
        <h3 className="unit-card-title">{title}</h3>
        {due ? (
          <span className="unit-card-due" data-soon={due.soon || undefined}>
            {due.short}
          </span>
        ) : null}
        <p className="unit-card-line">
          {line ? <span>{line} </span> : null}
          {next ? <strong>Next: {next}</strong> : null}
        </p>
      </div>
      <div className="unit-card-foot">
        {many ? (
          <Button variant="primary" onClick={() => suggestion.setOpen(true)}>
            <Icon name="openFull" size={16} />
            See all of it
          </Button>
        ) : (
          <Button variant="primary" className="proposal-accept" disabled={suggestion.busy} onClick={() => suggestion.respond(true)}>
            <Icon name="check" size={16} />
            Accept
          </Button>
        )}
        <Button variant="ghost" disabled={suggestion.busy} onClick={() => suggestion.respond(false)}>
          {many ? "Not now" : "Decline"}
        </Button>
      </div>
      <Whole proposal={proposal} suggestion={suggestion} />
    </article>
  );
}

/** In an artifact's About: what is suggested for it, in a line, with its answer. */
export function SuggestionLine({ does, ...props }: Props & { does: string }) {
  const { proposal } = props;
  const suggestion = useSuggestion(props);
  const others = proposal.places.flatMap((place) => place.items).length + proposal.renames.length + proposal.works.flatMap((work) => work.artifacts).length - 1;
  return (
    <div className="suggestion-line" data-proposed role="group" aria-label={`Suggested: ${does}`}>
      <Mark />
      <p>
        <strong>{does}</strong>
        {proposal.why ? <span>{proposal.why}</span> : null}
      </p>
      <div>
        <button type="button" className="suggestion-press proposal-accept" disabled={suggestion.busy} onClick={() => suggestion.respond(true)}>
          Accept
        </button>
        <button type="button" className="suggestion-press" disabled={suggestion.busy} onClick={() => suggestion.respond(false)}>
          Decline
        </button>
        {others > 0 ? (
          <button type="button" className="suggestion-press" onClick={() => suggestion.setOpen(true)}>
            See all of it
          </button>
        ) : null}
      </div>
      <Whole proposal={proposal} suggestion={suggestion} />
    </div>
  );
}

/** Among the workspaces or the folders: a cover or a folder like theirs. */
export function SuggestedPlace(props: Props) {
  const { proposal } = props;
  const suggestion = useSuggestion(props);
  const kind = suggestionKind(proposal);
  const made = proposal.places.find((place) => place.isNew);
  const cover = kind === "workspace";
  const motif = useEngravingFor(cover ? made!.name : "");
  const title = made?.name ?? proposalLine(proposal).does;
  const items = proposal.places.flatMap((place) => place.items);
  const sheets = (items.length ? items : proposal.renames.map((each) => ({ ...each, title: each.from }))).slice(0, 2);
  const foot = (
    <>
      <button type="button" className="suggestion-press proposal-accept" disabled={suggestion.busy} aria-label={`Accept ${title}`} onClick={() => suggestion.respond(true)}>
        Accept
      </button>
      <button type="button" className="suggestion-press" disabled={suggestion.busy} aria-label={`Decline ${title}`} onClick={() => suggestion.respond(false)}>
        Decline
      </button>
      {made && items.length ? <span className="suggestion-count">{itemsWords(items.length)}</span> : null}
    </>
  );
  const press = <button type="button" className="suggestion-open" aria-label={`Look at the suggestion: ${title}`} title={proposal.why} onClick={() => suggestion.setOpen(true)} />;
  return (
    <>
      {cover ? (
        <div className="suggested-cover">
        <div className="space-cover suggestion" data-proposed role="group" aria-label={`Suggested space: ${title}`} style={coverInk(workspaceInk(made!.color))}>
          <Engraving key={motif} motif={motif} seed={made!.id} />
          {press}
          <span className="workspace-cover-name">{title}</span>
          <span className="workspace-cover-foot">{foot}</span>
        </div>
        <Mark />
        </div>
      ) : (
        <div className="folder-card suggestion" data-proposed role="group" aria-label={`Suggested: ${title}`}>
          <span className="folder-card-sheets" data-count={sheets.length}>
            {sheets.map((item) => {
              const look = presentNode(item.typeKey ?? "document", item.title);
              const { artifactId } = item;
              return (
                <button key={item.id} type="button" className="folder-card-sheet" title={item.title} aria-label={artifactId ? `Open ${item.title}` : `Look at the suggestion: ${title}`} style={{ "--sheet-hue": look.color } as CSSProperties} onClick={() => (artifactId ? openWorkInSide(artifactId) : suggestion.setOpen(true))}>
                  <Icon name={look.glyph} size={11} />
                  <span>{item.title}</span>
                </button>
              );
            })}
          </span>
          <span className="folder-card-front">
            <Mark />
            {press}
            <span className="folder-card-name">{title}</span>
            <span className="folder-card-meta">{foot}</span>
          </span>
        </div>
      )}
      <Whole proposal={proposal} suggestion={suggestion} />
    </>
  );
}
