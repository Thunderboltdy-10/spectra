"use client";

import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Icon } from "@/components/icons";
import { WorkingMark } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { tabTitle, type IslandTab } from "./island-model";
import { prefetchThread } from "../data/thread-cache";
import type { TabGhost as TabGhostRect } from "./use-tab-drag";

/** The scroller's fade at its far end and the gap between tabs (spectra-island.css). */
const RAIL_FADE = 36;
const RAIL_GAP = 3;
const RAIL_DIVIDER = 11;
/** Tabs across the field at once, at most; fewer share its room between them. */
const RAIL_ACROSS = 5;
const RAIL_SHARED = 3;
/** Narrower than this a title says nothing: fewer stand across instead. */
const RAIL_LEAST = 124;

/*
 * The island's tabs (ISLAND.md, "The rail"): folder tabs standing on the
 * top edge of the field, in its own paper, one for each work's chat and one
 * for each thread of its own. Five fit across it; the rest run on to the
 * right and scroll, with every thread at the end. Hovering a tab shows its
 * thread; pressing it opens it beside the page and
 * turns the field to it, the tab standing joined to the field.
 */

/** Seen threads the rail keeps in reach at most; the rest are in Threads. */
export const RAIL_DONE = 8;

export type IslandRest = "prism" | "icon" | "edge";

export type RailHandlers = {
  onHover: (tab: IslandTab) => void;
  onLeave: (tab: IslandTab) => void;
  onPress: (tab: IslandTab) => void;
  onMenu: (tab: IslandTab, x: number, y: number) => void;
  onPointerDown: (tab: IslandTab, event: ReactPointerEvent<HTMLButtonElement>) => void;
  /** Off the island, the thread kept: the cross a finished tab shows under the pointer. */
  onRemove: (tab: IslandTab) => void;
  /** Its thread as a page of its own, at full size: the arrow a tab shows under the pointer. */
  onFull?: (tab: IslandTab) => void;
  /** Ctrl (or Cmd) adds a tab to the picked ones or takes it out; Shift picks the run from the last one picked. */
  onPick: (tab: IslandTab, intent: "toggle" | "range") => void;
};

export function IslandRail({
  play,
  done,
  raised,
  settled = false,
  current,
  focusTitle,
  focusWork,
  dragging,
  tabRefs,
  dividerRef,
  follows,
  handlers,
  waiting,
  onKeyDown,
  threadsOpen,
  onThreads,
  onNew,
  rests,
  onRest,
  onReadAll,
  picked,
}: {
  play: readonly IslandTab[];
  done: readonly IslandTab[];
  raised: boolean;
  /** Raised with the hand away: only the tabs that want attention stand. */
  settled?: boolean;
  /** The tab in hand: its card is open, or the composer writes into its thread. */
  current: string | null;
  /** The thread the composer writes into when it has no tab here. */
  focusTitle: string | null;
  /** Whether that is a work's chat. */
  focusWork?: boolean;
  dragging: string | null;
  tabRefs: RefObject<Map<string, HTMLButtonElement>>;
  dividerRef: RefObject<HTMLSpanElement | null>;
  /** The bar only grew (a new line): the rail moves with it at once instead of gliding after it. */
  follows?: boolean;
  handlers: RailHandlers;
  /** Questions put aside, by thread: the tab counts them until they are answered. */
  waiting: ReadonlyMap<string, number>;
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  threadsOpen: boolean;
  /** Every thread, past what the rail holds. */
  onThreads: () => void;
  /** The tab for a new thread, in hand when nothing else is. */
  onNew: () => void;
  /** How the island rests (the `islandWake` setting). Null where that is no choice. */
  rests: IslandRest | null;
  onRest: (where: IslandRest) => void;
  /** Several threads have something new: they can all be marked read at once. */
  onReadAll?: (() => void) | null;
  /** Tabs picked together (Ctrl or Shift and a click), for one action on all of them. */
  picked?: ReadonlySet<string>;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const focusRef = useRef<HTMLSpanElement>(null);
  const overflow = useOverflow(scrollerRef, `${play.length}:${done.length}`);
  // The tab in hand, or a thread the page has open without a tab, is always in sight on the rail.
  useEffect(() => {
    const element = current ? tabRefs.current.get(current) : focusTitle ? focusRef.current : null;
    const scroller = scrollerRef.current;
    if (!element || !scroller) return;
    const show = () => {
      const r = element.getBoundingClientRect();
      // Lying down at rest it has no width: the row starts from its beginning, not from where it would stand.
      if (r.width < 1) return void scroller.scrollTo({ left: 0, behavior: "smooth" });
      const box = scroller.getBoundingClientRect();
      if (r.left < box.left - 1 || r.right > box.right + 1) scroller.scrollBy({ left: r.left - box.left, behavior: "smooth" });
    };
    show();
    // Tabs standing up or lying down change width: looked at again once they have.
    const timer = window.setTimeout(show, 420);
    return () => window.clearTimeout(timer);
  }, [current, focusTitle, settled, raised, tabRefs]);
  const fresh = !current && !focusTitle;
  // Five or fewer all fit, so nothing runs on past the edge.
  const count = play.length + done.length + (focusTitle ? 1 : 0);
  const fits = count <= RAIL_ACROSS;
  const across = Math.min(RAIL_ACROSS, Math.max(RAIL_SHARED, count));
  let order = 0;
  const tab = (item: IslandTab) => (
    <RailTab
      key={item.runId}
      tab={item}
      order={order++}
      current={current === item.runId}
      settled={settled}
      lifted={dragging === item.runId}
      tabRefs={tabRefs}
      handlers={handlers}
      waiting={waiting.get(item.threadId) ?? 0}
      picked={picked?.has(item.runId) ?? false}
    />
  );
  return (
    <div
      role="toolbar"
      aria-label={picked?.size ? `Spectra threads, ${picked.size} picked: right-click one for what to do with them, Escape clears` : "Spectra threads"}
      data-island-rail
      data-picking={picked?.size ? "" : undefined}
      data-band-overhang
      data-raised={raised || undefined}
      data-settled={settled || undefined}
      data-follows={follows || undefined}
      inert={!raised}
      onKeyDown={onKeyDown}
      // As many across as there are, up to five, all of them readable: each its share of the room between
      // the ends once the gaps between tabs (and, where they run on, the end fade) are set aside.
      // Where it stands and how much room it has (--rail-seat, --rail-room) come from the bar itself (useRailSeat).
      style={{ "--rail-tab-min": `max(${RAIL_LEAST}px, calc((var(--rail-room, 0px) - ${80 + (rests ? 32 : 0) + (onReadAll ? 32 : 0) + RAIL_DIVIDER + (fits ? 0 : RAIL_FADE) + (across + 1) * RAIL_GAP}px) / ${across}))` } as CSSProperties}
      className="island-rail"
    >
      {/* New thread and every thread hold the two ends; the threads in hand run between them. */}
      <Tooltip label="New thread" side="top">
        <button
          type="button"
          data-rail-tab
          data-new
          data-current={fresh || undefined}
          aria-pressed={fresh}
          aria-label="New thread"
          onClick={onNew}
          style={{ "--order": order++ } as CSSProperties}
          className="island-rail-tab island-rail-end"
        >
          <Icon name="add" size={15} />
        </button>
      </Tooltip>
      <div
        ref={scrollerRef}
        data-fits={fits || undefined}
        data-overflow-start={(!fits && overflow.start) || undefined}
        data-overflow-end={(!fits && overflow.end) || undefined}
        onWheel={(event) => {
          // A wheel turned over the rail runs it sideways.
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY;
        }}
        className="island-rail-scroller"
      >
      {focusTitle ? (
        <span ref={focusRef} data-rail-tab data-current style={{ "--order": order++ } as CSSProperties} className="island-rail-tab">
          {/* A thread the page has open, finished and read: the same tick a read tab shows. */}
          <Icon name={focusWork ? "work" : "done"} size={14} className="text-[var(--text-tertiary)]" />
          <span className="min-w-0 truncate">{tabTitle(focusTitle)}</span>
        </span>
      ) : null}
      {play.map(tab)}
      <span ref={dividerRef} aria-hidden data-rail-divider data-empty={!play.length || !done.length || undefined} className="island-rail-divider" />
      {done.map(tab)}
      </div>
      {onReadAll ? (
        <Tooltip label="Mark all as read" side="top">
          <button
            type="button"
            data-rail-tab
            data-island-read-all
            aria-label="Mark all as read"
            onClick={onReadAll}
            style={{ "--order": order++ } as CSSProperties}
            className="island-rail-tab island-rail-end island-rail-threads"
          >
            <Icon name="done" size={15} />
          </button>
        </Tooltip>
      ) : null}
      <Tooltip label="All threads" shortcut="Ctrl Shift F" side="top">
        <button
          type="button"
          data-rail-tab
          data-island-threads
          aria-label="All threads"
          aria-expanded={threadsOpen}
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+Shift+F"
          onClick={onThreads}
          style={{ "--order": order++ } as CSSProperties}
          className="island-rail-tab island-rail-end island-rail-threads"
        >
          <Icon name="conversations" size={15} />
        </button>
      </Tooltip>
      {rests ? (
        <DropdownMenu modal={false}>
          <Tooltip label="When I'm not using the island" side="top">
            <DropdownMenuTrigger
              data-rail-tab
              data-island-rest
              aria-label="When I'm not using the island"
              style={{ "--order": order++ } as CSSProperties}
              className="island-rail-tab island-rail-end island-rail-threads"
            >
              <IslandRestGlyph down={rests === "prism"} />
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent side="top" align="end" layer="toast">
            <DropdownMenuLabel>When I&apos;m not using it</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={rests} onValueChange={(value) => onRest(value as IslandRest)}>
              <DropdownMenuRadioItem value="prism">Stays up</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="icon">Folds into Spectra&apos;s icon</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="edge">Hides below the screen</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

/** An arrow at the screen's edge: down onto it, or up off it. */
function IslandRestGlyph({ down }: { down: boolean }) {
  return (
    <svg aria-hidden width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 13.5h11" />
      <path d={down ? "M8 2.5v7.7M5 7.3l3 3 3-3" : "M8 10.5V3M5 6l3-3 3 3"} />
    </svg>
  );
}

/** Whether a row scrolls past either edge, so the edge can fade into what is beyond. */
function useOverflow(ref: RefObject<HTMLElement | null>, contents: string) {
  const [overflow, setOverflow] = useState({ start: false, end: false });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const start = element.scrollLeft > 1;
      const end = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
      setOverflow((current) => (current.start === start && current.end === end ? current : { start, end }));
    };
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    // Tabs change width as they stand up: measured again once they have.
    element.addEventListener("transitionend", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      element.removeEventListener("scroll", measure);
      element.removeEventListener("transitionend", measure);
      observer?.disconnect();
    };
  }, [ref, contents]);
  return overflow;
}

function RailTab({
  tab,
  order,
  current,
  settled,
  lifted,
  tabRefs,
  handlers,
  waiting,
  picked,
}: {
  tab: IslandTab;
  order: number;
  current: boolean;
  /** The hand is away: a tab still standing has the room for its whole title. */
  settled: boolean;
  lifted: boolean;
  tabRefs: RefObject<Map<string, HTMLButtonElement>>;
  handlers: RailHandlers;
  waiting: number;
  picked: boolean;
}) {
  const state = railState(tab);
  const finished = useJustFinished(state);
  return (
    <button
      ref={(node) => {
        if (node) tabRefs.current.set(tab.runId, node);
        else tabRefs.current.delete(tab.runId);
      }}
      type="button"
      data-island-tab
      data-rail-tab
      data-run-id={tab.runId}
      data-side={tab.side}
      data-state={state}
      data-finished={finished || undefined}
      data-current={current || undefined}
      data-picked={picked || undefined}
      data-life-working={tab.status === "working" ? "" : undefined}
      aria-label={`${picked ? "Picked: " : ""}${tab.title}: ${waiting ? `${waiting} question${waiting === 1 ? "" : "s"} waiting` : tab.caption}`}
      aria-pressed={current}
      aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Delete Control+Space Shift+Space"
      style={{ "--order": order } as CSSProperties}
      onPointerEnter={() => {
        // Its card opens on hover: start reading the thread now.
        prefetchThread(tab.threadId);
        handlers.onHover(tab);
      }}
      onPointerLeave={() => handlers.onLeave(tab)}
      onPointerDown={(event) => {
        // Picking is a click, not the start of a drag.
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        handlers.onPointerDown(tab, event);
      }}
      onClick={(event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) {
          event.preventDefault();
          handlers.onPick(tab, event.shiftKey ? "range" : "toggle");
          return;
        }
        handlers.onPress(tab);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        handlers.onMenu(tab, event.clientX, event.clientY);
      }}
      onKeyDown={(event) => {
        if (event.key === " " && (event.ctrlKey || event.shiftKey)) {
          event.preventDefault();
          handlers.onPick(tab, event.shiftKey ? "range" : "toggle");
          return;
        }
        if (event.key !== "Enter") return;
        event.preventDefault();
        handlers.onPress(tab);
      }}
      className={cn("island-rail-tab", lifted && "opacity-0")}
    >
      <TabCue tab={tab} />
      <span data-tab-title className="min-w-0 truncate">
        {settled && (current || state !== "seen") ? tab.title : tabTitle(tab.title)}
      </span>
      {waiting ? (
        <span data-tab-waiting aria-hidden className="island-tab-waiting">
          {waiting}
        </span>
      ) : null}
      <span aria-hidden className="island-tab-tools">
        {handlers.onFull ? (
          <span
            data-tab-full
            title="Open full screen"
            className="island-tab-tool"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              handlers.onFull?.(tab);
            }}
          >
            <Icon name="openFull" size={12} />
          </span>
        ) : null}
        {state === "working" || state === "needs" ? null : (
          <span
            data-tab-remove
            title="Remove from island (the thread stays in Threads)"
            className="island-tab-tool"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              handlers.onRemove(tab);
            }}
          >
            <Icon name="close" size={12} />
          </span>
        )}
      </span>
    </button>
  );
}

/** True for a moment after a thread finishes working, while its tab pulses once. */
function useJustFinished(state: string) {
  const previous = useRef(state);
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    const was = previous.current;
    previous.current = state;
    if (was !== "working" || (state !== "fresh" && state !== "needs")) return;
    setFinished(true);
    const timer = window.setTimeout(() => setFinished(false), 1200);
    return () => window.clearTimeout(timer);
  }, [state]);
  return finished;
}

/** The one word of state a tab's lip and cue are drawn from. */
function railState(tab: IslandTab) {
  if (tab.status === "working" || tab.status === "needs" || tab.status === "problem") return tab.status;
  return tab.seen ? "seen" : "fresh";
}

/** A tab lifted off the rail and following the pointer. */
export function RailGhost({ ghost, tab, ghostRef }: { ghost: TabGhostRect; tab: IslandTab | undefined; ghostRef: RefObject<HTMLDivElement | null> }) {
  return (
    <div
      ref={ghostRef}
      aria-hidden
      data-state={tab ? railState(tab) : undefined}
      style={{ left: ghost.left, top: ghost.top, width: ghost.width, height: ghost.height }}
      className="island-rail-tab island-rail-ghost pointer-events-none fixed z-composer-dock will-change-transform"
    >
      {tab ? <TabCue tab={tab} /> : null}
      <span data-tab-title className="min-w-0 truncate">
        {tab ? tabTitle(tab.title) : ""}
      </span>
    </div>
  );
}

/**
 * Where the rail stands: on the top edge of the island's shape, within its
 * straight part. It follows the shape as it changes and grows: its height and
 * room are written straight onto `band`, so a bar changing width frame by
 * frame draws nothing in React; only a new shape, or a new line, does.
 */
export function useRailSeat(shape: string | null, find: () => HTMLElement | null | undefined, band: RefObject<HTMLElement | null>) {
  const [seat, setSeat] = useState<{ shape: string; follows: boolean; height: number } | null>(null);
  const seen = useRef<typeof seat>(null);
  useLayoutEffect(() => {
    const element = shape ? find() : null;
    if (!shape || !element || typeof ResizeObserver === "undefined") return;
    // Delivered after layout and before paint, and drawn in that same frame, so the rail is never behind its shape.
    // The same shape growing (a new line in the field) is followed at once; only a change of shape glides.
    const observer = new ResizeObserver(() => {
      const height = element.offsetHeight;
      const radius = Math.min(parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0, height / 2);
      band.current?.style.setProperty("--rail-room", `${element.offsetWidth - 2 * radius}px`);
      // The band keeps 16px under the bar; the rail's box ends two pixels inside its top edge,
      // over the edge and the light along it, so the tab in hand covers both and is one paper with the bar.
      band.current?.style.setProperty("--rail-seat", `${16 + height - 2}px`);
      const before = seen.current;
      if (before?.shape === shape && before.height === height && before.follows) return;
      seen.current = { shape, height, follows: before?.shape === shape };
      flushSync(() => setSeat(seen.current));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [band, find, shape]);
  return seat?.shape === shape ? seat : null;
}

export function TabCue({ tab }: { tab: IslandTab }) {
  if (tab.status === "working") return <WorkingMark />;
  if (tab.status === "needs") return <span aria-hidden className="island-needs-glint size-2 shrink-0 rounded-full" />;
  if (tab.status === "problem") return <span aria-hidden className="size-2 shrink-0 rounded-full bg-[var(--danger)]" />;
  if (tab.state === "cancelled") return <span aria-hidden className="size-2 shrink-0 rounded-full bg-[var(--text-tertiary)]" />;
  // Read, a work's tab says that it is a work.
  if (tab.workId && tab.seen) return <Icon name="work" size={14} className="text-[var(--text-secondary)]" />;
  return <Icon name="done" size={14} className={tab.seen ? "text-[var(--text-tertiary)]" : "text-[var(--success)]"} />;
}
