"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../../convex/_generated/api";
import { ChevronDown } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import type { RanKind, RanRow } from "../../../../../shared/ran";
import { RanDetails } from "../../device-jobs/ran-details";
import { timeAgo } from "../../devices/devices-model";
import { SettingGroup } from "./setting-rows";

/*
 * Settings, Permissions: the latest things Spectra ran by itself, with or
 * without a chat open (convex/ran.ts). A line opens to what a thread shows too.
 */

function kindName(kind: RanKind): string {
  switch (kind) {
    case "python": return "Python";
    case "draw": return "Drawing";
    case "export": return "File";
    case "print": return "Print";
    case "build": return "Building an app";
    case "look": return "Looking";
    case "command": return "Command";
    case "background": return "In the background";
  }
}

export function RanByItself() {
  // Each page of the list stays as it was read; only the first follows what happens now.
  const [pages, setPages] = useState<number[]>([]);
  const [now] = useState(() => Date.now());
  return (
    <SettingGroup title="What ran by itself" description="Python, files, commands on your computer and work in the background. Kept for 30 days.">
      <Page now={now} first onMore={pages.length ? undefined : (before) => setPages([before])} />
      {pages.map((before, index) => (
        <Page key={before} now={now} before={before} onMore={index === pages.length - 1 ? (next) => setPages((all) => [...all, next]) : undefined} />
      ))}
    </SettingGroup>
  );
}

function Page({ now, before, first = false, onMore }: { now: number; before?: number; first?: boolean; onMore?: (before: number) => void }) {
  const got = useQuery(api.ran.latest, before === undefined ? {} : { before });
  if (!got) return first ? <p role="status" className="px-3.5 py-3 text-caption text-[var(--text-tertiary)] sm:px-4">Reading the list…</p> : null;
  if (first && !got.rows.length) return <p className="px-3.5 py-3 text-caption text-[var(--text-secondary)] sm:px-4">Nothing yet. What Spectra runs for you will be listed here.</p>;
  const last = got.rows.at(-1);
  return (
    <>
      <ul className="space-y-1">
        {got.rows.map((row) => <Row key={row.id} row={row} now={Math.max(now, row.at)} />)}
      </ul>
      {got.more && last && onMore ? (
        <div className="px-3.5 pt-2 sm:px-4"><Button size="sm" variant="secondary" onClick={() => onMore(last.at)}>Show older</Button></div>
      ) : null}
    </>
  );
}

function Row({ row, now }: { row: RanRow; now: number }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen((is) => !is)} className="spectra-thinking-fold flex w-full items-center gap-3 rounded-card px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-secondary)] sm:px-4">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-ui font-medium text-[var(--text-primary)]">{row.title}</span>
          <span className="block truncate text-micro leading-[18px] text-[var(--text-secondary)]">
            {[kindName(row.kind), row.where, timeAgo(row.at, now)].filter(Boolean).join(" · ")}
          </span>
        </span>
        {row.ok ? null : <span className="shrink-0 text-caption text-[var(--danger)]">Failed</span>}
        <ChevronDown className="spectra-thinking-chevron" />
      </button>
      {open ? (
        <div className="px-3.5 pb-3 sm:px-4">
          <RanDetails ran={{ ...row, where: undefined }} />
          {row.threadId ? <Link href={`/home?threadId=${row.threadId}`} className="text-caption font-medium text-[var(--text-primary)] underline underline-offset-2">Open the chat</Link> : null}
        </div>
      ) : null}
    </li>
  );
}
