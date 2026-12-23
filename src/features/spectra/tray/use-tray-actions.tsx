"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useMutation } from "convex/react";
import type { IconName } from "@/components/icons";
import { toast } from "@/components/ui/toast";
import { showRetryToast } from "@/components/ui/retry-toast";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ShareDialog } from "../components/share-dialog-part";
import { ShareSeveralDialog } from "../components/share/share-several";
import { spectraBus } from "../events";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { ExportDialog } from "../organization/export-dialog";
import { MoveToPicker } from "../organization/move-to-picker";
import { copyWorkHere } from "../organization/shared-works";
import { treeFailureMessage, useTreeActions, type TreeNode } from "../organization/tree-client";
import { useWorkspaceTransfer } from "../organization/workspace-transfer";
import { askForTiles, type SetWork } from "../panes/library-sets";
import { useLayoutProfile } from "../shell/layout-profile";
import { cannotWords, stayedWords, trayTakes, type TrayActionId, type TrayRow } from "./tray-model";
import { addToTray, removeFromTray } from "./tray-store";
import { useWorkUnitActions } from "../work-units/use-work-units";

type At = { x: number; y: number };
type Placing = { id: "move" | "show-in" | "duplicate"; at: At; nodes: TreeNode[] };

export type TrayAction = { id: TrayActionId; label: string; icon: IconName; danger?: boolean; /** Why nothing in the tray can take it; absent when something can. */ cannot?: string; run: (at: At) => void };

const nodesOf = (rows: readonly TrayRow[]) => rows.flatMap((row) => (row.node ? [row.node] : []));
export const artifactOf = ({ item }: TrayRow): SetWork => ({ id: item.id, title: item.title, ...(item.type ? { type: item.type } : {}) });

/** Everything that can be done with what is in the tray, and the dialogs those things ask with. */
export function useTrayActions(rows: readonly TrayRow[], beside: SetWork | null): { actions: Record<TrayActionId, TrayAction | null>; dialogs: ReactNode } {
  const { island } = useLayoutProfile();
  const router = useSpectraRouter();
  const pathname = usePathname();
  const tree = useTreeActions();
  const transfer = useWorkspaceTransfer();
  const setWorksShared = useMutation(api.workspaceSharing.setWorksShared);
  const works = useWorkUnitActions();
  const [placing, setPlacing] = useState<Placing | null>(null);
  const [sharing, setSharing] = useState<TrayRow[] | null>(null);
  const [exporting, setExporting] = useState<TrayRow[] | null>(null);

  const attempt = async (failed: string, work: () => Promise<unknown>, retried?: string | number): Promise<void> => {
    try {
      await work();
      if (retried !== undefined) toast.dismiss(retried);
    } catch (error) {
      showRetryToast(treeFailureMessage(error, failed), (id) => attempt(failed, work, id), { id: retried });
    }
  };

  /** Side by side in a tab of their own, joining what is in front when an artifact is. */
  const tile = (taken: TrayRow[]) => {
    const works = taken.map(artifactOf).filter((work) => work.id !== beside?.id);
    if (beside && works.length) {
      spectraBus.emit("work.tileBeside", { besideId: beside.id, side: "right", works });
      return;
    }
    if (works.length === 1) {
      router.push(`/library/${works[0]!.id}`);
      return;
    }
    askForTiles(works);
    if (!/^\/(library|workspace)(\/|$)/.test(pathname)) router.push("/library");
  };

  const trash = (taken: TrayRow[]) => {
    const ids = nodesOf(taken).map((node) => node.nodeId);
    void attempt("Those items stayed where they were.", async () => {
      await tree.trash(ids);
      removeFromTray(taken.map((row) => row.item.key));
      toast.success(ids.length === 1 ? "Moved to Trash." : `Moved ${ids.length} items to Trash.`, {
        action: {
          label: "Undo",
          onClick: () =>
            void attempt("Those items are still in the Trash.", async () => {
              await tree.restore(ids);
              addToTray(taken.map((row) => row.item));
            }),
        },
      });
    });
  };

  const favorite = (taken: TrayRow[], pinned: boolean) =>
    void attempt("Your favorites did not change.", async () => {
      for (const node of nodesOf(taken)) await tree.setPinned(node.nodeId, pinned);
      toast.success(pinned ? "Added to Favorites." : "Removed from Favorites.");
    });

  const placeShare = (taken: TrayRow[], shared: boolean) =>
    void attempt(shared ? "Those artifacts stayed private." : "Those artifacts stayed shared.", async () => {
      const result = await setWorksShared({ nodeIds: nodesOf(taken).map((node) => node.nodeId as Id<"orgNodes">), shared });
      const done = result.changed === 1 ? "1 artifact" : `${result.changed} artifacts`;
      if (result.changed) toast.success(shared ? `Shared ${done} with their workspace.` : `Made ${done} private.`);
      if (result.skipped) toast.error(`${result.skipped} could not change.`);
    });

  const define = (id: TrayActionId, look: { label: string; icon: IconName; danger?: boolean }, act: (taken: TrayRow[], at: At) => void): TrayAction => {
    const { taken, over, stayed } = trayTakes(id, rows);
    return {
      id,
      ...look,
      ...(taken.length ? {} : { cannot: cannotWords(id) }),
      run: (at) => {
        if (!taken.length) {
          toast.message(cannotWords(id));
          return;
        }
        act(taken, at);
        const left = stayedWords(id, { over, stayed });
        if (left) toast.message(left);
      },
    };
  };

  const pinned = nodesOf(rows).length > 0 && nodesOf(rows).every((node) => node.pinned);
  const placeable = trayTakes("place-share", rows).taken;
  const allShown = placeable.length > 0 && placeable.every((row) => row.node?.sharedWithWorkspace);
  const tiles = trayTakes("tile", rows).taken.length;
  const actions: Record<TrayActionId, TrayAction | null> = {
    tile: define("tile", { label: beside ? "Open beside this" : tiles === 1 ? "Open" : "Open side by side", icon: "board" }, tile),
    work: define("work", { label: "Make a work", icon: "layers" }, (taken) => void works.startFrom(taken.map(artifactOf))),
    move: define("move", { label: "Move", icon: "arrowRight" }, (taken, at) => setPlacing({ id: "move", at, nodes: nodesOf(taken) })),
    share: define("share", { label: "Share", icon: "share" }, setSharing),
    ask: island
      ? define("ask", { label: "Ask Spectra about these", icon: "send" }, (taken) =>
          spectraBus.emit("island.compose", { fresh: true, references: taken.map(({ item }) => ({ id: item.id, type: item.type ?? "document", title: item.title })) }),
        )
      : null,
    favorite: define("favorite", { label: pinned ? "Remove from Favorites" : "Add to Favorites", icon: "star" }, (taken) => favorite(taken, !pinned)),
    "show-in": define("show-in", { label: "Also show in…", icon: "link" }, (taken, at) => setPlacing({ id: "show-in", at, nodes: nodesOf(taken) })),
    duplicate: define("duplicate", { label: "Duplicate to…", icon: "copy" }, (taken, at) => setPlacing({ id: "duplicate", at, nodes: nodesOf(taken) })),
    copy: define("copy", { label: "Make copies here", icon: "copy" }, (taken) =>
      void (async () => {
        for (const { item, node } of taken) await copyWorkHere(item.id, { workspaceId: node?.workspaceContextId, parentNodeId: node?.parentId ?? "root" });
      })(),
    ),
    export: define("export", { label: "Export…", icon: "download" }, setExporting),
    "place-share": placeable.length
      ? define("place-share", { label: allShown ? "Make private" : "Share with their workspace", icon: allShown ? "locked" : "people" }, (taken) => placeShare(taken, !allShown))
      : null,
    trash: define("trash", { label: "Move to Trash", icon: "trash", danger: true }, trash),
  };

  const online = sharing?.some((row) => row.node?.source?.storageHome === "device")
    ? async () => {
        const { moveWorkToCloud } = await import("../bridge/device-works");
        try {
          for (const row of sharing) if (row.node?.source?.storageHome === "device") await moveWorkToCloud(row.item.id);
        } catch {
          throw new Error("Open Spectra for desktop on the computer that holds these to share them.");
        }
        spectraBus.emit("workspace.refreshRequested", {});
      }
    : undefined;
  const only = sharing?.length === 1 ? sharing[0]!.item : null;

  const dialogs = (
    <>
      {placing ? (
        <MoveToPicker
          at={placing.at}
          nodes={placing.nodes}
          asks={placing.id === "move" ? undefined : placing.id === "show-in" ? ["Also show", "in"] : ["Duplicate", "to"]}
          onClose={() => setPlacing(null)}
          onPick={(to) => {
            setPlacing(null);
            const { id, nodes } = placing;
            void (id === "move" ? transfer.moveTo(nodes, to) : id === "show-in" ? transfer.showIn(nodes, to) : transfer.duplicateTo(nodes, to));
          }}
        />
      ) : null}
      {only ? (
        <ShareDialog open resourceType={only.type === "agent" ? "agent" : "artifact"} resourceId={only.id} title={only.title} beforeShare={online} onClose={() => setSharing(null)} />
      ) : sharing ? (
        <ShareSeveralDialog artifacts={sharing.map(({ item }) => item)} beforeShare={online} onClose={() => setSharing(null)} />
      ) : null}
      {exporting ? (
        <ExportDialog works={exporting.map(({ item }) => ({ artifactId: item.id, title: item.title, kind: item.type ?? "document" }))} name="Spectra export" onClose={() => setExporting(null)} />
      ) : null}
    </>
  );
  return { actions, dialogs };
}
