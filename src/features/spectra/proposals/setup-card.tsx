"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons";
import type { SetUpRead } from "../../../../convex/proposalSetup";
import type { ProposalRead } from "../../../../convex/proposals";
import { coverInk, useEngravingFor } from "../organization/workspace-engraving";
import { Engraving } from "../organization/workspace-motif";
import { workspaceInk } from "../organization/node-identity";
import { dueWords } from "../work/continue-card";
import { failureWords } from "./proposal-words";
import { useProposalAnswers, type Answered } from "./use-proposals";

/*
 * What ChatGPT or Claude already knows about someone, drawn once to be added
 * in one press (docs/product/PROPOSALS.md): subjects as the covers they would
 * be, then work, dates and lines to remember. All of it is in until pressed.
 */

const ROWS_SHOWN = 5;

export function SetUpCard({ proposal, setUp, onAnswered }: { proposal: ProposalRead; setUp: SetUpRead; onAnswered: (answered: Answered) => void }) {
  const { answer } = useProposalAnswers();
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { subjects, works, dates, facts, assistantName } = setUp;
  const all = [...subjects, ...works, ...dates, ...facts];

  const toggle = (key: string) =>
    setOut((now) => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const respond = async (accept: boolean) => {
    setBusy(true);
    setFailed(null);
    try {
      onAnswered(await answer(proposal.proposalId, accept, accept && out.size ? { leaveOut: [...out] } : {}));
    } catch (error) {
      setFailed(failureWords(error));
      setBusy(false);
    }
  };
  const row = (key: string, lead: ReactNode, words: string, aside?: string) => (
    <Row key={key} kept={!out.has(key)} onToggle={() => toggle(key)} lead={lead} words={words} aside={aside} />
  );

  return (
    <article className="proposal setup-card" aria-labelledby={`setup-${proposal.proposalId}`}>
      <header>
        <h3 id={`setup-${proposal.proposalId}`} className="setup-card-title">
          Your schoolwork, ready to add
        </h3>
        <p className="proposal-why">{assistantName === "Spectra" ? "From what you brought in." : `From what ${assistantName} already knows.`} Press anything to leave it out.</p>
      </header>
      {subjects.length ? (
        <ul className="setup-subjects" aria-label="Workspaces">
          {subjects.map(({ key, name, color }) => (
            <li key={key}>
              <Subject seed={key} name={name} color={color} kept={!out.has(key)} onToggle={() => toggle(key)} />
            </li>
          ))}
        </ul>
      ) : null}
      {works.length || dates.length ? (
        <div className="setup-lists">
          <Rows title="Working on">{works.map(({ key, title, dueDay }) => row(key, <Icon name="work" size={16} />, title, dueDay ? dueWords(dueDay)?.short : undefined))}</Rows>
          <Rows title="Dates">{dates.map(({ key, title, startAt, allDay, timezone }) => row(key, <time dateTime={new Date(startAt).toISOString()}>{dayWords(startAt, timezone)}</time>, title, allDay ? undefined : timeWords(startAt, timezone)))}</Rows>
        </div>
      ) : null}
      <Rows title="To remember">{facts.map(({ key, text }) => row(key, <Icon name="memory" size={16} />, text))}</Rows>
      {failed ? (
        <p role="alert" className="proposal-note" data-failed>
          {failed}
        </p>
      ) : null}
      <div className="proposal-foot">
        <Button variant="primary" className="proposal-accept" disabled={busy || all.every(({ key }) => out.has(key))} onClick={() => void respond(true)}>
          Add to Spectra
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void respond(false)}>
          Not now
        </Button>
      </div>
    </article>
  );
}

const dayWords = (at: number, timeZone: string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone });
const timeWords = (at: number, timeZone: string) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });

/** A subject as the cover its workspace would have. */
function Subject({ seed, name, color, kept, onToggle }: { seed: string; name: string; color?: string; kept: boolean; onToggle: () => void }) {
  const motif = useEngravingFor(name);
  return (
    <button type="button" role="checkbox" aria-checked={kept} title={kept ? "Leave it out" : "Put it back"} className="workspace-cover setup-subject" data-proposed style={coverInk(workspaceInk(color))} onClick={onToggle}>
      <Engraving key={motif} motif={motif} seed={seed} />
      <span className="workspace-cover-name">{name}</span>
    </button>
  );
}

function Rows({ title, children }: { title: string; children: ReactNode[] }) {
  const [all, setAll] = useState(false);
  if (!children.length) return null;
  // One more line is no longer than saying there is one.
  const folds = children.length > ROWS_SHOWN + 1;
  return (
    <section className="setup-rows">
      <h4>{title}</h4>
      <ul>
        {all || !folds ? children : children.slice(0, ROWS_SHOWN)}
        {folds ? (
          <li>
            <button type="button" className="proposal-more" aria-expanded={all} onClick={() => setAll((now) => !now)}>
              {all ? "Show fewer" : `${children.length - ROWS_SHOWN} more`}
            </button>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

function Row({ kept, onToggle, lead, words, aside }: { kept: boolean; onToggle: () => void; lead: ReactNode; words: string; aside?: string }) {
  return (
    <li>
      <button type="button" role="checkbox" aria-checked={kept} title={kept ? "Leave it out" : "Put it back"} className="setup-row" onClick={onToggle}>
        <span className="setup-row-lead">{lead}</span>
        <span className="setup-row-words">{words}</span>
        {aside ? <span className="setup-row-aside">{aside}</span> : null}
      </button>
    </li>
  );
}
