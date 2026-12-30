"use client";

import { forwardRef, useEffect, useRef, useState, type CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { presentById, workTypeMeta, type PresentedWorkType } from "../artifacts/presentation";
import { plainTextFromStored } from "../rich-content/adapters";
import type { IslandTab } from "./island-model";
import { useDrawnIn } from "./card-light";
import { runTabCard } from "./run-tabs";

/*
 * "It's finished" (ISLAND.md, "Sending"): when a chat finishes while the
 * person is elsewhere, a small card rises out of its tab. It has the chat's
 * name, a sentence or two of what came of it, and the works it made or
 * changed; a press opens the chat. Several that finish close together are one
 * card. Light from the island draws it (card-light.ts); it never takes focus
 * and has no close button, and goes back into its tab after a while
 * (card-life.ts), though not while it is pointed at.
 */

/** Resting the pointer on a peek this long opens the thread. */
export const PEEK_REST_MS = 300;
/** Works named on the card; a run that touched more says how many. */
const PEEK_WORKS = 2;
/** Others that finished with it, each a line. */
const PEEK_OTHERS = 3;
/** As much as is read at a glance: a sentence or two. */
const GIST_MOST = 170;
/** A calendar event the run added wears the task's ink and the calendar's glyph. */
const CALENDAR_META = { ...workTypeMeta.planner_task, glyph: "calendar" as const };

export type PeekWork = { id: string; title: string; type: string; created: boolean; regionId?: string };

export type PeekLine = {
  /** The start of the closing reply. */
  text: string;
  /** What the run made or changed, new work first. */
  works: PeekWork[];
  canUndo: boolean;
};

/** The first sentence of a reply: "Added a closing sentence to Physics progress." */
export function firstSentence(text: string) {
  const plain = text.replace(/\s+/g, " ").trim();
  const match = /^.+?[.!?](?=\s|$)/.exec(plain);
  return (match ? match[0] : plain).trim();
}

/** Words that open an answer without saying anything of it. */
const OPENERS = /^(?:(?:done|sure|ok|okay|got it|all set|all done|great|perfect|finished|of course|certainly|absolutely|here you go|here it is|there you go)\b[^.!?:\n]{0,24}[.!:]+\s*)+/i;
const sentencesOf = (text: string) => text.match(/[^.!?]+(?:[.!?]+(?=\s|$)|[.!?](?=\S)[^.!?]*)*[.!?]*/g)?.map((part) => part.trim()).filter(Boolean) ?? [];

/**
 * One or two sentences of what came of it, in the answer's own words: from its
 * start, or its last paragraph when it starts with a heading or a list.
 */
export function gist(text: string) {
  const paragraphs = text.split(/\n+/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const says = (line: string) => /[.!?]["')\]]?$/.test(line) && !/^(?:[-*•]|\d+[.)])\s/.test(line);
  const first = paragraphs[0] ?? "";
  const start = says(first) ? first.replace(OPENERS, "").trim() || paragraphs.slice(1).find(says) || first : paragraphs.findLast(says) ?? first;
  const [one = start, two] = sentencesOf(start);
  const both = two && one.length + two.length < GIST_MOST ? `${one} ${two}` : one;
  if (both.length <= GIST_MOST) return both;
  const cut = both.slice(0, GIST_MOST);
  return `${cut.slice(0, cut.lastIndexOf(" ")).replace(/[\s,;:–—-]+$/, "")}…`;
}

/** What the peek shows for a finished thread. */
export function peekLine(tab: IslandTab): PeekLine | null {
  const card = runTabCard(tab.source);
  // A figure in the reply is drawn in its thread; here its markup would only be read as words.
  const said = (tab.source.run.finalSummary ?? card?.summary ?? "").replace(/^```[^]*?^```[^\S\n]*$/gm, "").replace(/\n{3,}/g, "\n\n");
  const text = plainTextFromStored(said).trim();
  const provenance = card?.provenance;
  const created = new Set(provenance?.createdIds ?? []);
  const titles = provenance?.artifactTitles ?? [];
  const types = provenance?.artifactTypes ?? [];
  const works = (provenance?.artifactIds ?? [])
    .map((id, index): PeekWork => ({
      id,
      title: titles[index]?.trim() || tab.title,
      type: types[index] ?? "document",
      created: created.has(id),
      regionId: provenance?.regions?.find((region) => region.artifactId === id)?.regionId,
    }))
    .sort((a, b) => Number(b.created) - Number(a.created));
  const canUndo = Boolean(card?.actions?.some((action) => action.key === "revert"));
  if (!text && !works.length) return null;
  return { text, works, canUndo };
}

/** A finished work's own moment (work-units/finish) is watched to its end before anything else rises. */
function useAfterCeremony(visible: boolean) {
  const [waits, setWaits] = useState(true);
  useEffect(() => {
    if (!visible) return setWaits(true);
    const look = () => {
      const on = Boolean(document.querySelector("[data-sealing]"));
      setWaits(on);
      if (!on) window.clearInterval(timer);
    };
    const timer = window.setInterval(look, 200);
    look();
    return () => window.clearInterval(timer);
  }, [visible]);
  return visible && !waits;
}

/** Another chat that finished with it. */
export type PeekOther = { runId: string; title: string; onOpen: () => void };

export const ReplyPeek = forwardRef<
  HTMLDivElement,
  {
    line: PeekLine;
    title: string;
    visible: boolean;
    /** The others that finished while it was up, newest first. */
    others?: readonly PeekOther[];
    onOpen: () => void;
    /** Pointing at it holds it (island.tsx, onEnter) and no longer grows it: pressing opens the chat. */
    onRest?: () => void;
    onLeave?: () => void;
    onUndo: () => void;
    onShow: (artifactId: string, regionId?: string) => void;
  }
>(function ReplyPeek({ line, title, visible: up, others = [], onOpen, onUndo, onShow }, ref) {
  const visible = useAfterCeremony(up);
  const card = useRef<HTMLDivElement | null>(null);
  useDrawnIn(card, visible);
  // A press here does its one thing; it never moves the keyboard from where the person is typing.
  const quiet = { onMouseDown: (event: { preventDefault(): void }) => event.preventDefault() };
  const shown = line.works.slice(0, PEEK_WORKS);
  const more = line.works.length - shown.length;
  const says = gist(line.text);
  const also = others.slice(0, PEEK_OTHERS);
  return (
    <div
      ref={(node) => {
        card.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }}
      data-island-peek
      role="status"
      aria-label={`${title}: ${says || line.works.map((work) => work.title).join(", ")}`}
      aria-hidden={!visible}
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        "box-border w-[min(320px,calc(100vw-32px))] overflow-hidden rounded-[var(--radius-xl)] border border-[var(--card-border)] bg-[var(--card-paper)] shadow-[var(--shadow-lg)]",
        "transition-opacity duration-150 ease-[var(--ease-standard)]",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      <button type="button" onClick={onOpen} aria-label={`Open ${title}`} className="peek-open">
        <span className="peek-title">
          <span className="min-w-0 flex-1 truncate font-display text-subhead font-medium leading-5 text-[var(--text-primary)]">{title}</span>
          <span className="shrink-0 text-micro text-[var(--text-tertiary)]">Finished</span>
        </span>
        {says ? (
          <span data-peek-reply className="mt-0.5 line-clamp-3 text-caption leading-[19px] text-[var(--text-secondary)]">
            {says}
          </span>
        ) : null}
      </button>
      {shown.length || line.canUndo ? (
        <div data-peek-works className="flex items-center gap-1.5 px-2.5 pb-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
            {shown.map((work) => {
              const meta = work.type === "calendar_event" ? CALENDAR_META : presentById(work.id, work.type as PresentedWorkType);
              return (
                <button
                  key={work.id}
                  type="button"
                  {...quiet}
                  onClick={() => onShow(work.id, work.regionId)}
                  aria-label={`${work.created ? "Open" : "Show"} ${work.title}`}
                  style={{ "--work-hue": meta.color, "--work-tint": meta.soft } as CSSProperties}
                  className="peek-work"
                >
                  <Icon name={meta.glyph} size={14} />
                  <span className="min-w-0 truncate">{work.title}</span>
                </button>
              );
            })}
            {more > 0 ? <span className="shrink-0 px-1 text-micro text-[var(--text-tertiary)]">+{more}</span> : null}
          </div>
          {line.canUndo ? (
            <button type="button" {...quiet} onClick={onUndo} className="peek-undo">
              Undo
            </button>
          ) : null}
        </div>
      ) : null}
      {also.length ? (
        <ul data-peek-others aria-label="Also finished" className="peek-others">
          {also.map((other) => (
            <li key={other.runId}>
              <button type="button" {...quiet} onClick={other.onOpen} aria-label={`Open ${other.title}`}>
                <span className="min-w-0 flex-1 truncate">{other.title}</span>
                <span className="shrink-0 text-micro text-[var(--text-tertiary)]">Finished</span>
              </button>
            </li>
          ))}
          {others.length > also.length ? <li className="px-3.5 pb-2 text-micro text-[var(--text-tertiary)]">and {others.length - also.length} more</li> : null}
        </ul>
      ) : null}
    </div>
  );
});
