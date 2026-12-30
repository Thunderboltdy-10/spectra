"use client";

import { useSuggestionsAt } from "../proposals/suggestions";
import { PlaceWorks } from "../work-units/works-sections";
import { ShelfSection } from "./shelf-fold";
import type { WorkPicking } from "./library-note";
import { FolderCards } from "./folder-cards";
import { LibraryShelfSkeleton } from "./library-shelf-skeleton";
import { byDate, groupByWhen, placesInOrder, shelfSort, type ShelfOrder } from "./shelf-model";
import { useMovingFilesHere } from "./moving-files";
import { ShelfNotes } from "./shelf-notes";
import { useSayShelfCount } from "./shelf-count";
import { useShelfGather } from "./shelf-gather";
import { SharedWorkGroups, useSharedWorks } from "./shared-works";
import { PlaceSharing } from "../sharing/place-sharing";
import { KeptForNow } from "../places/bring-online";
import { PlaceHere } from "../places/place-here";
import { OwnSharedFolder, PutByOthers } from "../places/shared-folder";
import { useSharedFolder } from "../places/use-places";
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
  order,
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
  order: ShelfOrder;
  now: number;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  onCreate?: () => void;
  picking?: WorkPicking;
}) {
  // Folders in the folder's own order, apart from the work, so a sync adding folders moves nothing already here.
  const folders = useShelfFolders(folderId);
  const children = useTreeChildren(folderId, { ...shelfSort(order), pageSize: 24, withoutThreads: true, withoutType: "folder" });
  const mark = useLoadOnApproach(children.status, children.loadMore);
  const shared = useSharedWorks(workspaceId);
  // Theirs and shared with people: who is in it, and what the others put here.
  const withPeople = useSharedFolder(workspaceId ? null : folderId);
  const gather = useShelfGather();
  const suggested = useSuggestionsAt(folderId, "folder", "tidy");
  const arriving = useMovingFilesHere(folderId).length;
  const sharedCount = shared.reduce((sum, group) => sum + group.works.length, 0);
  const places = placesInOrder([...folders.nodes, ...children.nodes.filter(isPlaceNode)], order);
  const work = children.nodes.filter((node) => !isPlaceNode(node));
  useSayShelfCount(folderId, children.isLoading || folders.isLoading ? undefined : places.length + work.length + sharedCount, children.status !== "Exhausted");
  if (children.isLoading || folders.isLoading) return <LibraryShelfSkeleton />;
  const groups = byDate(order) ? groupByWhen(work, (node) => node.activityAt, now) : work.length ? [{ key: "all", label: "Artifacts", items: work }] : [];

  return (
    <div className="library-shelf">
      {workspaceId ? <PlaceWorks artifactIds={new Set([...work.flatMap((node) => node.sourceId ?? []), ...shared.flatMap((group) => group.works.flatMap((node) => node.sourceId ?? []))])} /> : null}
      <div className="min-w-0">
        {workspaceId ? (
          <div className="place-head">
            <PlaceHere type="space" id={workspaceId} />
            <KeptForNow type="space" id={workspaceId} />
          </div>
        ) : null}
        <PlaceSharing workspaceId={workspaceId} level={2} />
        <OwnSharedFolder folder={withPeople} />
        {places.length || suggested.length ? (
          <ShelfSection foldKey="folder:folders" id="shelf-folders" title="Folders" count={places.length}>
            <FolderCards folders={places} suggested={suggested} now={now} onOpen={onOpen} onMenu={onMenu} picking={picking} onGather={gather} />
          </ShelfSection>
        ) : null}
        {groups.map((group) => (
          <ShelfSection key={group.key} foldKey={`when:${group.key}`} label={group.label} title={group.label}>
            <ShelfNotes nodes={group.items} now={now} onOpen={onOpen} onMenu={onMenu} picking={picking} whereOf={withPeople ? privateMark : sharedMark} onGather={gather} />
          </ShelfSection>
        ))}
        <PutByOthers folder={withPeople} now={now} onOpen={onOpen} picking={picking} />
        <SharedWorkGroups groups={shared} place={name} workspaceId={workspaceId} now={now} onOpen={onOpen} picking={picking} />
        {work.length === 0 && children.status === "Exhausted" && !sharedCount && !withPeople?.works.length && !arriving ? (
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
/** In a folder shared with people it is the other way round: only what they keep to themselves says so. */
const privateMark = (node: TreeNode) => (node.keptPrivate ? "Only you" : undefined);
