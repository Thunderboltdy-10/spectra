"use client";

import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { Icon, type IconName } from "@/components/icons";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { WorkingMark } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { formatRelativeTime } from "@/features/spectra/components/spectra-view-model";
import type { SpectraRunTab } from "@/features/spectra/data/api";
import { cancelPrefetchOnRest, prefetchOnRest } from "@/features/spectra/data/thread-cache";
import { useIslandExchange } from "@/features/spectra/island/engine";
import { isAskingRunStatus, isWorkingRunStatus, useRunTabs } from "@/features/spectra/island/run-tabs";
import { useSeenRuns } from "@/features/spectra/island/seen";
import { doingNow, workingLine } from "@/features/spectra/island/working-line";
import { plainTextFromStored } from "@/features/spectra/rich-content/adapters";

/*
 * What has one lasting chat, as a sidebar shows it: a work in the app's own
 * (rail-work.tsx), a project in Code's (code/projects/project-rail.tsx).
 */

export type RailState = "working" | "waiting" | "new" | null;

/** What every chat is doing, by its thread. */
export function useChatStates() {
  const tabs = useRunTabs();
  const [seen] = useSeenRuns();
  const byThread = useMemo(() => new Map(tabs.map((tab) => [tab.threadId, tab])), [tabs]);
  const stateOf = useCallback(
    (threadId: string | undefined): RailState => {
      const tab = threadId ? byThread.get(threadId) : undefined;
      if (!tab) return null;
      if (isAskingRunStatus(tab.run.status)) return "waiting";
      if (tab.helpers?.some((helper) => helper.needsPerson)) return "waiting";
      if (isWorkingRunStatus(tab.run.status) || tab.helpers?.length) return "working";
      return seen.has(tab.runId) || tab.seenRunId === tab.runId || tab.run.status === "cancelled" ? null : "new";
    },
    [byThread, seen],
  );
  return { byThread, stateOf };
}

export function HeadButton({ label, shortcut, icon, onClick }: { label: string; shortcut?: string; icon: IconName; onClick: (event: MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <Tooltip label={label} shortcut={shortcut} side="right">
      <button type="button" aria-label={label} onClick={onClick} className="rail-chats-button touch-target">
        <Icon name={icon} size={14} />
      </button>
    </Tooltip>
  );
}

/** What stands at a row's end: that it waits for the student, else when it was last touched. */
export function RowEnd({ state, at }: { state: RailState; at: number }) {
  if (state === "waiting") return <span className="rail-chat-end" data-waiting>Waiting</span>;
  return <span className="rail-chat-end">{state === "working" ? null : formatRelativeTime(at)}</span>;
}

/** What a work's main chat has to say right now: what it is on, that it waits, or its new words. Nothing while it rests. */
function happening(state: RailState, tab: SpectraRunTab | undefined, preview: string | undefined, live: string | undefined) {
  if (state === "waiting") return "Waiting for your answer";
  if (state === "new") return plainTextFromStored(preview || "").replace(/\s+/g, " ").trim() || "New reply";
  if (state !== "working") return null;
  if (tab && isWorkingRunStatus(tab.run.status)) return workingLine(live ?? tab.checkpointSummary ?? tab.recentSteps?.at(-1) ?? "");
  return tab?.helpers?.length === 1 ? "A helper is on it" : "Helpers are on it";
}

/**
 * A work, and under it, unfolded until someone folds it, its main chat with whoever is helping.
 * A project is its chat (`isChat`): one row, and only helpers under it.
 */
export function RailChatRow({ id, title, at, icon, isChat = false, threadId, preview, said = false, state, tab, current, onPage, open, onFold, onOpen, onChat = onOpen, onHelper }: {
  id: string;
  title: string;
  at: number;
  icon: IconName;
  isChat?: boolean;
  threadId?: string;
  /** Its chat's last words. */
  preview?: string;
  /** Something was said in its chat. */
  said?: boolean;
  state: RailState;
  tab?: SpectraRunTab;
  current: boolean;
  /** The conversation in sight. */
  onPage?: string;
  open: boolean;
  onFold: () => void;
  onOpen: () => void;
  onChat?: () => void;
  onHelper: (threadId: string) => void;
}) {
  const helpers = tab?.helpers;
  const chatOpen = Boolean(onPage) && onPage === threadId;
  const live = doingNow(useIslandExchange((exchange) => Boolean(tab) && exchange.runId === tab?.runId)?.steps.at(-1));
  const now = happening(state, tab, preview, live);
  // A chat nothing was said in yet has nothing to stand here for: what it belongs to opens with it.
  const has = Boolean(helpers?.length || (!isChat && (said || state)));
  const shown = has && open;
  // Unfolded, what is happening is said on the row it happens in.
  const own = shown && !isChat ? null : state;
  return (
    <li>
      <div className="rail-chat" data-work data-state={own ?? undefined} data-current={current || (chatOpen && !shown) || undefined}>
        <button
          type="button"
          data-rail-work={id}
          aria-current={current ? "true" : undefined}
          title={`${title}, ${formatRelativeTime(at)}`}
          className="rail-chat-open"
          onPointerEnter={() => threadId && prefetchOnRest(threadId)}
          onPointerLeave={cancelPrefetchOnRest}
          onClick={onOpen}
        >
          <span className="rail-chat-mark">{own === "working" ? <WorkingMark /> : <Icon name={icon} size={16} />}</span>
          <span className="rail-chat-title">{title}</span>
          <RowEnd state={own} at={at} />
        </button>
        {has ? (
          <button type="button" className="rail-chat-fold touch-target" aria-expanded={open} aria-label={open ? `Hide the chat of ${title}` : `Show the chat of ${title}`} onClick={onFold}>
            <Icon name="chevronRight" size={13} />
          </button>
        ) : null}
      </div>
      {shown ? (
        <ul className="rail-chat-under">
          {isChat ? null : <li>
            <button type="button" className="rail-main-chat" data-rail-chat={id} data-state={state ?? undefined} aria-current={chatOpen ? "true" : undefined} title={`The main chat of ${title}`} onClick={onChat}>
              <PrismLoader size={17} optics={state === "working" ? "working" : state === "waiting" ? "waiting" : "dormant"} />
              <span className="min-w-0 flex-1">
                <b>Main chat</b>
                {now ? <span>{now}</span> : null}
              </span>
            </button>
          </li>}
          {helpers?.map((helper) => (
            <li key={helper.threadId}>
              <button type="button" className="rail-chat-child" data-helper aria-current={onPage === helper.threadId ? "true" : undefined} title={`${helper.name} is helping Spectra with ${title}`} onClick={() => onHelper(helper.threadId)}>
                {helper.state === "waiting" || helper.state === "asking" ? <Icon name={helper.state === "waiting" ? "clock" : "help"} size={13} /> : <WorkingMark />}
                <span className="min-w-0 truncate">{helper.name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** What is folded in a sidebar, kept on this device: everything else stands open. */
export function useFolded(key: string): [readonly string[], (id: string) => void] {
  const [folded, setFolded] = useState<readonly string[]>([]);
  useEffect(() => {
    try {
      const kept: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
      if (Array.isArray(kept)) setFolded(kept.filter((id) => typeof id === "string"));
    } catch {
      // Storage can be off; the choice holds for this visit.
    }
  }, [key]);
  const fold = useCallback((id: string) => {
    setFolded((now) => {
      const next = now.includes(id) ? now.filter((each) => each !== id) : [...now, id].slice(-60);
      try {
        window.localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // As above.
      }
      return next;
    });
  }, [key]);
  return [folded, fold];
}
