"use client";

import { useMemo } from "react";
import { useConvex, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon, type IconName } from "@/components/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { useAuthedArgs } from "../data/use-authed-args";
import { openShare } from "../components/share/share-anywhere";
import type { SpectraArtifact } from "../data/api";
import { useTreeActions } from "../organization/tree-client";

/*
 * Home's "Pick up where you left off": what a right-click on a card offers,
 * and which cards have left the Library since the list was read.
 */

export type WorkDeskMenuAt = { work: SpectraArtifact; x: number; y: number };

/**
 * The works among these that are no longer in the Library (sent to the Trash
 * here or anywhere else). Shared works have no place of the viewer's own, so
 * they are never counted as gone. Live: a delete elsewhere takes the card off.
 */
export function useGoneWorks(works: readonly SpectraArtifact[] | null) {
  const sources = useMemo(
    () =>
      (works ?? [])
        .filter((work) => work.placementStatus !== "shared")
        .slice(0, 64)
        .map((work) => ({ kind: "work" as const, sourceId: work._id })),
    [works],
  );
  const result = useQuery(api.orgTree.liveIdentities, useAuthedArgs(sources.length ? { sources } : "skip"));
  return useMemo(() => {
    if (!result) return new Set<string>();
    const live = new Set(result.identities.map((identity) => identity.sourceId));
    return new Set(sources.filter((source) => !live.has(source.sourceId)).map((source) => source.sourceId));
  }, [result, sources]);
}

export function WorkDeskMenu({
  menu,
  onClose,
  onOpenBeside,
  onOpenPage,
  onTrashed,
}: {
  menu: WorkDeskMenuAt | null;
  onClose: () => void;
  onOpenBeside: (work: SpectraArtifact) => void;
  onOpenPage: (work: SpectraArtifact) => void;
  /** The card leaves at once; undo brings it back. */
  onTrashed: (workId: string, restored: boolean) => void;
}) {
  const convex = useConvex();
  const tree = useTreeActions();
  const shared = menu?.work.placementStatus === "shared";

  const trash = async (work: SpectraArtifact) => {
    const placement = await convex.query(api.orgTree.placementForSource, { kind: "work", sourceId: work._id }).catch(() => null);
    const nodeId = placement?.node.nodeId;
    if (!nodeId) {
      toast.error("This one can't be deleted from here. Open it in the Library.");
      return;
    }
    onTrashed(work._id, false);
    await tree.trash([nodeId]).then(
      () =>
        toast.success(`${work.title} moved to Trash.`, {
          action: { label: "Undo", onClick: () => void tree.restore([nodeId]).then(() => onTrashed(work._id, true)) },
        }),
      () => {
        onTrashed(work._id, true);
        toast.error(`${work.title} couldn't be deleted. Try again.`);
      },
    );
  };

  return (
    <DropdownMenu open={Boolean(menu)} onOpenChange={(open) => !open && onClose()} modal={false}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-px" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
      </DropdownMenuTrigger>
      {menu ? (
        <DropdownMenuContent align="start" className="min-w-[13rem]">
          <DropdownMenuItem onSelect={() => onOpenBeside(menu.work)}>
            <Glyph name="openSide" />
            Open beside
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onOpenPage(menu.work)}>
            <Glyph name="openFull" />
            Open as page
          </DropdownMenuItem>
          {shared ? null : (
            <>
              <DropdownMenuItem onSelect={() => openShare({ resourceType: menu.work.blueprintKey === "agent" ? "agent" : "artifact", resourceId: menu.work._id, title: menu.work.title, storageHome: menu.work.storageHome })}>
                <Glyph name="share" />
                Share…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-[var(--danger)]" onSelect={() => void trash(menu.work)}>
                <span className="grid size-4 shrink-0 place-items-center">
                  <Icon name="trash" size={16} />
                </span>
                Move to Trash
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      ) : null}
    </DropdownMenu>
  );
}

function Glyph({ name }: { name: IconName }) {
  return (
    <span className="grid size-4 shrink-0 place-items-center text-[var(--text-secondary)]">
      <Icon name={name} size={16} />
    </span>
  );
}
