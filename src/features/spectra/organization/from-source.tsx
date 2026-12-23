"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { ChevronDown } from "@/components/icons/glyph-icons";
import { connectionHref } from "../connections/model";
import { sourceTint, type ConnectedSource } from "./connected-section";
import { controlActiveClass, controlClass } from "./surface-chrome";
import type { TreeNode } from "./tree-client";

/*
 * Where a Library item comes from (Library, "From"). A synced folder or file
 * is an ordinary Library item that carries its source; the list shows it in a
 * column and can be narrowed to one source, instead of each source being a
 * page of its own.
 */

/** "anywhere", "spectra" (made or uploaded here), or a connection key. */
export type FromFilter = string;
export const FROM_ANYWHERE: FromFilter = "anywhere";
export const FROM_SPECTRA: FromFilter = "spectra";

export function matchesFrom(node: TreeNode, filter: FromFilter) {
  if (filter === FROM_ANYWHERE) return true;
  const from = node.from;
  if (filter === FROM_SPECTRA) return !from;
  return from === filter;
}

/** What the From column says for a row with no connection. */
function ownOrigin(node: TreeNode) {
  if (node.kind === "work") return node.source?.nativeFormat ? "Uploaded" : "Made in Spectra";
  if (node.kind === "thread") return "Chat";
  return null;
}

/** The From cell: the source's glyph and name, or where Spectra's own things came from. */
export function FromCell({ node, sources }: { node: TreeNode; sources: ReadonlyMap<string, ConnectedSource> }) {
  const source = node.from ? sources.get(node.from) : undefined;
  if (source) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-caption text-[var(--text-secondary)]">
        <span aria-hidden className="connected-tile connected-tile--small" style={{ "--tile-tint": sourceTint(source) } as React.CSSProperties}>
          <Icon name={source.glyph} size={11} />
        </span>
        <span className="truncate">{source.name}</span>
      </span>
    );
  }
  const own = node.from ? "Disconnected" : ownOrigin(node);
  return <span className="block truncate text-caption text-[var(--text-tertiary)]">{own}</span>;
}

type FromChoice = { value: FromFilter; onChange: (next: FromFilter) => void; sources: readonly ConnectedSource[] };

/** The From chip in the bar, there while the Library is narrowed to one source. */
export function SurfaceFromFilter({ value, onChange, sources }: FromChoice) {
  const picked = sources.find((source) => source.key === value);
  const label = value === FROM_SPECTRA ? "Spectra" : picked?.name ?? "anywhere";
  const narrowed = value !== FROM_ANYWHERE;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`From: ${label}`} className={cn(controlClass, "gap-1.5", narrowed && controlActiveClass)}>
          {picked ? (
            <span aria-hidden className="connected-tile connected-tile--small" style={{ "--tile-tint": sourceTint(picked) } as React.CSSProperties}>
              <Icon name={picked.glyph} size={11} />
            </span>
          ) : null}
          <span className="surface-bar-label">
            <span className="text-[var(--text-tertiary)]">From:</span> {label}
          </span>
          <ChevronDown aria-hidden className="!size-3.5 text-[var(--text-tertiary)]" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <FromChoices value={value} onChange={onChange} sources={sources} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Anywhere, Spectra itself, or one connection: the choices of the From chip and of View options. */
export function FromChoices({ value, onChange, sources }: FromChoice) {
  return (
    <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
      <DropdownMenuRadioItem value={FROM_ANYWHERE}>Anywhere</DropdownMenuRadioItem>
      <DropdownMenuRadioItem value={FROM_SPECTRA}>Made or uploaded in Spectra</DropdownMenuRadioItem>
      {sources.length ? <DropdownMenuSeparator /> : null}
      {sources.map((source) => (
        <DropdownMenuRadioItem key={source.key} value={source.key}>
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden className="connected-tile connected-tile--small" style={{ "--tile-tint": sourceTint(source) } as React.CSSProperties}>
              <Icon name={source.glyph} size={11} />
            </span>
            <span className="truncate">{source.name}</span>
          </span>
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/**
 * A synced folder whose account is gone: it stays, with Spectra's last copy,
 * and says what can be done about it. Shown at the top of that folder.
 */
export function DisconnectedFolderBanner({
  nodeId,
  name,
  source,
  onRemove,
}: {
  nodeId: string;
  name: string;
  source: ConnectedSource;
  onRemove: () => void;
}) {
  const keep = useMutation(api.sourceMounts.keepInSpectra);
  const [busy, setBusy] = useState(false);
  const cloud = source.key.startsWith("cloud:");
  return (
    <div role="status" className="library-disconnected-banner">
      <span aria-hidden className="connected-tile connected-tile--small" style={{ "--tile-tint": sourceTint(source) } as React.CSSProperties}>
        <Icon name={source.glyph} size={11} />
      </span>
      <p className="min-w-0 flex-1">
        {source.name} is disconnected. {name} is kept in Spectra with its last copy. Anything you made inside it stays either way.
      </p>
      <span className="flex shrink-0 items-center gap-1.5">
        <Button asChild size="sm" variant="secondary">
          <Link href={connectionHref(source.key)}>Reconnect</Link>
        </Button>
        {cloud ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              keep({ nodeId: nodeId as Id<"orgNodes"> })
                .then(() => toast.success(`${name} is now a Spectra folder.`))
                .catch(() => toast.error(`${name} still follows ${source.name}. Try again.`))
                .finally(() => setBusy(false));
            }}
          >
            Keep as a Spectra folder
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={onRemove}>
          Remove
        </Button>
      </span>
    </div>
  );
}
