"use client";

import { carryWorkBeside } from "./page-sides";
import { IconButton } from "@/components/ui/icon-button";
import { useEffect } from "react";
import type { SpectraLiveExchange } from "../ai/use-spectra-run";
import { useWatch } from "../collaboration/use-watch";
import { spectraBus } from "../events";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { ThreadConversation } from "./conversation-part";
import { StudioSplitShell } from "./artifact-studio-shell";
import { WatchButton } from "./watch-button";
import { runIdForLiveThread } from "../island/run-tabs";
import { acknowledgeViewportReady } from "../viewport-readiness";
import { threadHref } from "../chat/home-routes";

export function LiveThreadPanel({
  threadId,
  title,
  liveExchange = null,
  width,
  onWidthChange,
  onClose,
  onOpenArtifact,
  onOpenWorkspace,
  overlay,
  tabbed = false,
}: {
  threadId: string;
  title: string;
  liveExchange?: SpectraLiveExchange | null;
  width: number;
  onWidthChange: (width: number, fitted?: boolean) => void;
  onClose: () => void;
  onOpenArtifact?: (artifactId: string) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
  /** Workbench-row controlled presentation (`resolveWorkbenchPanes`). */
  overlay?: boolean;
  /** In the Side's row of tabs: the tab names it and carries "open as a page" and close, so no header of its own. */
  tabbed?: boolean;
}) {
  const router = useSpectraRouter();
  const state = liveExchange?.status;
  const standing = state === "starting" || state === "streaming" ? "Spectra is working" : state === "waiting" ? "Waiting for you" : null;
  const watch = useWatch(liveExchange?.runId ?? runIdForLiveThread(threadId));
  useEffect(() => {
    const frame = requestAnimationFrame(() => acknowledgeViewportReady({
      targetId: threadId,
      view: "conversation",
    }));
    return () => cancelAnimationFrame(frame);
  }, [threadId]);
  return (
    <StudioSplitShell
      width={width}
      onWidthChange={onWidthChange}
      ariaLabel={title || "Thread"}
      cssWidthVariable="--spectra-live-thread-width"
      overlay={overlay}
    >
      <div className="relative flex h-full min-h-0 flex-col bg-[var(--bg-primary)]">
        {/* The thread's name, and what Spectra is doing in it while it does something: the island card's header. */}
        {tabbed ? null : <header className="flex h-14 min-w-0 shrink-0 items-center gap-2 overflow-hidden border-b border-[var(--card-border-soft)] pl-5 pr-3">
          <div className="min-w-0 flex-1 overflow-hidden">
            <h2
              data-thread-title=""
              className="truncate font-display text-title font-medium leading-6 text-[var(--text-primary)]"
              title={title || "Thread"}
            >
              {title || "Thread"}
            </h2>
            {standing ? (
              <p className="truncate text-micro text-[var(--text-tertiary)]">
                {standing}
              </p>
            ) : null}
          </div>
          {/* The card's own actions (thread-view.tsx): watch the run while it works, open the thread as a page, close. */}
          {standing === "Spectra is working" && watch.label === "Watch" ? (
            <WatchButton watch={watch} />
          ) : null}
          <IconButton
            icon="openFull"
            label="Open as page"
            onClick={() => {
              carryWorkBeside();
              onClose();
              router.push(threadHref(threadId));
            }}
          />
          <IconButton icon="close" label="Close thread" onClick={onClose} />
        </header>}
        {tabbed && standing === "Spectra is working" && watch.label === "Watch" ? (
          <div className="pointer-events-none absolute left-3 top-2.5 z-chrome flex">
            <WatchButton watch={watch} />
          </div>
        ) : null}
        {/* The island stands over the page beside the Side, never under it, so the thread runs to the bottom. */}
        {/* Pressing the thread turns the island's field to it: the reply is written there, not in a field of its own. */}
        <div
          className="min-h-0 flex-1"
          onClick={(event) => {
            if ((event.target as Element).closest("button, a, input, textarea, select, [role='menuitem']") || window.getSelection()?.toString()) return;
            spectraBus.emit("island.compose", { thread: { threadId, title } });
          }}
        >
          <ThreadConversation
            threadId={threadId}
            compact
            liveExchange={liveExchange}
            onOpenArtifact={onOpenArtifact}
            onOpenWorkspace={onOpenWorkspace}
          />
        </div>
      </div>
    </StudioSplitShell>
  );
}
