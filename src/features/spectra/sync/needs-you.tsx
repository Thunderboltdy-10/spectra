"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { Icon } from "@/components/icons/icon";
import { WorkingMark } from "@/components/ui/skeleton";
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
  /** An email that couldn't be sent. */
  emailId?: string;
  actions: Doc<"needsYou">["actions"];
  updatedAt: number;
};

export type NeedsYouList = { entries: NeedsYouItem[]; count: number; more: boolean };

/** Where Connections lives. */
export const CONNECTIONS_HREF = "/connections";

export function useNeedsYou(limit = 3, enabled = true): NeedsYouList | undefined {
  return useQuery(api.needsYou.list, enabled ? { limit } : "skip") as NeedsYouList | undefined;
}

export function actionHref(action: NeedsYouItem["actions"][number], entry: Pick<NeedsYouItem, "workId" | "emailId">) {
  if (action.to === "settle" || action.to === "show") return CONNECTIONS_HREF;
  if (action.to === "work" && entry.workId) return `/library/${encodeURIComponent(entry.workId)}`;
  if (action.to === "mail") return entry.emailId ? `/mail?email=${encodeURIComponent(entry.emailId)}` : "/mail";
  return CONNECTIONS_HREF;
}

/** "3 things need you", or "50+ things need you" past the cap. */
export function needsYouCountWords(list: Pick<NeedsYouList, "count" | "more">) {
  const count = list.more ? `${list.count}+` : String(list.count);
  return list.count === 1 && !list.more ? "1 thing needs you" : `${count} things need you`;
}

const CHIP = "inline-flex h-7 items-center gap-1 rounded-chip border border-[var(--border-default)] px-2.5 text-micro font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-60";

/**
 * One entry: the filled dot, the sentence, the reason and its buttons. Most
 * buttons open the place the decision is made; a held batch is decided right
 * here, and "Show me" opens what it holds under the sentence.
 */
export function NeedsYouRow({ entry, onChoose, className }: { entry: NeedsYouItem; onChoose?: () => void; className?: string }) {
  const look = SYNC_STATES["needs-you"];
  const [working, setWorking] = useState<string | null>(null);
  const [showing, setShowing] = useState(false);
  const inPlace = entry.actions.some((action) => action.to === "settle" || action.to === "show");
  return (
    <li
      className={cn("rounded-control px-2.5 py-2", inPlace ? "flex flex-col gap-2" : "flex items-start gap-2.5", className)}
      data-needs-you={entry.kind}
      data-working={working ? "" : undefined}
    >
      <div className={cn("flex min-w-0 items-start gap-2.5", !inPlace && "flex-1")}>
        <Icon name="needsYou" size={14} accent={look.accent} className="mt-0.5 shrink-0" label={look.word} />
        <div className="min-w-0 flex-1">
          <p className="text-caption font-medium text-[var(--text-primary)]">{entry.title}</p>
          {entry.detail ? <p className="mt-0.5 text-micro text-[var(--text-secondary)]">{entry.detail}</p> : null}
        </div>
      </div>
      <div className={cn("flex shrink-0 flex-wrap gap-1", inPlace && "pl-6")}>
        {entry.actions.map((action) => {
          if (action.to === "settle" && action.settle)
            return <SettleButton key={action.label} needsYouId={entry.id} label={action.label} choice={action.settle} working={working} onWorking={setWorking} />;
          if (action.to === "show")
            return (
              <button key={action.label} type="button" aria-expanded={showing} onClick={() => setShowing((open) => !open)} className={CHIP}>
                <Icon name="chevronDown" size={12} className={cn("transition-transform duration-200", showing && "rotate-180")} />
                {showing ? "Hide" : action.label}
              </button>
            );
          return (
            <Link key={action.label} href={actionHref(action, entry)} prefetch={false} onClick={onChoose} className={CHIP}>
              {action.label}
            </Link>
          );
        })}
      </div>
      {showing ? <HeldList needsYouId={entry.id} onChoose={onChoose} /> : null}
    </li>
  );
}

/** A choice made in place; the row shows it is working until the list moves on. */
function SettleButton({ needsYouId, label, choice, working, onWorking }: {
  needsYouId: string;
  label: string;
  choice: "trash-held" | "keep-held" | "retry";
  working: string | null;
  onWorking: (choice: string | null) => void;
}) {
  const settle = useMutation(api.sourceDeletes.settleHeld);
  return (
    <button
      type="button"
      disabled={Boolean(working)}
      onClick={async () => {
        onWorking(choice);
        try {
          await settle({ needsYouId: needsYouId as Id<"needsYou">, choice });
        } finally {
          onWorking(null);
        }
      }}
      className={cn(CHIP, choice === "trash-held" && "border-transparent bg-[var(--bg-tertiary)]")}
    >
      {working === choice ? <WorkingMark className="size-3" /> : null}
      {label}
    </button>
  );
}

/** What a held batch holds, each with its way back. */
function HeldList({ needsYouId, onChoose }: { needsYouId: string; onChoose?: () => void }) {
  const items = useQuery(api.sourceDeletes.held, { needsYouId: needsYouId as Id<"needsYou"> });
  const putBack = useMutation(api.sourceDeletes.putBack);
  const [back, setBack] = useState<Set<string>>(() => new Set());
  if (!items) return <WorkingMark className="ml-6 size-3" label="Loading" />;
  return (
    <ul className="needs-held ml-6 flex max-h-48 flex-col overflow-y-auto rounded-control border border-[var(--border-subtle)]" data-held-list>
      {items.map((item, index) => (
        <li key={item._id} className="needs-held-row flex items-center gap-2 px-2.5 py-1.5" style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}>
          <Link href={`/library/${encodeURIComponent(item.workId)}`} prefetch={false} onClick={onChoose} className="min-w-0 flex-1 truncate text-micro text-[var(--text-primary)] hover:underline">
            {item.title}
          </Link>
          {item.canPutBack ? (
            back.has(item._id) ? (
              <span className="inline-flex items-center gap-1 text-micro text-[var(--brand-primary)]">
                <Icon name="check" size={12} />
                On its way back
              </span>
            ) : (
              <button
                type="button"
                className="text-micro font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                onClick={async () => {
                  setBack((done) => new Set(done).add(item._id));
                  await putBack({ id: item._id });
                }}
              >
                Put it back
              </button>
            )
          ) : null}
        </li>
      ))}
    </ul>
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
