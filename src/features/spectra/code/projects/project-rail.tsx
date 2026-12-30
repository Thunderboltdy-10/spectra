"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HeadButton, RailChatRow, useChatStates, useFolded } from "@/components/layout/rail-chats";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { PanelResizer } from "@/components/ui/panel-resizer";
import type { CodeCard } from "./use-code";

/*
 * Code's own sidebar (docs/workspace/12-code.md): the projects, one row each, to
 * go from one to another. A project opens on its chat, so the row is the chat too;
 * only helpers at work stand under it. On a page too narrow for both it lies over it.
 */

const OPEN_KEY = "spectra.code.side";
const FOLDED_KEY = "spectra.code.folded-projects";
const SHOWN = 20;
/** Narrower than this, the page has no room for a sidebar; with a panel beside the chat it needs more. */
export const ROOM = 760;
export const ROOM_WITH_PANEL = 1080;
export const sideFits = (width: number, panel: boolean) => width >= (panel ? ROOM_WITH_PANEL : ROOM);

type Side = { shown: boolean; toggle: () => void; /** Open, and beside the page. */ standing: boolean; beside: (panel: boolean) => void };
const SideContext = createContext<Side | null>(null);

/** Brings the projects back while they are away. Nothing where there are none. */
export function SideButton() {
  const side = useContext(SideContext);
  return side && !side.shown ? <span data-code-side-toggle="" className="contents"><IconButton icon="sidebar" label="Show the projects" onClick={side.toggle} /></span> : null;
}

/** The projects stand beside the page, not over it. */
export const useProjectsShown = () => useContext(SideContext)?.standing ?? false;

/** Says that a panel stands beside the chat, so the projects need more room. */
export function usePanelBeside(panel: boolean) {
  const beside = useContext(SideContext)?.beside;
  useLayoutEffect(() => {
    beside?.(panel);
    return () => beside?.(false);
  }, [beside, panel]);
}

export function WithProjects({ cards, asked, onPage, menu, onHome, onOpen, onChat, children }: {
  cards: readonly CodeCard[];
  /** The project in front, or null on the home. */
  asked: string | null;
  /** The chat in sight. */
  onPage: string | null;
  /** The ways to begin one. */
  menu: ReactNode;
  onHome: () => void;
  onOpen: (card: CodeCard) => void;
  onChat: (card: CodeCard, threadId: string) => void;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(true);
  const [width, setWidth] = useState<number | null>(null);
  const [panel, setPanel] = useState(false);
  const narrow = width !== null && !sideFits(width, panel);
  const [over, setOver] = useState(false);
  const any = cards.length > 0;
  useLayoutEffect(() => {
    try {
      setOpen(window.localStorage.getItem(OPEN_KEY) !== "closed");
    } catch {
      // Without storage it stands open.
    }
  }, []);
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const { width } = element.getBoundingClientRect();
      if (width > 0) setWidth(width);
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(element);
    return () => size.disconnect();
  }, []);
  // Over the page it is a menu: a press outside it, or Escape, puts it back.
  useEffect(() => {
    if (!narrow || !over) return;
    const press = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!slot.current?.contains(target) && !target.closest("[data-code-side-toggle], [role='menu']")) setOver(false);
    };
    const key = (event: KeyboardEvent) => event.key === "Escape" && setOver(false);
    document.addEventListener("pointerdown", press);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("keydown", key);
    };
  }, [narrow, over]);

  const shown = any && (narrow ? over : open);
  const toggle = useCallback(() => {
    if (narrow) return setOver((now) => !now);
    setOpen((now) => {
      try {
        window.localStorage.setItem(OPEN_KEY, now ? "closed" : "open");
      } catch {
        // The choice holds for this visit.
      }
      return !now;
    });
  }, [narrow]);
  const side = useMemo(() => (any ? { shown, standing: shown && !narrow, toggle, beside: setPanel } : null), [any, narrow, shown, toggle]);
  const away = () => setOver(false);
  return (
    <SideContext value={side}>
      <div ref={frame} className="code-frame">
        {shown ? (
          <aside ref={slot} aria-label="Projects" className="code-rail spectra-thin-scrollbar" data-over={narrow || undefined}>
            <ProjectRail cards={cards} asked={asked} onPage={onPage} menu={menu} onToggle={toggle} onHome={() => { away(); onHome(); }} onOpen={(card) => { away(); onOpen(card); }} onChat={(card, threadId) => { away(); onChat(card, threadId); }} />
            <PanelResizer target={frame} variable="--code-rail-width" storageKey="spectra.code.railWidth" min={208} max={380} initial={240} label="Resize the projects" />
          </aside>
        ) : null}
        <div className="code-main">{children}</div>
      </div>
    </SideContext>
  );
}

export function ProjectRail({ cards, asked, onPage, menu, onToggle, onHome, onOpen, onChat }: {
  cards: readonly CodeCard[];
  asked: string | null;
  onPage: string | null;
  menu: ReactNode;
  onToggle: () => void;
  onHome: () => void;
  onOpen: (card: CodeCard) => void;
  onChat: (card: CodeCard, threadId: string) => void;
}) {
  const { byThread, stateOf } = useChatStates();
  const [folded, fold] = useFolded(FOLDED_KEY);
  const [all, setAll] = useState(false);
  // The one in front stays in sight, also when it is further down.
  const shown = all ? cards : cards.filter((card, index) => index < SHOWN || card.artifactId === asked);
  return (
    <>
      <div className="code-rail-top">
        <button type="button" className="code-rail-home" aria-current={asked ? undefined : "page"} onClick={onHome}>
          <Icon name="home" size={16} />
          Overview
        </button>
        <span data-code-side-toggle="" className="contents"><HeadButton label="Hide the projects" icon="sidebar" onClick={onToggle} /></span>
      </div>
      <div className="rail-chats-head">
        <h2 className="rail-chats-title">Projects</h2>
        {menu}
      </div>
      <ul className="rail-chats">
        {shown.map((card) => {
          const threadId = card.threadId ?? undefined;
          return (
            <RailChatRow
              key={card.artifactId}
              id={card.artifactId}
              title={card.title}
              at={card.changedAt}
              icon="code"
              isChat
              threadId={threadId}
              state={stateOf(threadId) ?? (card.working || card.helpers ? "working" : null)}
              tab={threadId ? byThread.get(threadId) : undefined}
              current={asked === card.artifactId}
              onPage={onPage ?? undefined}
              open={!folded.includes(card.artifactId)}
              onFold={() => fold(card.artifactId)}
              onOpen={() => onOpen(card)}
              onHelper={(helper) => onChat(card, helper)}
            />
          );
        })}
      </ul>
      {cards.length > SHOWN ? (
        <button type="button" className="rail-chats-more" aria-expanded={all} onClick={() => setAll((now) => !now)}>
          {all ? "Show fewer" : `Show all ${cards.length}`}
        </button>
      ) : null}
    </>
  );
}
