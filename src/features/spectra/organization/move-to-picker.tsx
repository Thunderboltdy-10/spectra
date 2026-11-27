"use client";

import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { ContainerRows } from "../devices/place-in-menu";
import type { TreeNode } from "./tree-client";

/**
 * Where to move folders and works: every workspace, General and the folders
 * inside them, opened a level at a time. The things being moved, and the
 * folders inside them, cannot be chosen; where they are now shows as Here.
 */
export function MoveToPicker({
  at,
  nodes,
  onClose,
  onPick,
}: {
  at: { x: number; y: number };
  nodes: TreeNode[];
  onClose: () => void;
  onPick: (to: { nodeId: string | null; name: string; workspaceId?: string }) => void;
}) {
  const moving = new Set(nodes.map((node) => node.nodeId));
  const here = new Set(nodes.map((node) => node.parentId).filter((id): id is string => Boolean(id)));
  const onlyFolders = nodes.every((node) => node.kind === "folder");
  const atTop = nodes.every((node) => node.parentId === null);
  return (
    <Popover open onOpenChange={(open) => (open ? undefined : onClose())}>
      <PopoverAnchor asChild>
        <span aria-hidden style={{ position: "fixed", left: at.x, top: at.y, width: 0, height: 0 }} />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={2}
        className="place-in-menu"
        // Opened from a menu that hands focus back as it closes: that is not leaving.
        onFocusOutside={(event) => event.preventDefault()}
        aria-label={nodes.length === 1 ? `Move ${nodes[0]?.name} to` : `Move ${nodes.length} items to`}
      >
        <p className="px-2 pb-1 pt-1.5 text-micro text-[var(--text-tertiary)]">
          {nodes.length === 1 ? `Move ${nodes[0]?.name} to` : `Move ${nodes.length} items to`}
        </p>
        {/* A folder can stand on its own at the top, beside the workspaces;
            works and threads with no folder live in General. */}
        {onlyFolders ? (
          <div className="place-in-row">
            <button type="button" className="place-in-choice" disabled={atTop} onClick={() => onPick({ nodeId: null, name: "the top of the Library" })}>
              <span className="min-w-0 truncate">Top of the Library</span>
              {atTop ? <span className="ml-auto shrink-0 text-micro text-[var(--text-tertiary)]">Here</span> : null}
            </button>
          </div>
        ) : null}
        <ContainerRows
          parentId={null}
          depth={0}
          skip={moving}
          here={here}
          onChoose={(node) => onPick({ nodeId: node.nodeId, name: node.name, workspaceId: node.workspace?.workspaceId ?? node.workspaceContextId })}
        />
      </PopoverContent>
    </Popover>
  );
}
