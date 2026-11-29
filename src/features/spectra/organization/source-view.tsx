"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Icon } from "@/components/icons/icon";
import type { IconName } from "@/components/icons/glyphs";
import { Button } from "@/components/ui/button";
import { LifeKey } from "@/components/ui/life-moments";
import { SyncStateMark } from "../sync/sync-state-mark";
import { SYNC_STATES, type SyncState } from "../sync/states";

/*
 * One connected source in the Library (docs/workspace/01-map.md, "A connected
 * source's view"): a header with the account and Manage in Connections, its
 * synced folders and where each sits, what of it is in the Library grouped by
 * place, and what Spectra has seen there but not added. Browse opens the Add
 * sheet on this source.
 */

export type SourceData = {
  key: string;
  kind: "computer" | "notion" | "google";
  glyph: IconName;
  name: string;
  state: SyncState;
  why?: string;
  manage: string;
  folders: { id: string; nodeId: string; name: string; place: string; files: number }[];
  library: { placeId: string | null; placeName: string; items: { nodeId: string; name: string; workId: string }[] }[];
  more: boolean;
  fresh: { id: string; name: string; where: string }[];
  linked?: { externalId: string; workId: string }[];
};

const KIND_WORD: Record<SourceData["kind"], string> = {
  computer: "Computer",
  google: "Google Drive",
  notion: "Notion",
};

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function SourceView({
  sourceKey,
  onGoTo,
  onOpenWork,
  onBrowse,
}: {
  sourceKey: string;
  onGoTo: (nodeId: string | null) => void;
  onOpenWork: (workId: string) => void;
  onBrowse: (source: { key: string; kind: SourceData["kind"] }) => void;
}) {
  const data = useQuery(api.connections.source, { key: sourceKey }) as SourceData | null | undefined;
  const resolveDiscovery = useMutation(api.bridgeSync.resolveDiscovery);
  const [adding, setAdding] = useState<ReadonlySet<string>>(new Set());

  if (data === undefined) return <SourceGhost />;
  if (data === null)
    return (
      <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 text-center">
        <Icon name="unlinked" size={28} className="text-[var(--text-tertiary)]" />
        <p className="text-subhead font-medium text-[var(--text-primary)]">This isn’t connected anymore</p>
        <Button asChild variant="secondary" size="sm">
          <Link href="/profile/connections">Open Connections</Link>
        </Button>
      </div>
    );

  const add = async (ids: string[]) => {
    setAdding((current) => new Set([...current, ...ids]));
    try {
      await resolveDiscovery({ requestIds: ids as Id<"syncDiscoveryRequests">[], action: "approve" });
      toast.success(ids.length === 1 ? "Adding it to your Library." : `Adding ${ids.length} to your Library.`);
    } catch {
      toast.error("That didn’t go through. Try again in a moment.");
      setAdding((current) => new Set([...current].filter((id) => !ids.includes(id))));
    }
  };
  const total = data.library.reduce((sum, group) => sum + group.items.length, 0);
  const look = SYNC_STATES[data.state];
  const fresh = data.fresh.filter((item) => !adding.has(item.id));

  return (
    <div className="source-view" data-source-kind={data.kind}>
      <header className="source-view-head">
        <span className="source-view-tile" aria-hidden data-working={data.state === "syncing" ? "true" : undefined}>
          <Icon name={data.glyph} size={26} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-title font-semibold text-[var(--text-primary)]">{data.name}</h2>
          <p className="flex items-center gap-1.5 text-ui text-[var(--text-secondary)]">
            {KIND_WORD[data.kind]}
            {data.state === "synced" ? null : (
              <>
                <SyncStateMark cue={{ state: data.state, why: data.why }} />
                <span style={{ color: look.accent }}>{data.why ?? look.word}</span>
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link href={data.manage}>Manage in Connections</Link>
          </Button>
          <Button variant="primary" size="sm" onClick={() => onBrowse({ key: data.key, kind: data.kind })}>
            <Icon name="search" size={14} />
            Browse
          </Button>
        </div>
      </header>

      {fresh.length ? (
        <section className="source-view-block" aria-label="New">
          <div className="source-view-label">
            <h3>New</h3>
            <span className="text-caption text-[var(--text-tertiary)]">Seen here, not in your Library yet</span>
            {fresh.length > 1 ? (
              <Button variant="secondary" size="sm" className="ml-auto" onClick={() => void add(fresh.map((item) => item.id))}>
                Add all
              </Button>
            ) : null}
          </div>
          <ul className="source-view-fresh">
            {fresh.map((item) => (
              <li key={item.id}>
                <LifeKey id={item.id} />
                <Icon name="document" size={15} className="text-[var(--text-tertiary)]" />
                <span className="min-w-0 flex-1 truncate text-body text-[var(--text-primary)]">{item.name}</span>
                <span className="hidden truncate text-caption text-[var(--text-tertiary)] sm:inline">{item.where}</span>
                <Button variant="ghost" size="sm" onClick={() => void add([item.id])}>
                  Add
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.folders.length ? (
        <section className="source-view-block" aria-label="Synced folders">
          <div className="source-view-label">
            <h3>Synced folders</h3>
          </div>
          <div className="source-view-folders">
            {data.folders.map((folder) => (
              <button key={folder.id} type="button" className="synced-folder-card" onClick={() => onGoTo(folder.nodeId)}>
                <SyncedFolderDrawing />
                <span className="min-w-0">
                  <span className="block truncate text-body font-medium text-[var(--text-primary)]">{folder.name}</span>
                  <span className="block truncate text-caption text-[var(--text-tertiary)]">
                    In {folder.place} · {plural(folder.files, "file")}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <section className="source-view-block" aria-label="In your Library">
        <div className="source-view-label">
          <h3>In your Library</h3>
          {total ? <span className="text-caption tabular-nums text-[var(--text-tertiary)]">{data.more ? `${total}+` : total}</span> : null}
        </div>
        {data.library.length === 0 ? (
          <div className="source-view-empty">
            <Icon name="library" size={22} className="text-[var(--text-tertiary)]" />
            <p className="text-ui text-[var(--text-secondary)]">Nothing from here yet.</p>
            <Button variant="secondary" size="sm" onClick={() => onBrowse({ key: data.key, kind: data.kind })}>
              Browse {data.name}
            </Button>
          </div>
        ) : (
          <div className="source-view-groups">
            {data.library.map((group) => (
              <div key={group.placeId ?? "root"} className="source-view-group">
                <button type="button" className="source-view-place" onClick={() => onGoTo(group.placeId)}>
                  <Icon name="folder" size={14} />
                  <span className="truncate">{group.placeName}</span>
                  <span className="tabular-nums text-[var(--text-tertiary)]">{group.items.length}</span>
                </button>
                <ul>
                  {group.items.map((item) => (
                    <li key={item.nodeId}>
                      <button type="button" onClick={() => onOpenWork(item.workId)}>
                        <span className="truncate">{item.name}</span>
                        <Icon name={data.glyph} size={12} className="source-view-origin" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** A folder drawing with two small arrows: a folder that stays in step with its source. */
export function SyncedFolderDrawing({ size = 40 }: { size?: number }) {
  return (
    <svg className="synced-folder-drawing" width={size} height={size * 0.8} viewBox="0 0 40 32" aria-hidden>
      <path className="synced-folder-back" d="M3 6.5a2.5 2.5 0 0 1 2.5-2.5h9l3 3.5h17a2.5 2.5 0 0 1 2.5 2.5v17a2.5 2.5 0 0 1-2.5 2.5h-29A2.5 2.5 0 0 1 3 27Z" />
      <path className="synced-folder-front" d="M3 12.5A2.5 2.5 0 0 1 5.5 10h29a2.5 2.5 0 0 1 2.5 2.5V27a2.5 2.5 0 0 1-2.5 2.5h-29A2.5 2.5 0 0 1 3 27Z" />
      <g className="synced-folder-arrows">
        <path d="M15 18.5a5 5 0 0 1 9-2.2M25 16.3v-2.8M25 16.3h-2.8" />
        <path d="M25 21a5 5 0 0 1-9 2.2M15 23.2V26M15 23.2h2.8" />
      </g>
    </svg>
  );
}

function SourceGhost() {
  return (
    <div className="source-view" data-life-ghost aria-hidden>
      <div className="source-view-head">
        <div data-life-ghost-bar className="size-12 rounded-card bg-[var(--bg-tertiary)]" />
        <div className="flex flex-1 flex-col gap-2">
          <div data-life-ghost-bar className="h-5 w-48 rounded-chip bg-[var(--bg-tertiary)]" />
          <div data-life-ghost-bar className="h-3.5 w-24 rounded-chip bg-[var(--bg-tertiary)]" />
        </div>
      </div>
      <div className="source-view-folders mt-6">
        {[0, 1, 2].map((row) => (
          <div key={row} data-life-ghost-bar className="h-16 rounded-card bg-[var(--bg-tertiary)]" />
        ))}
      </div>
    </div>
  );
}
