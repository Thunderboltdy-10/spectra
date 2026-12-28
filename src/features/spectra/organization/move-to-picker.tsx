"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { SearchField } from "@/components/ui/search-field";
import { ContainerRows } from "../devices/place-in-menu";
import { nodeIdentity } from "./node-identity";
import { useTreeSearch, type TreeNode } from "./tree-client";

export const CONTAINERS: TreeNode["kind"][] = ["workspace", "folder"];

/** Places found by name, each with where it is. */
export function FoundPlaces({ nodes, here, onChoose }: { nodes: readonly TreeNode[]; here?: ReadonlySet<string>; onChoose: (node: TreeNode) => void }) {
  return nodes.map((node) => {
    const identity = nodeIdentity(node);
    const Glyph = identity.icon;
    return (
      <div key={node.nodeId} className="place-in-row">
        <button type="button" role="menuitem" className="place-in-choice" disabled={here?.has(node.nodeId)} onClick={() => onChoose(node)}>
          <Glyph aria-hidden className="size-3.5 shrink-0" style={{ color: identity.color }} strokeWidth={1.9} />
          <span className="min-w-0 flex-1 truncate">
            {node.name}
            {node.parentPath?.length ? <span className="ml-1.5 text-micro text-[var(--text-tertiary)]">{node.parentPath.join(" / ")}</span> : null}
          </span>
          {here?.has(node.nodeId) ? <span className="ml-auto shrink-0 text-micro text-[var(--text-tertiary)]">Here</span> : null}
        </button>
      </div>
    );
  });
}

/** Arrow keys walk the choices, Home and End jump to the ends: the picker reads as a menu. */
export function walkChoices(event: KeyboardEvent<HTMLElement>) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const choices = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[role='menuitem']:not(:disabled)"));
  if (!choices.length) return;
  event.preventDefault();
  const at = choices.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    event.key === "Home" ? 0
      : event.key === "End" ? choices.length - 1
        : event.key === "ArrowDown" ? (at + 1) % choices.length
          : (at <= 0 ? choices.length : at) - 1;
  choices[next]?.focus();
}

/**
 * Where to move folders and works: every place, General and the folders
 * inside them, opened a level at a time, or found by name. The folders beside
 * the things being moved come first: that is where most moves go. The things being
 * moved, and the folders inside them, cannot be chosen; where they are now
 * shows as Here.
 */
export function MoveToPicker({
  at,
  nodes,
  asks = ["Move", "to"],
  onClose,
  onPick,
}: {
  /** What happens there: "Move … to", "Also show … in". */
  asks?: readonly [string, string];
  at: { x: number; y: number };
  nodes: TreeNode[];
  onClose: () => void;
  onPick: (to: { nodeId: string | null; name: string; workspaceId?: string }) => void;
}) {
  const [term, setTerm] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const typing = useRef(false);
  const found = useTreeSearch(term, CONTAINERS);
  const moving = new Set(nodes.map((node) => node.nodeId));
  const here = new Set(nodes.map((node) => node.parentId).filter((id): id is string => Boolean(id)));
  const beside = here.size === 1 && nodes.every((node) => node.parentId) ? [...here][0]! : null;
  const onlyFolders = nodes.every((node) => node.kind === "folder");
  const atTop = nodes.every((node) => node.parentId === null);
  const title = `${asks[0]} ${nodes.length === 1 ? nodes[0]?.name : `${nodes.length} items`} ${asks[1]}`;
  const choose = (node: TreeNode) => onPick({ nodeId: node.nodeId, name: node.name, workspaceId: node.workspace?.workspaceId ?? node.workspaceContextId });
  const matches = (found.results ?? []).filter((node) => !moving.has(node.nodeId) && !(node.parentPath ?? []).some((name) => nodes.some((moved) => moved.name === name && moved.isContainer)));
  return (
    <Popover open onOpenChange={(open) => (open ? undefined : onClose())}>
      {/* On the page itself: inside a pane with a box of its own, "fixed" would count from the pane. */}
      {createPortal(
        <PopoverAnchor asChild>
          <span aria-hidden style={{ position: "fixed", left: at.x, top: at.y, width: 0, height: 0 }} />
        </PopoverAnchor>,
        document.body,
      )}
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={2}
        className="place-in-menu place-in-menu--search"
        // Opened from a menu that hands focus back as it closes: that is not leaving,
        // and what is typed next is a name to find.
        onFocusOutside={(event) => {
          event.preventDefault();
          if (!typing.current) fieldRef.current?.querySelector("input")?.focus();
        }}
        aria-label={title}
      >
        <p className="px-2 pb-1 pt-1.5 text-micro text-[var(--text-tertiary)]">{title}</p>
        <div
          ref={fieldRef}
          className="px-1 pb-1"
          onKeyDown={(event) => {
            typing.current = true;
            if (event.key !== "ArrowDown") return;
            event.preventDefault();
            listRef.current?.querySelector<HTMLButtonElement>("[role='menuitem']:not(:disabled)")?.focus();
          }}
        >
          <SearchField value={term} onChange={setTerm} label="Find a place or folder" autoFocus />
        </div>
        <div ref={listRef} role="menu" aria-label={title} className="place-in-list" onKeyDown={walkChoices}>
          {found.active ? (
            matches.length ? (
              <FoundPlaces nodes={matches} here={here} onChoose={choose} />
            ) : (
              <p className="px-2 py-1.5 text-caption text-[var(--text-secondary)]">
                {found.status === "LoadingFirstPage" ? "Looking" : `No place or folder named “${term.trim()}”.`}
              </p>
            )
          ) : (
            <>
              {/* A folder can stand on its own at the top, beside the places;
                  works and threads with no folder live in General. */}
              {onlyFolders ? (
                <div className="place-in-row">
                  <button type="button" role="menuitem" className="place-in-choice" disabled={atTop} onClick={() => onPick({ nodeId: null, name: "the top of the Library" })}>
                    <span className="min-w-0 truncate">Top of the Library</span>
                    {atTop ? <span className="ml-auto shrink-0 text-micro text-[var(--text-tertiary)]">Here</span> : null}
                  </button>
                </div>
              ) : null}
              {beside ? (
                <div className="place-in-beside">
                  <ContainerRows parentId={beside} depth={0} skip={moving} quiet onChoose={choose} />
                </div>
              ) : null}
              <ContainerRows parentId={null} depth={0} skip={moving} here={here} onChoose={choose} />
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
