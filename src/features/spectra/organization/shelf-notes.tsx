"use client";

import type { ClassIdentity } from "../../../../shared/class-identity";
import { LibraryNote, pickable, type WorkPicking } from "./library-note";
import type { ShelfGather } from "./shelf-gather";
import type { TreeNode } from "./tree-client";

/** A shelf's cards. One dropped on another makes a folder of both; dropped on a place, it moves there. */
export function ShelfNotes({
  nodes,
  now,
  placeOf = () => null,
  whereOf = () => undefined,
  onOpen,
  onMenu,
  picking,
  onGather,
}: {
  nodes: readonly TreeNode[];
  now: number;
  /** The place whose colour a card wears; null keeps its kind's. */
  placeOf?: (node: TreeNode) => ClassIdentity | null;
  /** The place named at a card's foot. */
  whereOf?: (node: TreeNode) => string | undefined;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  picking?: WorkPicking;
  onGather: ShelfGather;
}) {
  return (
    <ul className="library-notes">
      {nodes.map((node) => (
        <li key={node.nodeId} data-shelf-item={node.nodeId} onPointerDown={(event) => onGather(event, node.nodeId)}>
          <LibraryNote
            node={node}
            place={placeOf(node)}
            where={whereOf(node)}
            now={now}
            onOpen={(opened) => (picking && pickable(opened) ? picking.toggle(opened) : onOpen(opened))}
            onMenu={onMenu}
            picked={picking && pickable(node) ? picking.has(node) : undefined}
          />
        </li>
      ))}
    </ul>
  );
}
