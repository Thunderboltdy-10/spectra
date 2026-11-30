"use client";

import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons/icon";
import type { IconName } from "@/components/icons/glyphs";
import { Tooltip } from "@/components/ui/tooltip";
import { LifeKey } from "@/components/ui/life-moments";
import { cn } from "@/lib/utils";
import { SyncStateMark } from "../sync/sync-state-mark";
import type { SyncState } from "../sync/states";

/*
 * The Library sidebar's Connected section (docs/workspace/01-map.md,
 * "Sidebar"): each computer and each account with files, its glyph, and a
 * state only when it isn't Synced. The "+" opens Connections, where things are
 * connected. Opening a row shows that source's view in the Library.
 */

export type ConnectedSource = {
  key: string;
  kind: "computer" | "notion" | "google" | "microsoft";
  /** The account's own colour (Connections), tinting its glyph. */
  colour?: string;
  glyph: IconName;
  name: string;
  state: SyncState;
  why?: string;
};

/** Where things are connected: the Connect sheet on Connections. */
export const CONNECT_HREF = "/connections?add=1";

/** The tile's tint per kind, so a computer and an account read apart at a glance. */
export const SOURCE_TINT: Record<ConnectedSource["kind"], string> = {
  computer: "var(--accent-cyan)",
  google: "var(--success)",
  notion: "var(--text-primary)",
  microsoft: "var(--hue-blue)",
};

/** A source's tint: the account's own colour when it has one, else its kind's. */
export function sourceTint(source: Pick<ConnectedSource, "kind" | "colour">) {
  return source.colour ? `var(--hue-${source.colour})` : SOURCE_TINT[source.kind];
}

export function useConnectedSources() {
  return useQuery(api.connections.list, {});
}

export function ConnectedSection({
  activeKey,
  onOpen,
  bare = false,
}: {
  activeKey: string | null;
  onOpen: (source: ConnectedSource) => void;
  /** Inside a section that already has its own title (the overview's side). */
  bare?: boolean;
}) {
  const connected = useConnectedSources();
  const sources = (connected?.sources ?? []) as ConnectedSource[];
  return (
    <section aria-label="Connected" className={bare ? undefined : "mt-4"} data-spectra-section="connected">
      <div className={cn("flex items-center justify-between px-2 pb-1", bare && "hidden")}>
        <span className="text-caption font-medium text-[var(--text-tertiary)]">Connected</span>
        <Tooltip label="Connect something">
          <Link
            href={CONNECT_HREF}
            aria-label="Connect something"
            className="grid size-6 place-items-center rounded-chip text-[var(--text-tertiary)] transition-[transform,color,background-color] duration-[var(--motion-fast)] ease-standard hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:scale-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring-color)]"
          >
            <Icon name="add" size={14} />
          </Link>
        </Tooltip>
      </div>
      {connected === undefined ? (
        <div data-life-ghost className="flex flex-col gap-1 py-1" aria-hidden>
          <div data-life-ghost-bar className="h-6 w-[70%] animate-pulse rounded-chip bg-[var(--bg-tertiary)]" />
        </div>
      ) : sources.length === 0 ? (
        <Link
          href={CONNECT_HREF}
          className="group flex h-9 items-center gap-2.5 rounded-chip px-2 text-body text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <span className="connected-tile connected-tile--empty" aria-hidden>
            <Icon name="computer" size={13} />
          </span>
          <span className="min-w-0 truncate">Your computer, Drive or Notion</span>
        </Link>
      ) : (
        <ul className="flex flex-col">
          {sources.map((source) => {
            const active = activeKey === source.key;
            return (
              <li key={source.key}>
                <button
                  type="button"
                  onClick={() => onOpen(source)}
                  aria-current={active ? "page" : undefined}
                  data-sync-state={source.state}
                  className={cn(
                    "group flex h-9 w-full items-center gap-2.5 rounded-chip px-2 text-left text-body transition-colors",
                    active
                      ? "bg-[var(--bg-hover)] font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
                  )}
                >
                  <LifeKey id={source.key} />
                  <span
                    aria-hidden
                    className="connected-tile"
                    data-working={source.state === "syncing" ? "true" : undefined}
                    style={{ "--tile-tint": sourceTint(source) } as React.CSSProperties}
                  >
                    <Icon name={source.glyph} size={13} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{source.name}</span>
                  <SyncStateMark cue={{ state: source.state, why: source.why }} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
