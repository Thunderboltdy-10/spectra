"use client";

import { forwardRef, useEffect, useRef } from "react";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { Icon } from "@/components/icons";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { IconButton } from "@/components/ui/icon-button";
import type { SpectraThread } from "../data/api";
import { useLayoutProfile } from "../shell/layout-profile";
import { usePhone } from "../shell/phone";
import { ThreadsBrowser, type ThreadsBrowserHandle } from "../threads/threads-view";
import { THREAD_COLUMN_KEY, THREAD_COLUMN_MAX, THREAD_COLUMN_MIN, THREAD_COLUMN_WIDTH } from "./use-thread-column";

/*
 * Every thread beside the conversation (SHELL.md, "The chat page"): a new one
 * is the first, always-visible button; below it the search that reads meaning
 * as well as words, and the threads grouped by what is moving and when.
 */

export const ChatThreadColumn = forwardRef<
  ThreadsBrowserHandle,
  {
    /** On a phone it stays mounted, so the sheet leaves the way it came. */
    open?: boolean;
    /** The page is too narrow for both: it lies over the conversation, and a press outside or Escape puts it back. */
    over?: boolean;
    selectedId: string | null;
    onChoose: (thread: SpectraThread) => void;
    onNewThread: () => void;
    onHide: () => void;
  }
>(function ChatThreadColumn({ open = true, over = false, selectedId, onChoose, onNewThread, onHide }, ref) {
  // The width lives on the page root, where the island reads it to centre itself over the conversation.
  const root = useRef<HTMLElement | null>(typeof document === "undefined" ? null : document.documentElement);
  // Beside ChatGPT or Claude, a new conversation is one in the chat.
  const { island } = useLayoutProfile();
  const phone = usePhone();
  const column = useRef<HTMLElement>(null);
  const hide = useRef(onHide);
  useEffect(() => {
    hide.current = onHide;
  });
  useEffect(() => {
    if (!over || phone || !open) return;
    const press = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!column.current?.contains(target) && !target.closest("[role='menu'], [role='dialog'], [role='alertdialog']")) hide.current();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) hide.current();
    };
    document.addEventListener("pointerdown", press);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("keydown", key);
    };
  }, [open, over, phone]);
  const fresh = island ? (
    <div className="shrink-0 px-3 pb-3">
      <button
        type="button"
        onClick={() => {
          if (over) onHide();
          onNewThread();
        }}
        aria-keyshortcuts="Control+Shift+N"
        className="chat-new-thread"
      >
        <Icon name="add" size={16} />
        <span className="flex-1 text-left">New thread</span>
        <kbd>Ctrl Shift N</kbd>
      </button>
    </div>
  ) : null;
  // On a phone they rise over the conversation, and picking one puts them away.
  if (phone)
    return (
      <BottomSheet open={open} tall label="Threads" onOpenChange={(next) => !next && onHide()}>
        <h2 className="shrink-0 px-5 pb-3 font-display text-heading font-medium leading-none text-[var(--text-primary)]">Threads</h2>
        <div className="contents" onClick={onHide}>
          {fresh}
        </div>
        <ThreadsBrowser
          ref={ref}
          selectedId={selectedId}
          onChoose={(thread) => {
            onHide();
            onChoose(thread);
          }}
          className="min-h-0 flex-1"
          listClassName="pb-6"
        />
      </BottomSheet>
    );
  return (
    <aside
      ref={column}
      aria-label="Threads"
      data-over={over || undefined}
      style={over ? undefined : { width: `var(--spectra-lead-width, ${THREAD_COLUMN_WIDTH}px)` }}
      className="chat-thread-column relative flex shrink-0 flex-col"
    >
      {over ? null : (
        <PanelResizer target={root} variable="--spectra-lead-width" storageKey={THREAD_COLUMN_KEY} min={THREAD_COLUMN_MIN} max={THREAD_COLUMN_MAX} initial={THREAD_COLUMN_WIDTH} label="Resize threads" alwaysSet />
      )}
      <div className="flex h-14 shrink-0 items-center gap-2 pl-5 pr-3">
        <h2 className="min-w-0 flex-1 font-display text-heading font-medium leading-none text-[var(--text-primary)]">Threads</h2>
        <IconButton icon="sidebar" label="Hide threads" onClick={onHide} />
      </div>
      {fresh}
      <ThreadsBrowser ref={ref} selectedId={selectedId} onChoose={(thread) => {
          if (over) onHide();
          onChoose(thread);
        }} className="min-h-0 flex-1" listClassName="pb-28" />
    </aside>
  );
});
