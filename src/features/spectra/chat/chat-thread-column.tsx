"use client";

import { forwardRef, useRef } from "react";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import type { SpectraThread } from "../data/api";
import { useLayoutProfile } from "../shell/layout-profile";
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
    selectedId: string | null;
    onChoose: (thread: SpectraThread) => void;
    onNewThread: () => void;
    onHide: () => void;
  }
>(function ChatThreadColumn({ selectedId, onChoose, onNewThread, onHide }, ref) {
  // The width lives on the page root, where the island reads it to centre itself over the conversation.
  const root = useRef<HTMLElement | null>(typeof document === "undefined" ? null : document.documentElement);
  // Beside ChatGPT or Claude, a new conversation is one in the chat.
  const { island } = useLayoutProfile();
  return (
    <aside aria-label="Threads" style={{ width: `var(--spectra-lead-width, ${THREAD_COLUMN_WIDTH}px)` }} className="chat-thread-column relative flex shrink-0 flex-col">
      <PanelResizer target={root} variable="--spectra-lead-width" storageKey={THREAD_COLUMN_KEY} min={THREAD_COLUMN_MIN} max={THREAD_COLUMN_MAX} initial={THREAD_COLUMN_WIDTH} label="Resize threads" alwaysSet />
      <div className="flex h-14 shrink-0 items-center gap-2 pl-5 pr-3">
        <h2 className="min-w-0 flex-1 font-display text-heading font-medium leading-none text-[var(--text-primary)]">Threads</h2>
        <IconButton icon="sidebar" label="Hide threads" onClick={onHide} />
      </div>
      {island ? (
        <div className="shrink-0 px-3 pb-3">
          <button type="button" onClick={onNewThread} aria-keyshortcuts="Control+Shift+N" className="chat-new-thread">
            <Icon name="add" size={16} />
            <span className="flex-1 text-left">New thread</span>
            <kbd>Ctrl Shift N</kbd>
          </button>
        </div>
      ) : null}
      <ThreadsBrowser ref={ref} selectedId={selectedId} onChoose={(thread) => onChoose(thread)} className="min-h-0 flex-1" listClassName="pb-28" />
    </aside>
  );
});
