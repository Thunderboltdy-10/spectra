"use client";

import { PlaceProposals } from "../proposals/proposal-list";
import { PlaceWorks } from "../work-units/works-sections";
import { ShelfSection } from "./shelf-fold";
import type { WorkPicking } from "./library-note";
import { FolderCards } from "./folder-cards";
import { LibraryShelfSkeleton } from "./library-shelf-skeleton";
import { groupByWhen } from "./shelf-model";
import { useMovingFilesHere } from "./moving-files";
import { ShelfNotes } from "./shelf-notes";
import { useShelfGather } from "./shelf-gather";
import { SharedWorkGroups, useSharedWorks } from "./shared-works";
import { PlaceSharing } from "../sharing/place-sharing";
import { isPlaceNode, useShelfFolders, useTreeChildren, type TreeNode } from "./tree-client";
import { useLoadOnApproach } from "./use-load-on-approach";

/*
 * A folder, or a workspace that is not a class, as a shelf (LIBRARY.md, "The
 * shelf"): the folders inside it first, in its own order, as folders a press
 * goes into, then its work as cards, newest first, by when it was touched. The shelf keeps going as the reader
 * scrolls; nothing is folded behind a "show all".
 */
export function FolderShelf({
  folderId,
  workspaceId,
  name,
  now,
  onOpen,
  onMenu,
  onCreate,
  picking,
}: {
  folderId: string;
  /** When the place is a workspace: works others shared in it, or in workspaces linked into it, show too. */
  workspaceId?: string;
  name: string;
  now: number;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  onCreate?: () => void;
  picking?: WorkPicking;
}) {
  // Folders in the folder's own order, apart from the work, so a sync adding folders moves nothing already here.
  const folders = useShelfFolders(folderId);
  const children = useTreeChildren(folderId, { sortKey: "updated", direction: "desc", pageSize: 24, withoutThreads: true, withoutType: "folder" });
  const mark = useLoadOnApproach(children.status, children.loadMore);
  const shared = useSharedWorks(workspaceId);
  const gather = useShelfGather();
  const arriving = useMovingFilesHere(folderId).length;
  const sharedCount = shared.reduce((sum, group) => sum + group.works.length, 0);
  const places = [...folders.nodes, ...children.nodes.filter(isPlaceNode)];
  const work = children.nodes.filter((node) => !isPlaceNode(node));
  if (children.isLoading || folders.isLoading) return <LibraryShelfSkeleton />;
  const groups = groupByWhen(work, (node) => node.activityAt, now);

  return (
    <div className="library-shelf">
      <PlaceProposals nodeId={folderId} />
      {workspaceId ? <PlaceWorks artifactIds={new Set([...work.flatMap((node) => node.sourceId ?? []), ...shared.flatMap((group) => group.works.flatMap((node) => node.sourceId ?? []))])} /> : null}
      <div className="min-w-0">
        <PlaceSharing workspaceId={workspaceId} level={2} />
        {places.length ? (
          <ShelfSection foldKey="folder:folders" id="shelf-folders" title="Folders" count={places.length}>
            <FolderCards folders={places} now={now} onOpen={onOpen} onMenu={onMenu} picking={picking} onGather={gather} />
          </ShelfSection>
        ) : null}
        {groups.map((group) => (
          <ShelfSection key={group.key} foldKey={`when:${group.key}`} label={group.label} title={group.label}>
            <ShelfNotes nodes={group.items} now={now} onOpen={onOpen} onMenu={onMenu} picking={picking} whereOf={sharedMark} onGather={gather} />
          </ShelfSection>
        ))}
        <SharedWorkGroups groups={shared} place={name} workspaceId={workspaceId} now={now} onOpen={onOpen} picking={picking} />
        {work.length === 0 && children.status === "Exhausted" && !sharedCount && !arriving ? (
          <div className="class-shelf-empty">
            <p>{places.length ? `No artifacts in ${name} itself yet; it is in the folders above.` : `Nothing in ${name} yet.`}</p>
            {onCreate ? (
              <button type="button" data-life-launch className="library-shelf-new" onClick={onCreate}>
                Start a document
              </button>
            ) : null}
          </div>
        ) : null}
        <div ref={mark} aria-hidden />
      </div>
    </div>
  );
}

/** Your own work its workspace's people can see says so; private work, the default, says nothing. */
const sharedMark = (node: TreeNode) => (node.sharedWithWorkspace ? "Shared" : undefined);
