"use client";

import type { ComponentProps } from "react";
import { GhostLines } from "@/components/ui/skeleton";
import { readyPart } from "../shell/ready-part";
import type { ThreadConversation as Conversation } from "./conversation-surface";
import type { SpectraRichContent as RichContent, SpectraStoredText as StoredText } from "./spectra-rich-content";

/*
 * A thread, and formatted words with their maths, for the parts of the shell
 * that show them on some pages only: the island, the Side, a question. Their
 * code is read once the page has settled (island-host.tsx), so it is here
 * before anything needs it and no page waits for it.
 */

/** A thread whose messages are still coming. */
export function ConversationGhost() {
  return (
    <div className="space-y-8 py-10" aria-label="Loading conversation">
      <div data-life-ghost className="ml-auto h-16 w-[58%] animate-pulse rounded-surface bg-[var(--bg-secondary)]" />
      {/* One ghost for the reply: its lines are bars of the same figure, so they settle as lines together. */}
      <div data-life-ghost className="space-y-3">
        <div data-life-ghost-bar className="h-3 w-24 animate-pulse rounded bg-[var(--bg-secondary)]" />
        <div data-life-ghost-bar className="h-3 w-full animate-pulse rounded bg-[var(--bg-secondary)]" />
        <div data-life-ghost-bar className="h-3 w-[72%] animate-pulse rounded bg-[var(--bg-secondary)]" />
      </div>
    </div>
  );
}

export const ThreadConversation = readyPart<ComponentProps<typeof Conversation>>(() => import("./conversation-surface").then((module) => module.ThreadConversation), () => (
  <div className="px-5">
    <ConversationGhost />
  </div>
));

export const SpectraRichContent = readyPart<ComponentProps<typeof RichContent>>(() => import("./spectra-rich-content").then((module) => module.SpectraRichContent), () => <GhostLines count={3} />);

export const SpectraStoredText = readyPart<ComponentProps<typeof StoredText>>(() => import("./spectra-rich-content").then((module) => module.SpectraStoredText), () => <GhostLines count={3} />);

/** Reads all three now; settles once they are here, or once one didn't come. */
export const prepareConversation = () => Promise.all([ThreadConversation.prepare(), SpectraRichContent.prepare(), SpectraStoredText.prepare()]);
