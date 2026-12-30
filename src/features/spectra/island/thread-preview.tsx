"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { GhostLines } from "@/components/ui/skeleton";
import { SpectraRichContent } from "../components/conversation-part";
import { formatRelativeTime } from "../components/spectra-view-model";
import { getSpectraThreadMessages, type SpectraThread } from "../data/api";

/*
 * A thread seen from Threads before it is opened (ISLAND.md, "Threads"): its
 * last few exchanges on a sheet beside the list, opened at the newest.
 * Pointing along the list turns the sheet; pressing opens the thread.
 */

export type PreviewSeat = { side: "right" | "left"; width: number };

const WIDEST = 420;
/** On the right this much is enough: the left would cover the sidebar. */
const COMFORTABLE = 340;
const NARROWEST = 280;
/** Air between the list and the sheet, and between the sheet and the window's edge. */
const AIR = 12;

/** Where the sheet fits beside the list: on the right when there is room, else on the left; null when neither has any (a phone). */
export function previewSeat(list: { left: number; right: number }, windowWidth: number): PreviewSeat | null {
  const right = windowWidth - list.right - 2 * AIR;
  const left = list.left - 2 * AIR;
  const side = right >= COMFORTABLE || right >= left ? "right" : "left";
  const width = Math.min(WIDEST, Math.floor(side === "right" ? right : left));
  return width >= NARROWEST ? { side, width } : null;
}

type Exchange = { asked: string; answer: string };

/** The last few exchanges: the sheet opens at the newest, and scrolling up reads back. */
const RECENT_MESSAGES = 12;
/** Exchanges already read stay at hand, so pointing back is instant; a thread that moved on is read again. */
const read = new Map<string, Exchange[]>();
const NOTHING: Exchange[] = [];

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

/** The thread's last exchanges, "failed" when they couldn't be read, null while they are. No id: nothing was said yet. */
function useLastExchanges(threadId: string, at: number): Exchange[] | "failed" | null {
  const key = `${threadId}:${at}`;
  const [exchanges, setExchanges] = useState<{ key: string; value: Exchange[] | "failed" } | null>(null);
  useEffect(() => {
    if (!threadId || read.has(key)) return;
    let current = true;
    getSpectraThreadMessages(threadId, undefined, RECENT_MESSAGES)
      .then(({ messages }) => {
        const value = exchangesOf(messages);
        read.set(key, value);
        if (current) setExchanges({ key, value });
      })
      .catch(() => current && setExchanges({ key, value: "failed" }));
    return () => {
      current = false;
    };
  }, [key, threadId]);
  if (!threadId) return NOTHING;
  return read.get(key) ?? (exchanges?.key === key ? exchanges.value : null);
}

export function ThreadPreview({ thread }: { thread: SpectraThread }) {
  const at = thread.lastMessageAt ?? thread.updatedAt;
  const exchanges = useLastExchanges(thread._id, at);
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
        <p className="text-micro text-[var(--text-tertiary)]">{formatRelativeTime(at)}</p>
      </header>
      <div
        key={thread._id}
        ref={bodyRef}
        className="island-content-in min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 [mask-image:linear-gradient(to_bottom,transparent,black_28px)]"
      >
        {!exchanges ? (
          <GhostLines count={5} />
        ) : exchanges === "failed" ? (
          <p className="text-caption text-[var(--text-tertiary)]">This thread couldn&apos;t be read just now.</p>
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
