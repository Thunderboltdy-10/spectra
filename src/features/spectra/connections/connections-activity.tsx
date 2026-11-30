"use client";

import Link from "next/link";
import { useMemo, useState, type CSSProperties } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { NeedsYouRow, useNeedsYou } from "../sync/needs-you";
import { SyncStateMark } from "../sync/sync-state-mark";
import { cueFromBinding } from "../sync/states";
import { KIND_NAME, type CloudBinding, type CloudKind, type CloudProvider } from "../connectors/cloud-links";
import { PROVIDER_GLYPH, ago, hueOf, type AccountOverview } from "./model";

/*
 * Connections › Activity (03): one feed of what syncing did, newest first,
 * filtered by connection. Everything that needs the person comes first.
 * Each line opens its artifact. Computers keep their own detailed feed on
 * Computers › Activity, one press away.
 */

type Row = {
  _id: string;
  workId: string;
  title: string;
  connectionId: string;
  provider: CloudProvider;
  kind: CloudKind;
  externalUrl?: string;
  state: CloudBinding["state"];
  pull: boolean;
  push: boolean;
  lastError?: string;
  syncedAt?: number;
  at: number;
};

export function ConnectionsActivity() {
  const feed = useQuery(api.cloudConnections.activity, {}) as { rows: Row[]; more: boolean } | undefined;
  const overview = useQuery(api.cloudConnections.overview, {}) as { connections: AccountOverview[] } | undefined;
  const needs = useNeedsYou(50);
  const [only, setOnly] = useState<string | null>(null);
  const accounts = useMemo(() => new Map((overview?.connections ?? []).map((account) => [account._id, account])), [overview]);
  const rows = (feed?.rows ?? []).filter((row) => !only || row.connectionId === only);

  return (
    <div className="cx-activity" data-spectra-section="activity">
      <div className="cx-filter" role="group" aria-label="Show activity from">
        <button type="button" className="cx-filter-chip" aria-pressed={!only} onClick={() => setOnly(null)}>
          Everything
        </button>
        {[...accounts.values()].map((account) => (
          <button
            key={account._id}
            type="button"
            className="cx-filter-chip"
            aria-pressed={only === account._id}
            style={{ "--cx-tint": hueOf(account.colour, "var(--accent)") } as CSSProperties}
            onClick={() => setOnly(only === account._id ? null : account._id)}
          >
            <Icon name={PROVIDER_GLYPH[account.provider]} size={12} />
            {account.nickname}
          </button>
        ))}
        <Link href="/connections/computers?tab=activity" className="cx-filter-chip">
          <Icon name="computer" size={12} />
          Computers
        </Link>
      </div>

      {!only && needs?.count ? (
        <ul className="cx-needs-list cx-activity-needs" aria-label="Needs you">
          {needs.entries.map((entry) => (
            <NeedsYouRow key={entry.id} entry={entry} className="cx-needs-row" />
          ))}
        </ul>
      ) : null}

      {feed === undefined ? (
        <div className="cx-feed cx-feed--ghost" data-life-ghost aria-hidden />
      ) : !rows.length ? (
        <p className="cx-quiet cx-feed-empty">{only ? "Nothing has synced through this account yet." : "Nothing has synced through an account yet. Files you bring in show here."}</p>
      ) : (
        <ol className="cx-feed">
          {rows.map((row) => {
            const account = accounts.get(row.connectionId);
            const cue = cueFromBinding({
              state: row.state, pull: row.pull, push: row.push, lastError: row.lastError, syncedAt: row.syncedAt,
              connectionState: account?.state ?? "active",
            } as CloudBinding);
            return (
              <li key={row._id} className="cx-feed-row" style={{ "--cx-tint": hueOf(account?.colour, "var(--accent)") } as CSSProperties}>
                <Link href={`/library/${encodeURIComponent(row.workId)}`} className="cx-feed-link">
                  <span className="cx-feed-glyph" aria-hidden>
                    <Icon name={PROVIDER_GLYPH[row.provider]} size={13} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{row.title}</span>
                  <SyncStateMark cue={cue} />
                  <span className="cx-feed-meta">
                    {KIND_NAME[row.kind]} · {account?.nickname ?? "An account"} · {ago(row.at)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
      {feed?.more && !only ? <p className="cx-quiet">Showing the latest {feed.rows.length}.</p> : null}
    </div>
  );
}
