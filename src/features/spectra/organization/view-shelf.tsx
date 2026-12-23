"use client";

import type { ReactNode } from "react";
import { useClassBook } from "../school/use-class-book";
import { FolderCards } from "./folder-cards";
import type { WorkPicking } from "./library-note";
import { useShelfGather } from "./shelf-gather";
import { groupByWhen } from "./shelf-model";
import { ShelfSection } from "./shelf-fold";
import { ShelfNotes } from "./shelf-notes";
import { WorkspaceTiles } from "./library-shelf";
import { isPlaceNode, type TreeNode } from "./tree-client";
import { useLoadOnApproach } from "./use-load-on-approach";

/** Recent, Favorites and Shared as cards: places first, then artifacts, Recent under when each was touched. */
export function ViewShelf({ nodes, dated, status, loadMore, now, onOpen, onMenu, picking, empty, label = "Artifacts" }: {
  nodes: readonly TreeNode[];
  dated: boolean;
  status: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
  loadMore: (count: number) => void;
  now: number;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  picking?: WorkPicking;
  empty: ReactNode;
  /** What the artifacts stand under when they aren't dated. */
  label?: string;
}) {
  const book = useClassBook();
  const gather = useShelfGather();
  const mark = useLoadOnApproach(status, loadMore);
  const workspaces = nodes.filter((node) => node.kind === "workspace" && node.workspace?.status !== "archived");
  const folders = nodes.filter((node) => node.kind !== "workspace" && isPlaceNode(node));
  const work = nodes.filter((node) => !isPlaceNode(node));
  const groups = dated ? groupByWhen(work, (node) => node.activityAt, now) : work.length ? [{ key: "all", label, items: work }] : [];
  return (
    <div className="library-shelf">
      <div className="library-shelf-wide">
        {workspaces.length ? (
          <ShelfSection foldKey="library:workspaces" id="shelf-workspaces" title="Workspaces" count={workspaces.length}>
            <WorkspaceTiles nodes={workspaces} now={now} onOpen={onOpen} onMenu={onMenu} />
          </ShelfSection>
        ) : null}
        {folders.length ? (
          <ShelfSection foldKey="folder:folders" id="shelf-folders" title="Folders" count={folders.length}>
            <FolderCards folders={folders} now={now} onOpen={onOpen} onMenu={onMenu} picking={picking} onGather={gather} />
          </ShelfSection>
        ) : null}
        {groups.map((group) => (
          <ShelfSection key={group.key} foldKey={`when:${group.key}`} label={group.label} title={group.label}>
            <ShelfNotes
              nodes={group.items}
              now={now}
              placeOf={(node) => (node.parentPath?.[0] ? book.named(node.parentPath[0]) : null)}
              whereOf={(node) => node.parentPath?.at(-1)}
              onOpen={onOpen}
              onMenu={onMenu}
              picking={picking}
              onGather={gather}
            />
          </ShelfSection>
        ))}
        {nodes.length || status !== "Exhausted" ? null : empty}
        <div ref={mark} aria-hidden />
      </div>
    </div>
  );
}
