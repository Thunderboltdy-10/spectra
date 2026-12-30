"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { steady } from "@/components/ui/steady";
import { FolderIssueMark } from "../bridge/folder-issues";
import { createPortal } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";
import { Icon } from "@/components/icons";
import { PickMark, pickable, presentNode, type WorkPicking } from "./library-note";
import { relativeTime } from "./node-identity";
import { isPlaceNode, treeFailureMessage, useTreeActions, useTreeChildren, type TreeNode, nodeObjectAttrs } from "./tree-client";
import { useShelfSelect } from "./shelf-selection";
import { toast } from "@/components/ui/toast";
import { usePeek } from "../components/use-peek";
import { nameFolder, useNamingFolder } from "./new-folder";
import { RenameField } from "./organizer-row";
import type { ShelfGather } from "./shelf-gather";
import type { ProposalRead } from "../../../../convex/proposals";
import { SuggestedPlace } from "../proposals/suggestion-card";

/*
 * Folders on a shelf (LIBRARY.md, "The shelf"): each one a kraft folder, wider
 * than a work's card, with its name on the front. What it holds peeks over its
 * edge: its newest artifacts, named. Resting on a folder lists its contents
 * beside it, a list the pointer can move onto to open any of them. A press
 * goes into the folder; work can be dropped on it to file it there. One just
 * made asks for its name on its front.
 */

const PEEK_SHOWN = 6;
/** The room its list wants beside the folder; it takes the width its names need, up to what there is. */
const PEEK_ROOM = 288;
const PEEK_HEIGHT = 320;

export function FolderCards({
  folders,
  suggested = [],
  now,
  onOpen,
  onMenu,
  picking,
  onGather,
}: {
  folders: readonly TreeNode[];
  /** What Spectra would make or tidy here, after the folders there are. */
  suggested?: readonly ProposalRead[];
  now: number;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  picking?: WorkPicking;
  /** Picks a folder up to drop it in another folder or workspace. */
  onGather?: ShelfGather;
}) {
  if (!folders.length && !suggested.length) return null;
  return (
    <ul className="library-notes library-folders" aria-label="Folders">
      {folders.map((node) => (
        <FolderCard
          key={node.nodeId}
          node={node}
          now={now}
          onOpen={onOpen}
          onMenu={onMenu}
          picking={picking}
          onGather={onGather}
        />
      ))}
      {suggested.map((proposal) => (
        <li key={proposal.proposalId} className="folder-card-slot">
          <SuggestedPlace proposal={proposal} />
        </li>
      ))}
    </ul>
  );
}

const FolderCard = steady(function FolderCard({
  node,
  now,
  onOpen,
  onMenu,
  picking,
  onGather,
}: {
  node: TreeNode;
  now: number;
  onOpen: (node: TreeNode) => void;
  onMenu: (event: React.MouseEvent, node: TreeNode) => void;
  picking?: WorkPicking;
  onGather?: ShelfGather;
}) {
  const pick = picking && pickable(node) ? picking : null;
  const shelfPick = useShelfSelect(node);
  const count = node.childCount ?? 0;
  // A reference shows, and files into, the folder it stands for.
  const folderId = node.kind === "link" ? (node.target?.available ? node.target.nodeId : null) : node.nodeId;
  const naming = useNamingFolder(node.nodeId);
  const [held, setHeld] = useState(count);
  const peek = usePeek<HTMLButtonElement>({ off: !held || naming || Boolean(pick), room: PEEK_ROOM, height: PEEK_HEIGHT });
  const seen = useSeen(peek.card, Boolean(folderId));
  const contents = useTreeChildren(folderId, {
    enabled: seen && Boolean(folderId),
    pageSize: PEEK_SHOWN,
    sortKey: "updated",
    direction: "desc",
    withoutThreads: true,
  });
  const inside = contents.nodes.slice(0, PEEK_SHOWN);
  const holds = Math.max(count, inside.length);
  if (holds !== held) setHeld(holds);
  const sheets = inside.slice(0, 2);
  // Every folder is the same kraft card; a colour of its own is on its mark, as in the list.
  const color = node.kind === "link" ? node.target?.color : node.color;
  const actions = useTreeActions();
  const rename = (name: string) => {
    nameFolder(null);
    if (name && name !== node.name)
      void actions.rename(node.nodeId, name).catch((error) => toast.error(treeFailureMessage(error, "The name did not change.")));
  };
  const go = (target: TreeNode) => {
    peek.close();
    onOpen(target);
  };

  return (
    <li
      className="folder-card-slot"
      data-shelf-drag={onGather ? node.nodeId : undefined}
      {...peek.restProps}
      onPointerDown={(event) => {
        peek.restProps.onPointerDown();
        onGather?.(event, node.nodeId, true);
      }}
    >
      <button
        ref={peek.card}
        type="button"
        {...nodeObjectAttrs(node)}
        data-drop-node={node.nodeId}
        data-drop-kind="container"
        data-shelf-place={folderId ?? undefined}
        data-shelf-name={node.name}
        data-life-launch
        {...shelfPick.attrs}
        data-picked={pick?.has(node) || shelfPick.selected || undefined}
        data-peek
        aria-pressed={pick ? pick.has(node) : shelfPick.selected || undefined}
        aria-label={`${node.name}, folder${held ? ` of ${held}` : ""}`}
        onClick={(event) => shelfPick.click(event) || (pick ? pick.toggle(node) : onOpen(node))}
        onContextMenu={(event) => onMenu(event, node)}
        className="folder-card"
      >
        <span aria-hidden className="folder-card-sheets" data-count={Math.min(2, sheets.length || count)}>
          {sheets.length
            ? sheets.map((child) => <Sheet key={child.nodeId} node={child} />)
            : [count > 0 ? <span key="a" /> : null, count > 1 ? <span key="b" /> : null]}
        </span>
        <span className="folder-card-front">
          <span className="folder-card-name">{node.name}</span>
          <span className="folder-card-meta">
            <Icon name="folder" size={14} style={color ? { color } : undefined} />
            {held ? `${held} ${held === 1 ? "item" : "items"}` : "Empty"}
            {node.sharedOut ? <Icon name="people" size={13} label="Shared with people" /> : null}
            <span className="folder-card-when">{relativeTime(node.activityAt, now)}</span>
          </span>
        </span>
        {pick ? <PickMark /> : null}
      </button>
      {naming ? <RenameField initial={node.name} className="folder-card-rename" onCommit={rename} onCancel={() => nameFolder(null)} /> : null}
      {pick ? null : (
        <span className="folder-card-issue" onPointerDown={(event) => event.stopPropagation()}>
          <FolderIssueMark nodeId={node.nodeId} size="sm" />
        </span>
      )}
      {peek.at
        ? createPortal(
            <FolderPeek
              list={peek.listProps}
              onOpen={go}
              folder={node}
              name={node.name}
              nodes={inside}
              more={Math.max(0, held - inside.length)}
              now={now}
              loading={contents.isLoading}
            />,
            layerRoot(),
          )
        : null}
    </li>
  );
});

/** One of the folder's artifacts, peeking over its edge: its kind's colour and its name. */
function Sheet({ node }: { node: TreeNode }) {
  const meta = presentNode(node);
  const place = isPlaceNode(node);
  return (
    <span className="folder-card-sheet" style={{ "--sheet-hue": place ? "var(--folder-kraft)" : meta.color } as CSSProperties}>
      <Icon name={place ? "folder" : meta.glyph} size={11} />
      <span>{node.name}</span>
    </span>
  );
}

/**
 * What a folder holds, beside it while the pointer rests there. The pointer
 * can cross onto it: each artifact opens from here, and the folder's name
 * goes into the folder, for the rest of what it holds.
 */
function FolderPeek({
  list,
  folder,
  name,
  nodes,
  more,
  now,
  loading,
  onOpen,
}: {
  list: ReturnType<typeof usePeek>["listProps"];
  folder: TreeNode;
  name: string;
  nodes: readonly TreeNode[];
  more: number;
  now: number;
  loading: boolean;
  onOpen: (node: TreeNode) => void;
}) {
  return (
    <div
      {...list}
      role="group"
      aria-label={`In ${name}`}
      className="folder-peek"
    >
      <button type="button" className="folder-peek-title" onClick={() => onOpen(folder)}>
        <span className="min-w-0 truncate">In {name}</span>
        <Icon name="chevronRight" size={12} />
      </button>
      {loading && !nodes.length ? <p className="folder-peek-more">Looking inside…</p> : null}
      <ul>
        {nodes.map((child) => {
          const place = isPlaceNode(child);
          const meta = presentNode(child);
          return (
            <li key={child.nodeId} style={{ "--sheet-hue": place ? "var(--folder-kraft)" : meta.color } as CSSProperties}>
              <button type="button" className="folder-peek-item" onClick={() => onOpen(child)}>
                <Icon name={place ? "folder" : meta.glyph} size={14} />
                <span className="folder-peek-name">{child.name}</span>
                <span className="folder-peek-when">{relativeTime(child.activityAt, now)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {more ? (
        <button type="button" className="folder-peek-more" onClick={() => onOpen(folder)}>
          and {more} more
        </button>
      ) : null}
    </div>
  );
}

/** True once the element has come near the screen, so folders far down cost nothing. */
function useSeen(ref: React.RefObject<HTMLElement | null>, wanted: boolean) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!wanted || seen) return;
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    }, { rootMargin: "200px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, wanted, seen]);
  return seen;
}
