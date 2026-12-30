"use client";

import { memo, useCallback, type CSSProperties, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { WorkFlap } from "@/features/spectra/work-units/finish/work-flap";
import type { Part } from "./film/script";
import { FRIEND, type Subject } from "./film/subjects";
import { AgentMaker, AgentNotes, Agents } from "./agents";
import { ManageBacMark } from "./outside/chrome";
import { ManageBac, TaskLine, taskOf } from "./outside/managebac";
import { WordFoot, WordTop } from "./outside/word";
import { Board, Brief, Draft, Notes, Source } from "./sheets";
import { SleeveFront } from "./sleeve";
import { Calendar, IslandField, SchoolTask } from "./windows";
import { DocumentTop } from "./workbars";

/* What stands on the page's stages: a piece of work with everything in it, and the ones that wait beside it. */

const ARROW = "M2.2 1.6 13.4 8 8.2 9.3 5.6 14.2z";
const PRISM = "M8 1.2 14.2 8 8 14.8 1.8 8z";

function Hand({ who, name, ai = false }: { who: string; name: string; ai?: boolean }) {
  return (
    <span className="wk-hand" data-hand={who} aria-hidden>
      <svg viewBox="0 0 16 16" width="22" height="22">
        <path d={ai ? PRISM : ARROW} fill="currentColor" stroke="#fff" strokeWidth="0.9" strokeLinejoin="round" />
      </svg>
      <span>{name}</span>
    </span>
  );
}

/** Where each paper comes from, by the mark its program is known by. */
const FROM = [
  <ManageBacMark key="0" />,
  <svg key="1" viewBox="0 0 16 16" width="16" height="16"><path d="M3 .5h7l3.5 3.5v11.5H3z" fill="#fff" stroke="#b9b4ac" /><rect y="6.5" width="13" height="6.5" rx="1.2" fill="#d93025" /><path d="M2 11.5V8h1a1 1 0 0 1 0 2H2m3.5-2v3.5h.6a1.7 1.7 0 0 0 0-3.5zM11 8H9.300v3.5m0-1.7h1.400" fill="none" stroke="#fff" strokeWidth="0.9" /></svg>,
  <Icon key="2" name="document" style={{ color: "var(--type-document)" }} size={18} />,
  <Icon key="3" name="whiteboard" size={18} />,
  <Icon key="4" name="onenote" size={18} />,
];

function Page({ children }: { children: ReactNode }) {
  return (
    <div className="wk-page" data-k="page">
      {children}
    </div>
  );
}

const wordsIn = ({ draft }: Subject) => Object.values({ ...draft, clearer: "" }).join(" ").split(/\s+/).filter(Boolean).length;

/** The draft as Spectra shows it, with its header, at any size. */
function DraftSheet({ subject, name }: { subject: Subject; name: string }) {
  return (
    <>
      <div className="wk-doc-top" data-k="doc-top"><DocumentTop title={name} /></div>
      <Page><Draft subject={subject} look="spectra" /></Page>
    </>
  );
}

/** Another piece of work, in a sleeve like the first one's, waiting to be taken. */
export const Waiting = memo(function Waiting({ subject, name, done, at, onTake }: { subject: Subject; name: string; done: boolean; /** Its place, or -1 while it is the one at the front. */ at: number; onTake: (at: number) => void }) {
  return (
    <div className="wk-other" data-other={at < 0 ? undefined : at} data-away={at < 0 || undefined} style={{ "--wk-a": subject.colours[0], "--wk-b": subject.colours[1] } as CSSProperties}>
      <div aria-hidden>
        <div className="wk-sleeve-back" data-body="back" />
        <div className="wk-sleeve-flap" data-body="flap"><WorkFlap /></div>
        <div className="wk-sheet" data-sheet="0"><Brief subject={subject} name={name} /></div>
        <div className="wk-sheet" data-sheet="1"><Source subject={subject} /></div>
        <div className="wk-doc" data-sheet="2">
          <span className="wk-doc-mat" />
          <div className="wk-view" data-view="spectra"><DraftSheet subject={subject} name={name} /></div>
        </div>
        <div className="wk-sheet wk-sheet-board" data-sheet="3"><Board subject={subject} /></div>
        <div className="wk-sheet" data-sheet="4"><Notes subject={subject} /></div>
        <div className="wk-sleeve-front" data-body="front"><SleeveFront subject={subject} name={name} /></div>
      </div>
      <button type="button" className="wk-take" onClick={() => onTake(at)} aria-label={done ? `${name}, finished. Open it again` : `Open ${name}`} />
    </div>
  );
});

/** What a scene shows of one piece of work. The score places it; React only fills it in. */
export const World = memo(function World({ subject, name, parts, away = false, live, keep }: { subject: Subject; name: string; parts: readonly Part[]; away?: boolean; live?: ReactNode; keep: (id: string, node: HTMLDivElement | null) => void }) {
  const ref = useCallback((node: HTMLDivElement | null) => keep(subject.id, node), [keep, subject]);
  const has = (part: Part) => parts.includes(part);
  return (
    <div ref={ref} className="wk-world" data-away={away || undefined} aria-hidden style={{ "--wk-a": subject.colours[0], "--wk-b": subject.colours[1] } as CSSProperties}>
      {has("managebac") ? <div className="wk-mb-place" data-k="mb"><ManageBac subject={subject} name={name} /></div> : null}
      {has("task") ? <div className="wk-task-place" data-k="task"><SchoolTask subject={subject} name={name} /></div> : null}
      {has("managebac") ? <div className="wx-ticket" data-k="ticket"><TaskLine task={taskOf(subject, name)} /></div> : null}

      {has("week") ? <Calendar subject={subject} name={name} /> : null}

      {has("sleeve") ? (
        <>
          <div className="wk-sleeve-back" data-body="back" />
          <div className="wk-sleeve-flap" data-body="flap"><WorkFlap /></div>
          <div className="wk-sheet" data-sheet="0"><Brief subject={subject} name={name} /></div>
          <div className="wk-sheet" data-sheet="1"><Source subject={subject} /></div>
          <div className="wk-doc" data-sheet="2">
            <span className="wk-doc-mat" data-k="mat" />
            <div className="wk-view" data-view="spectra">
              <DraftSheet subject={subject} name={name} />
              {has("editor") ? <div className="wk-live" data-k="live">{live}</div> : null}
              {has("agents") ? <i className="wk-scan" data-k="scan" /> : null}
              {has("island") ? <IslandField thread={name} /> : null}
            </div>
            {has("word") ? (
              <>
                <div className="wk-view" data-view="word">
                  <div className="wk-chrome-wrap"><WordTop name={name} /></div>
                  <Page><Draft subject={subject} look="word" /></Page>
                  <div className="wk-foot-wrap"><WordFoot words={wordsIn(subject)} /></div>
                </div>
                <span className="wk-seam" data-k="seam" />
              </>
            ) : null}
          </div>
          <div className="wk-sheet wk-sheet-board" data-sheet="3">
            <Board subject={subject}>
              {[subject.board.you, subject.board.leo].map((note, index) => (
                <span key={note.text} className="wk-board-label" data-k={index ? "label-leo" : "label-you"} style={{ left: `${note.x}%`, top: `${note.y}%`, color: note.ink }}><b /></span>
              ))}
            </Board>
          </div>
          <div className="wk-sheet" data-sheet="4"><Notes subject={subject} /></div>
          <div className="wk-sleeve-front" data-body="front">
            <SleeveFront subject={subject} name={name} />
          </div>
        </>
      ) : null}
      {has("glow") ? <span className="wk-glow" data-k="glow" /> : null}
      {has("agents") ? <Agents subject={subject} /> : null}
      {has("agents") && has("editor") ? (
        <>
          <IslandField thread={subject.agents.reader.name} agent />
          <AgentNotes subject={subject} />
        </>
      ) : null}
      {has("maker") ? <AgentMaker subject={subject} /> : null}

      {has("labels")
        ? subject.labels.map(([title, from], index) => (
            <p key={title} className="wk-label" data-label={index}>
              <b>{title}</b>
              {FROM[index]}{from}
            </p>
          ))
        : null}
      {has("spectra") ? <span className="wk-quote" data-k="quote">{subject.source.key}</span> : null}
      {has("leo") ? <Hand who="leo" name={FRIEND} /> : null}
      {has("you") ? <Hand who="you" name="You" /> : null}
      {has("spectra") ? <Hand who="spectra" name="Spectra" ai /> : null}
    </div>
  );
});

export type Piece = { subject: Subject; name: string; done: boolean };
