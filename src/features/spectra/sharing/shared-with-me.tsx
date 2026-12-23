"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { Users } from "@/components/icons/glyph-icons";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { api } from "../../../../convex/_generated/api";
import { useQuery } from "../data/use-kept-query";
import { useAuthedArgs } from "../data/use-authed-args";
import { workTypeMeta } from "../artifacts/presentation";
import { fromLine, initials, personHue } from "./sharing-words";
import type { FunctionReturnType } from "convex/server";

/*
 * Shared with me (11-sharing.md), at the top of the Library's Shared view:
 * copies people sent and artifacts edited together with them, newest first,
 * each a slip with who it is from. A copy not opened yet carries a dot; a
 * newer version says so. Nothing here is filed into the person's folders.
 */

export type SharedItem = FunctionReturnType<typeof api.sentCopies.sharedWithMe>[number];
type Filter = "all" | "new";

export const sentCopyHref = (sentCopyId: string) => `/shared/${sentCopyId}`;

/** The artifacts others shared with the person, by id. */
export function useSharedWithMeWork(on: boolean): ReadonlySet<string> {
  const args = useAuthedArgs({});
  const items = useQuery(api.sentCopies.sharedWithMe, on ? args : "skip");
  return useMemo(() => new Set(on ? (items ?? []).flatMap((item) => [item.artifactId, item.keptArtifactId].filter((id) => id !== undefined && id !== null).map(String)) : []), [items, on]);
}

export function SharedWithMe({ onOpenWork }: { onOpenWork: (artifactId: string) => void }) {
  const items = useQuery(api.sentCopies.sharedWithMe, useAuthedArgs({}));
  const [filter, setFilter] = useState<Filter>("all");
  const router = useRouter();
  if (!items?.length) return null;
  const fresh = items.filter((item) => !item.opened || item.newer).length;
  // Once the last new one is opened (here or in another tab), the list is all of them again.
  const showing = fresh ? filter : "all";
  const shown = showing === "new" ? items.filter((item) => !item.opened || item.newer) : items;
  const open = (item: SharedItem) => {
    // A newer version opens what was sent, which offers your own copy beside it.
    if (item.newer && item.sentCopyId) router.push(sentCopyHref(item.sentCopyId));
    else if (item.keptArtifactId) onOpenWork(item.keptArtifactId);
    else if (item.kind === "together" && item.artifactId) onOpenWork(item.artifactId);
    else if (item.sentCopyId) router.push(sentCopyHref(item.sentCopyId));
  };
  return (
    <section className="shared-band" aria-labelledby="shared-band-title">
      <header className="shared-band-head">
        <h2 id="shared-band-title">Shared with me</h2>
        {fresh ? (
          <div className="shared-band-filter" role="group" aria-label="Show">
            <button type="button" aria-pressed={showing === "all"} onClick={() => setFilter("all")}>
              All
            </button>
            <button type="button" aria-pressed={showing === "new"} onClick={() => setFilter("new")}>
              Not opened yet <span className="shared-band-count">{fresh}</span>
            </button>
          </div>
        ) : null}
      </header>
      <ul className="shared-slips">
        {shown.map((item, index) => (
          <li key={item.key} style={{ "--slip-index": index } as CSSProperties}>
            <SharedSlip item={item} onOpen={() => open(item)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One thing shared with the person: its kind, its title, and who it is from. */
export function SharedSlip({ item, onOpen }: { item: SharedItem; onOpen: () => void }) {
  const meta = workTypeMeta[item.blueprintKey as keyof typeof workTypeMeta];
  const fresh = !item.opened;
  return (
    <button
      type="button"
      className="shared-slip"
      data-fresh={fresh || undefined}
      data-newer={item.newer || undefined}
      data-together={item.kind === "together" || undefined}
      onClick={onOpen}
      style={{ "--face-hue": personHue(item.from.accountId), "--kind-ink": meta?.color } as CSSProperties}
    >
      <span className="shared-slip-kind" aria-hidden>
        <Icon name={meta?.glyph ?? "document"} size={18} accent={meta?.color} />
      </span>
      <span className="shared-slip-title">{item.title}</span>
      <span className="shared-slip-from">
        <span className="shared-slip-face" aria-hidden>
          {initials(item.from.name)}
        </span>
        <span className="min-w-0 truncate">{fromLine(item)}</span>
      </span>
      <span className="shared-slip-mark">
        {item.keptArtifactId && item.newer ? (
          "Newer version"
        ) : item.keptArtifactId ? (
          "In your Library"
        ) : item.kind === "together" ? (
          <>
            <Users className="size-3" aria-hidden /> {item.level === "modify" ? "Editing together" : "View only"}
          </>
        ) : item.newer ? (
          "Newer version"
        ) : fresh ? (
          <span className="sr-only">Not opened yet</span>
        ) : null}
      </span>
    </button>
  );
}
