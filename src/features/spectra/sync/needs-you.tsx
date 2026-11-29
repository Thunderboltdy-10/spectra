"use client";

import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Doc } from "../../../../convex/_generated/dataModel";
import { Icon } from "@/components/icons/icon";
import { cn } from "@/lib/utils";
import { SYNC_STATES } from "./states";

/*
 * Needs you (01-map.md, "Toasts, Needs you and activity"): one list across
 * Spectra of the decisions only the person can make. The same entries show on
 * Connections › Overview (three, then "See all"), behind the bell and as one
 * line on Home. Each entry has the buttons that settle it.
 */

export type NeedsYouItem = {
  id: string;
  kind: Doc<"needsYou">["kind"];
  title: string;
  detail?: string;
  workId?: string;
  actions: Doc<"needsYou">["actions"];
  updatedAt: number;
};

export type NeedsYouList = { entries: NeedsYouItem[]; count: number; more: boolean };

/** Where Connections lives until Phase 3 renames Devices. */
export const CONNECTIONS_HREF = "/devices";

export function useNeedsYou(limit = 3, enabled = true): NeedsYouList | undefined {
  return useQuery(api.needsYou.list, enabled ? { limit } : "skip") as NeedsYouList | undefined;
}

export function actionHref(action: NeedsYouItem["actions"][number], entry: Pick<NeedsYouItem, "workId">) {
  if (action.to === "work" && entry.workId) return `/library/${encodeURIComponent(entry.workId)}`;
  return CONNECTIONS_HREF;
}

/** "3 things need you", or "50+ things need you" past the cap. */
export function needsYouCountWords(list: Pick<NeedsYouList, "count" | "more">) {
  const count = list.more ? `${list.count}+` : String(list.count);
  return list.count === 1 && !list.more ? "1 thing needs you" : `${count} things need you`;
}

/** One entry: the filled dot, the sentence, the reason and its buttons. */
export function NeedsYouRow({ entry, onChoose, className }: { entry: NeedsYouItem; onChoose?: () => void; className?: string }) {
  const look = SYNC_STATES["needs-you"];
  return (
    <li className={cn("flex items-start gap-2.5 rounded-control px-2.5 py-2", className)} data-needs-you={entry.kind}>
      <Icon name="needsYou" size={14} accent={look.accent} className="mt-0.5 shrink-0" label={look.word} />
      <div className="min-w-0 flex-1">
        <p className="text-caption font-medium text-[var(--text-primary)]">{entry.title}</p>
        {entry.detail ? <p className="mt-0.5 text-micro text-[var(--text-secondary)]">{entry.detail}</p> : null}
      </div>
      <div className="flex shrink-0 gap-1">
        {entry.actions.map((action) => (
          <Link
            key={action.label}
            href={actionHref(action, entry)}
            prefetch={false}
            onClick={onChoose}
            className="inline-flex h-7 items-center rounded-chip border border-[var(--border-default)] px-2.5 text-micro font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            {action.label}
          </Link>
        ))}
      </div>
    </li>
  );
}

/** The list on Connections › Overview: at most three, then "See all". */
export function NeedsYouSection({ list, shown = 3, onSeeAll }: { list: NeedsYouList | undefined; shown?: number; onSeeAll?: () => void }) {
  if (!list?.count) return null;
  return (
    <section aria-labelledby="needs-you-heading" className="hub-needs" data-needs-you-list>
      <div className="hub-needs-head">
        <h2 id="needs-you-heading" className="hub-heading">
          Needs you
        </h2>
        {list.count > shown && onSeeAll ? (
          <button type="button" className="hub-link" onClick={onSeeAll}>
            See all {list.more ? `${list.count}+` : list.count}
          </button>
        ) : null}
      </div>
      <ul className="flex flex-col gap-0.5">
        {list.entries.slice(0, shown).map((entry) => (
          <NeedsYouRow key={entry.id} entry={entry} />
        ))}
      </ul>
    </section>
  );
}

/** Home's one line: how many, and the way to them. */
export function NeedsYouLine({ list }: { list: NeedsYouList | undefined }) {
  if (!list?.count) return null;
  return (
    <Link
      href={CONNECTIONS_HREF}
      prefetch={false}
      className="inline-flex items-center gap-2 rounded-chip px-2 py-1 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      data-needs-you-line
    >
      <Icon name="needsYou" size={12} accent={SYNC_STATES["needs-you"].accent} />
      {needsYouCountWords(list)}
    </Link>
  );
}
