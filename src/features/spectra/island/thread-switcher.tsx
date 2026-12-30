"use client";

import { buttonVariants } from "@/components/ui/button";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import type { SpectraThread } from "../data/api";
import type { ThreadScope } from "../events";
import { ThreadsBrowser, type ThreadsBrowserHandle } from "../threads/threads-view";
import { previewSeat, ThreadPreview, type PreviewSeat } from "./thread-preview";

/** Resting on a row this long shows it; once a sheet is out, it follows at once. */
const PREVIEW_DELAY = 220;

/*
 * The island's thread switcher (ISLAND.md, "Threads"): every thread, one
 * press from anywhere. It rises from the dock's Threads button with the
 * moving threads first, searches by meaning as well as words, and opening a
 * thread takes the student to it. A new thread is the first thing in it, so
 * starting and continuing sit side by side. Resting on a thread shows its
 * last exchange on a sheet beside the list. Opened from a class or workspace,
 * it lists that place's threads, with every thread one press away.
 */

export function ThreadSwitcher({
  initialQuery,
  scope,
  onChoose,
  onNewThread,
  onClose,
  onRemoveFromIsland,
  pointed,
}: {
  initialQuery?: string;
  scope?: ThreadScope;
  onChoose: (thread: SpectraThread) => void;
  onRemoveFromIsland?: (thread: SpectraThread) => void;
  /** A thread pointed at elsewhere (a tab on the island): shown on the sheet beside the list. */
  pointed?: SpectraThread | null;
  onNewThread: () => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const browserRef = useRef<ThreadsBrowserHandle>(null);
  const [preview, setPreview] = useState<{ thread: SpectraThread; seat: PreviewSeat | null } | null>(null);
  const [scoped, setScoped] = useState(scope);
  const previewTimer = useRef(0);
  const show = useCallback((thread: SpectraThread) => {
    const list = panelRef.current?.getBoundingClientRect();
    setPreview({ thread, seat: list ? previewSeat(list, window.innerWidth) : null });
  }, []);
  const point = (thread: SpectraThread) => {
    window.clearTimeout(previewTimer.current);
    if (preview) show(thread);
    else previewTimer.current = window.setTimeout(() => show(thread), PREVIEW_DELAY);
  };
  useEffect(() => () => window.clearTimeout(previewTimer.current), []);
  useEffect(() => {
    if (!pointed) return;
    window.clearTimeout(previewTimer.current);
    show(pointed);
  }, [pointed, show]);

  useEffect(() => {
    browserRef.current?.focusSearch();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (panelRef.current?.contains(target as Node) || target?.closest?.("[data-island-threads]")) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [onClose]);

  return (
    <div ref={panelRef} role="dialog" aria-label="Threads" className="pointer-events-auto relative" onPointerLeave={() => window.clearTimeout(previewTimer.current)}>
      <div className="island-switcher flex h-[min(560px,62vh)] w-[min(440px,calc(100vw-32px))] flex-col overflow-hidden rounded-[var(--radius-xl)] border border-[var(--card-border)] bg-[var(--card-paper)] shadow-[var(--shadow-lg)]">
        <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3.5">
          <h2 className="min-w-0 flex-1 font-display text-heading font-medium leading-none text-[var(--text-primary)]">Threads</h2>
          <button
            type="button"
            onClick={onNewThread}
            className={buttonVariants({ variant: "primary" })}
          >
            <Icon name="add" size={14} />
            New thread
          </button>
        </div>
        {scoped ? (
          <p className="flex shrink-0 items-center gap-1.5 px-4 pb-2 text-caption text-[var(--text-secondary)]">
            <span className="min-w-0 truncate">
              In <span className="font-medium text-[var(--text-primary)]">{scoped.title}</span>
            </span>
            <button
              type="button"
              onClick={() => setScoped(undefined)}
              className="shrink-0 rounded-chip px-1.5 py-0.5 text-[var(--text-tertiary)] underline-offset-2 outline-none transition-colors hover:text-[var(--text-primary)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
            >
              Show every thread
            </button>
          </p>
        ) : null}
        <ThreadsBrowser
          ref={browserRef}
          initialQuery={initialQuery}
          workspaceId={scoped?.workspaceId}
          onChoose={(thread) => onChoose(thread)}
          onPoint={point}
          onRemoveFromIsland={onRemoveFromIsland}
          className="min-h-0 flex-1"
          listClassName="pb-3"
        />
      </div>
      {preview?.seat ? (
        <div
          data-side={preview.seat.side}
          style={{ width: preview.seat.width }}
          className="island-preview absolute bottom-0 left-[calc(100%+12px)] h-[min(440px,52vh)] overflow-hidden rounded-[var(--radius-xl)] border border-[var(--card-border)] bg-[var(--card-paper)] shadow-[var(--shadow-lg)] data-[side=left]:left-auto data-[side=left]:right-[calc(100%+12px)]"
        >
          <ThreadPreview thread={preview.thread} />
        </div>
      ) : null}
    </div>
  );
}
