"use client";

import { useRootMark } from "@/lib/root-mark";
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { AdaptiveBar, type BarCommand, type CollapseStep } from "@/components/ui/adaptive-bar";
import { cn } from "@/lib/utils";
import { useWatch } from "../collaboration/use-watch";
import { ThreadConversation } from "../components/conversation-part";
import { spectraBus } from "../events";
import { useIslandExchange, type SpectraRunEngine } from "./engine";
import type { IslandTab } from "./island-model";
import { doingNow } from "./working-line";

/*
 * The thread view (ISLAND.md): hovering a tab raises its thread above the
 * island, the main way to follow Spectra's work before any side panel. The
 * header has the title, the live caption and the quick actions (follow it,
 * open it in the panel or as a page, put the card away); the body is the
 * thread itself, as the chat page shows it: the earlier conversation, the
 * thinking, the work cards and embeds. There is no field of its own:
 * pressing the card turns the island's field to the thread, so the reply is
 * written where everything is written.
 */

/** What a press inside the card uses rather than turning the field to the thread. */
const CARD_CONTROLS =
  "button, a, input, textarea, select, iframe, [contenteditable='true'], [role='button'], [role='menuitem'], [role='radio'], [role='checkbox'], section[aria-label], figure";

function openWork(workId: string, regionId?: string) {
  void spectraBus.command("work.open", { workId, surface: "panel", ...(regionId ? { region: { id: regionId } } : {}) });
}

/* The card's size: smaller than a page by default, and the reader's own once
   they drag an edge (top, left, right or a top corner; the bottom sits on the
   island). Kept in this browser. */
const SIZE_KEY = "spectra:island-thread-size";
const DEFAULT_SIZE = { width: 720, height: 540 };
const MIN_SIZE = { width: 380, height: 220 };

function readSize() {
  try {
    const value = JSON.parse(window.localStorage.getItem(SIZE_KEY) ?? "null") as { width?: number; height?: number } | null;
    if (value && Number.isFinite(value.width) && Number.isFinite(value.height))
      return { width: Math.max(MIN_SIZE.width, value.width!), height: Math.max(MIN_SIZE.height, value.height!) };
  } catch {
    // Blocked storage: the default size.
  }
  return DEFAULT_SIZE;
}

type Edge = "top" | "left" | "right" | "top-left" | "top-right";
const EDGES: Array<{ edge: Edge; className: string; cursor: string }> = [
  // Easy to catch: the top one reaches into the header's own padding.
  { edge: "top", className: "inset-x-4 -top-2 h-4", cursor: "ns-resize" },
  { edge: "left", className: "-left-2 top-4 bottom-3 w-3", cursor: "ew-resize" },
  { edge: "right", className: "-right-2 top-4 bottom-3 w-3", cursor: "ew-resize" },
  { edge: "top-left", className: "-left-2 -top-2 size-6", cursor: "nwse-resize" },
  { edge: "top-right", className: "-right-2 -top-2 size-6", cursor: "nesw-resize" },
];

/** The words take this much of the window at most; the header and the island need the rest. */
const TALLEST = 0.72;

/**
 * Left alone, the card is as tall as its thread, up to its size. Once its
 * height is dragged it stands at exactly that height (`held`): otherwise the
 * edge does nothing over a short thread, and slides away from the hand as an
 * answer being written adds lines. The drag writes to the element itself, so a
 * thread that is streaming is not drawn again with every move.
 */
function useCardSize(threadId: string) {
  const [size, setSize] = useState(DEFAULT_SIZE);
  const [heldFor, setHeldFor] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => setSize(readSize()), []);
  const startResize = useCallback(
    (edge: Edge, event: ReactPointerEvent<HTMLElement>) => {
      const body = bodyRef.current;
      const card = body?.closest<HTMLElement>("[data-island-thread]");
      if (event.button !== 0 || !body || !card) return;
      event.preventDefault();
      event.stopPropagation();
      const handle = event.currentTarget;
      handle.setPointerCapture(event.pointerId);
      // From what is on screen, not from the size it may grow to.
      const start = { x: event.clientX, y: event.clientY, width: card.offsetWidth, height: body.offsetHeight };
      const tall = edge.startsWith("top");
      if (tall) card.dataset.held = "";
      // The card is centred over the island, so a side edge grows both sides.
      const horizontal = edge === "top" ? 0 : edge.endsWith("left") ? -2 : 2;
      let latest = size;
      let frame = 0;
      const draw = () => {
        frame = 0;
        card.style.setProperty("--island-thread-w", `${latest.width}px`);
        card.style.setProperty("--island-thread-h", `${latest.height}px`);
      };
      const move = (next: PointerEvent) => {
        latest = {
          width: horizontal ? Math.round(Math.min(window.innerWidth - 32, Math.max(MIN_SIZE.width, start.width + (next.clientX - start.x) * horizontal))) : size.width,
          height: tall ? Math.round(Math.min(window.innerHeight * TALLEST, Math.max(MIN_SIZE.height, start.height - (next.clientY - start.y)))) : size.height,
        };
        frame ||= requestAnimationFrame(draw);
      };
      const end = () => {
        if (frame) cancelAnimationFrame(frame);
        draw();
        setSize(latest);
        if (tall && latest !== size) setHeldFor(threadId);
        else if (tall && heldFor !== threadId) delete card.dataset.held;
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        try {
          window.localStorage.setItem(SIZE_KEY, JSON.stringify(latest));
        } catch {
          // Kept for this visit only.
        }
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    },
    [heldFor, size, threadId],
  );
  const reset = useCallback(() => {
    setSize(DEFAULT_SIZE);
    setHeldFor(null);
    try {
      window.localStorage.removeItem(SIZE_KEY);
    } catch {
      // Nothing kept.
    }
  }, []);
  return { size, held: heldFor === threadId, bodyRef, startResize, reset };
}

const PLAN: CollapseStep[] = [
  { hideLabel: "follow" },
  { toMenu: "undo" },
];

export const ThreadView = forwardRef<
  HTMLDivElement,
  {
    tab: IslandTab;
    engine: SpectraRunEngine | null;
    visible: boolean;
    offset: number;
    /** Left out where the thread stays on the island (Setup). */
    onOpenSide?: () => void;
    /** Opens the thread as a page of its own, at full size. */
    onOpenPage?: () => void;
    /** The card was pressed: the island's field turns to this thread. */
    onReply: () => void;
    /** Puts the card away; the thread stays on the rail. */
    onMinimise: () => void;
    /** Off the island: the tab goes, the thread stays in Threads. */
    onRemove?: () => void;
    /** Sends the chat to the Trash. */
    onDelete?: () => void;
    onPointerEnter?: () => void;
    onPointerLeave?: () => void;
  }
>(function ThreadView({ tab, engine, visible, offset, onOpenSide, onOpenPage, onReply, onMinimise, onRemove, onDelete, onPointerEnter, onPointerLeave }, ref) {
  const live = useIslandExchange((exchange) => exchange.runId === tab.runId);
  const { size, held, bodyRef, startResize, reset } = useCardSize(tab.threadId);
  const moving = tab.status === "working" || tab.state === "needs_input";
  const caption = doingNow(live?.steps.at(-1))?.replace(/\*/g, "") ?? (live?.content?.trim() ? "Writing the answer" : tab.caption);

  // Watching this run: Spectra takes the page wherever it works, until the person does something themselves.
  const { watching, label: watchLabel, toggle: toggleWatch } = useWatch(tab.runId);
  const toggleWatchRef = useRef(toggleWatch);
  toggleWatchRef.current = toggleWatch;

  const commands = useMemo<BarCommand[]>(
    () => [
      ...(moving
        ? [
            {
              id: "follow",
              icon: "readOnly",
              label: watchLabel,
              active: watching,
              // The page is what they came to see: the chat folds out of its way.
              onSelect: () => {
                toggleWatchRef.current();
                if (!watching) onMinimise();
              },
            } satisfies BarCommand,
          ]
        : []),
      // Where to take the thread: two quiet symbols, named on hover.
      ...(onOpenSide ? [{ id: "side", icon: "openSide", label: "Open in panel", labelPolicy: "never", onSelect: onOpenSide } satisfies BarCommand] : []),
      ...(onOpenPage ? [{ id: "page", icon: "openFull", label: "Open as page", labelPolicy: "never", onSelect: onOpenPage } satisfies BarCommand] : []),
      ...(moving && engine
        ? [{ id: "stop", icon: "stop", label: "Stop", onSelect: () => void engine.stop(tab.runId) } satisfies BarCommand]
        : []),
      ...(!moving && onDelete ? [{ id: "delete", icon: "trash", label: "Delete chat", labelPolicy: "never", onSelect: onDelete } satisfies BarCommand] : []),
      // Undo lives once, under the reply beside the work it changed (ReplyWork), not here as well.
      // Folding the card keeps the tab; the cross takes the thread off the island (it stays in Threads).
      { id: "minimise", icon: "chevronDown", label: "Minimise", labelPolicy: "never", onSelect: onMinimise },
      ...(!moving && onRemove
        ? [{ id: "remove", icon: "close", label: "Remove from island", labelPolicy: "never", onSelect: onRemove } satisfies BarCommand]
        : []),
    ],
    [engine, watching, watchLabel, moving, onDelete, onMinimise, onOpenPage, onOpenSide, onRemove, tab.runId],
  );

  useRootMark("island-open");
  return (
    <div
      ref={ref}
      data-island-thread
      data-held={held ? "" : undefined}
      // Watching the run from its card is not taking the view back from Spectra.
      data-spectra-follow-control=""
      role="region"
      aria-label={`Thread: ${tab.title}`}
      inert={!visible}
      aria-hidden={!visible}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onClick={(event) => {
        // A press on the card, not on one of its controls, a work used in it or a selection of its words.
        if ((event.target as Element).closest(CARD_CONTROLS) || window.getSelection()?.toString()) return;
        onReply();
      }}
      style={{ transform: `translateX(${offset}px)`, "--island-thread-w": `${size.width}px`, "--island-thread-h": `${size.height}px` } as React.CSSProperties}
      className={cn(
        "group/card relative box-border flex max-h-[calc(72vh+64px)] w-[min(var(--island-thread-w),calc(100vw-var(--spectra-rail-width,0px)-var(--spectra-lead-width,0px)-var(--spectra-side-width,0px)-var(--island-margins,32px)))] flex-col rounded-surface border border-[var(--card-border)] bg-[var(--card-paper)] shadow-[var(--shadow-lg)]",
        "transition-[opacity,transform] duration-200 ease-[var(--ease-standard)]",
        visible ? "opacity-100 delay-[110ms]" : "pointer-events-none opacity-0",
      )}
    >
      {EDGES.map(({ edge, className, cursor }) => (
        <span
          key={edge}
          aria-hidden
          data-island-thread-resize={edge}
          className={cn("absolute z-chrome touch-none", className)}
          style={{ cursor }}
          onPointerDown={(event) => startResize(edge, event)}
          onDoubleClick={(event) => {
            event.stopPropagation();
            reset();
          }}
          onClick={(event) => event.stopPropagation()}
        />
      ))}
      <header className="flex items-center gap-3 rounded-t-[inherit] border-b border-[var(--card-border-soft)] py-2.5 pl-4 pr-2">
        <div key={tab.runId} className="min-w-0 flex-1 island-content-in">
          <div data-thread-title className="truncate font-display text-title font-medium leading-6 text-[var(--text-primary)]">
            {tab.title}
          </div>
          {moving ? (
            <div data-thread-caption className="truncate text-micro text-[var(--text-tertiary)]">
              {caption}
            </div>
          ) : null}
        </div>
        <AdaptiveBar commands={commands} plan={PLAN} label="Thread commands" layer="toast" className="max-w-[60%] flex-none" />
      </header>
      {/* As tall as the thread, up to the size the card was given: a short thread leaves no empty card. */}
      <div
        ref={bodyRef}
        key={tab.threadId}
        className="island-content-in flex max-h-[min(var(--island-thread-h),72vh)] min-h-0 flex-col overflow-hidden rounded-b-[inherit] group-data-[held]/card:h-[min(var(--island-thread-h),72vh)] [&>*]:min-h-0 [&>*]:flex-[0_1_auto] group-data-[held]/card:[&>*]:flex-1"
      >
        <ThreadConversation threadId={tab.threadId} compact liveExchange={live} onOpenArtifact={openWork} />
      </div>
    </div>
  );
});
