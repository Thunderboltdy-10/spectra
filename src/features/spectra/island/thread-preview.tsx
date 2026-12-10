"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { GhostLines } from "@/components/ui/skeleton";
import { SpectraRichContent } from "../components/spectra-rich-content";
import { formatRelativeTime } from "../components/spectra-view-model";
import { getSpectraThreadMessages, type SpectraThread } from "../data/api";

/*
 * A thread seen from Threads before it is opened (ISLAND.md, "Threads"): its
 * last few exchanges on a sheet beside the list, opened at the newest.
 * Pointing along the list turns the sheet; pressing opens the thread.
 */

type Exchange = { asked: string; answer: string };

/** The last few exchanges: the sheet opens at the newest, and scrolling up reads back. */
const RECENT_MESSAGES = 12;
/** Exchanges already read stay at hand, so pointing back is instant. */
const read = new Map<string, Exchange[]>();

function exchangesOf(messages: { role: string; content: string }[]): Exchange[] {
  const exchanges: Exchange[] = [];
  for (const message of messages) {
    const text = message.content.trim();
    if (message.role === "user") exchanges.push({ asked: text, answer: "" });
    else if (message.role === "assistant" && text) {
      if (!exchanges.length) exchanges.push({ asked: "", answer: "" });
      const last = exchanges[exchanges.length - 1];
      last.answer = last.answer ? `${last.answer}

${text}` : text;
    }
  }
  return exchanges;
}

function useLastExchanges(threadId: string) {
  const [exchanges, setExchanges] = useState<{ threadId: string; value: Exchange[] } | null>(null);
  useEffect(() => {
    if (read.has(threadId)) return;
    let current = true;
    getSpectraThreadMessages(threadId, undefined, RECENT_MESSAGES)
      .then(({ messages }) => {
        const value = exchangesOf(messages);
        read.set(threadId, value);
        if (current) setExchanges({ threadId, value });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [threadId]);
  return read.get(threadId) ?? (exchanges?.threadId === threadId ? exchanges.value : null);
}

export function ThreadPreview({ thread }: { thread: SpectraThread }) {
  const exchanges = useLastExchanges(thread._id);
  const bodyRef = useRef<HTMLDivElement>(null);
  // It opens where the thread is now, its end; scrolling up reads back.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (body && exchanges) body.scrollTop = body.scrollHeight;
  }, [exchanges, thread._id]);
  return (
    <aside aria-label={`${thread.title}, last exchange`} className="flex h-full flex-col overflow-hidden">
      <header className="shrink-0 border-b border-[var(--card-border-soft)] px-5 pb-3 pt-4">
        <h3 className="truncate font-display text-title font-medium leading-6 text-[var(--text-primary)]">{thread.title}</h3>
        <p className="text-micro text-[var(--text-tertiary)]">{formatRelativeTime(thread.lastMessageAt ?? thread.updatedAt)}</p>
      </header>
      <div
        key={thread._id}
        ref={bodyRef}
        className="island-content-in min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 [mask-image:linear-gradient(to_bottom,transparent,black_28px)]"
      >
        {!exchanges ? (
          <GhostLines count={5} />
        ) : exchanges.length ? (
          exchanges.map((exchange, index) => (
            <div key={index} className={index ? "mt-6" : undefined}>
              {exchange.asked ? (
                <p className="mb-3 ml-auto w-fit max-w-[85%] rounded-surface bg-[var(--bg-secondary)] px-3 py-1.5 text-ui leading-6 text-[var(--text-primary)]">{exchange.asked}</p>
              ) : null}
              {exchange.answer ? (
                <SpectraRichContent content={exchange.answer} className="text-ui leading-6 text-[var(--text-primary)]" />
              ) : index === exchanges.length - 1 ? (
                <p className="text-caption text-[var(--text-tertiary)]">No answer yet.</p>
              ) : null}
            </div>
          ))
        ) : (
          <p className="text-caption text-[var(--text-tertiary)]">Nothing said in this thread yet.</p>
        )}
      </div>
    </aside>
  );
}
