"use client";

import { memo, useEffect, useMemo, useRef, type HTMLAttributes } from "react";
import { Check, ChevronRight, Trash2 } from "@/components/icons/glyph-icons";
import { Icon, type IconName } from "@/components/icons";
import { cn } from "@/lib/utils";
import { applyOrder, useDragReorder } from "@/components/ui/use-drag-reorder";
import { useSpectraPreferences } from "../settings/preference-store";
import { useTreeChildren, useTreeContainers, type QuickViewKey, type TreeNode } from "./tree-client";
import { nodeIdentity } from "./node-identity";
import { FolderIssueMark } from "../bridge/folder-issues";
import { shownPlace } from "./library-side-store";
import { clickIntent, type ClickIntent } from "./tree-model";

/**
 * The Library's sidebar: every place, and in an open one its folders, then its
 * artifacts. One subscription pair per open branch, so an unopened folder costs
 * nothing and an open one stays live.
 *
 * Recent, Favorites and Shared sit with the top rather than among the
 * places, because they are ways of looking across the same tree, not a
 * second place where things live.
 */

export type OrganizerLocation =
  | { kind: "folder"; nodeId: string | null }
  | { kind: "quick"; view: QuickViewKey }
  /** One kind of thing from the whole Library: the works, or the workspaces. */
  | { kind: "only"; what: "works" | "workspaces" }
  /** A folder somebody else shared: it stands in their Library, so it has its own page here. */
  | { kind: "shared"; folderId: string; name: string }
  | { kind: "trash" };

export type RailHandlers = {
  /** `trail` is the way down to a folder from the top, the folder last. */
  onNavigate: (location: OrganizerLocation, trail?: readonly TreeNode[]) => void;
  onToggle: (nodeId: string) => void;
  /** An artifact pressed. */
  onOpen: (node: TreeNode) => void;
  onBeginDrag?: (event: React.PointerEvent, node: TreeNode) => void;
  onContextMenu?: (event: React.MouseEvent, node: TreeNode) => void;
  onNodesSeen?: (nodes: readonly TreeNode[]) => void;
  /** What makes an artifact's row draggable where the list's own dragging isn't on screen. */
  dragProps?: (node: TreeNode) => HTMLAttributes<HTMLElement>;
  /** Ctrl or Shift on a folder, or Space on it: adds it to the selection. `order` is everything the rail shows, top to bottom. */
  onPick?: (node: TreeNode, intent: Exclude<ClickIntent, "replace">, order: readonly string[]) => void;
  /** Tab out of the rail: straight to the list beside it. */
  onLeave?: () => void;
};

const ROW_FOCUS =
  "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring-color)]";

function railOrder(from: Element): string[] {
  const nav = from.closest("nav");
  return nav ? [...nav.querySelectorAll<HTMLElement>("[data-rail-node]")].map((row) => row.dataset.railNode!) : [];
}

/**
 * The rail is one stop on Tab. Inside it the arrows move, Right opens a
 * folder and Left closes it or climbs to its parent, Enter goes there and
 * Space picks it. Tab goes on to the list.
 */
function onRailKey(event: React.KeyboardEvent<HTMLElement>, handlers: RailHandlers, nodesById: ReadonlyMap<string, TreeNode>) {
  if (event.key === "Tab" && !event.shiftKey && handlers.onLeave) {
    event.preventDefault();
    handlers.onLeave();
    return;
  }
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-rail-row]")];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  const row = rows[at]!;
  const nodeId = row.dataset.railNode;
  const node = nodeId ? nodesById.get(nodeId) : undefined;
  const focus = (index: number) => rows[Math.max(0, Math.min(rows.length - 1, index))]?.focus();
  const open = row.dataset.open === "true";
  switch (event.key) {
    case "ArrowDown":
      focus(at + 1);
      break;
    case "ArrowUp":
      focus(at - 1);
      break;
    case "Home":
      focus(0);
      break;
    case "End":
      focus(rows.length - 1);
      break;
    case "ArrowRight":
      if (nodeId && row.dataset.branch === "true") {
        if (open) focus(at + 1);
        else handlers.onToggle(nodeId);
      }
      break;
    case "ArrowLeft":
      if (nodeId && open) handlers.onToggle(nodeId);
      else
        row.parentElement?.parentElement
          ?.closest<HTMLElement>("[role=treeitem]")
          ?.querySelector<HTMLElement>(":scope > [data-rail-row]")
          ?.focus();
      break;
    case "Enter":
      row.click();
      break;
    case " ":
      if (node && handlers.onPick) handlers.onPick(node, event.shiftKey ? "range" : "toggle", railOrder(row));
      break;
    default:
      return;
  }
  event.preventDefault();
}

/** Over the folders, in the order this person dragged them to. */
const OPTIONS: Array<{ key: string; label: string; icon: IconName; to: OrganizerLocation }> = [
  { key: "home", label: "Library", icon: "home", to: { kind: "folder", nodeId: null } },
  { key: "recent", label: "Recent", icon: "clock", to: { kind: "quick", view: "recent" } },
  { key: "favorites", label: "Favorites", icon: "star", to: { kind: "quick", view: "favorites" } },
  { key: "shared", label: "Shared", icon: "people", to: { kind: "quick", view: "shared" } },
  { key: "works", label: "Works", icon: "work", to: { kind: "only", what: "works" } },
  { key: "workspaces", label: "Spaces", icon: "layers", to: { kind: "only", what: "workspaces" } },
];

/** Places come first in a branch, and School holds the tasks. */
const NOT_FILES = ["folder", "workspace", "planner_task"] as const;

const sameView = (a: OrganizerLocation, b: OrganizerLocation) =>
  (a.kind === "quick" && a.view === (b.kind === "shared" ? "shared" : b.kind === "quick" ? b.view : null)) || (a.kind === "only" && b.kind === "only" && a.what === b.what);

/** What the page does beside it is no reason to draw every folder again. */
export const OrganizerRail = memo(function OrganizerRail({
  location,
  trail,
  expanded,
  dropNodeId,
  handlers,
  picked,
  openArtifactId,
  className,
}: {
  location: OrganizerLocation;
  /** The way down to where the person is, top first. */
  trail: readonly string[];
  expanded: ReadonlySet<string>;
  /** The rail branch a drag is currently hovering, or "root". */
  dropNodeId: string | null | undefined;
  handlers: RailHandlers;
  /** What is in the current selection, marked where the rail shows it. */
  picked?: ReadonlySet<string>;
  /** The artifact open now, marked where it lives. */
  openArtifactId?: string | null;
  className?: string;
}) {
  const navRef = useRef<HTMLElement>(null);
  const mark = location.kind === "folder" ? shownPlace(trail, expanded) : null;
  // An artifact open in a folder that is unfolded has its own row to mark.
  const here = openArtifactId && location.kind === "folder" && location.nodeId === "" && mark && expanded.has(mark) ? null : mark;
  const treeScroll = useScrollCue<HTMLDivElement>();
  const known = useRef(new Map<string, TreeNode>());
  const seen = handlers.onNodesSeen;
  const railHandlers: RailHandlers = {
    ...handlers,
    onNodesSeen: (nodes) => {
      for (const node of nodes) known.current.set(node.nodeId, node);
      seen?.(nodes);
    },
  };
  /* One Tab stop: the place you're in, or the top when that place is
     folded away out of sight. */
  const lentStop = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const stops = nav.querySelectorAll('[data-rail-row][tabindex="0"]');
    const lent = lentStop.current;
    if (lent && (stops.length > 1 || !lent.isConnected)) {
      // The place came into view, so the top hands its stop back.
      lent.setAttribute("tabindex", "-1");
      lentStop.current = null;
    }
    if (nav.querySelector('[data-rail-row][tabindex="0"]')) return;
    const top = nav.querySelector<HTMLElement>("[data-rail-row]");
    top?.setAttribute("tabindex", "0");
    lentStop.current = top;
  });
  const { preferences, update } = useSpectraPreferences();
  const kept = preferences.appearance.librarySideOrder;
  const options = useDragReorder({
    ids: useMemo(() => applyOrder(OPTIONS, (option) => option.key, kept).map((option) => option.key), [kept]),
    onReorder: (librarySideOrder) => update("appearance", { librarySideOrder }),
  });
  const row = (active: boolean) =>
    cn(
      "flex h-9 w-full shrink-0 items-center gap-2.5 rounded-chip px-2 text-left text-body transition-colors",
      ROW_FOCUS,
      active
        ? "bg-[var(--bg-hover)] font-medium text-[var(--text-primary)]"
        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
    );
  return (
    <nav
      ref={navRef}
      aria-label="Quick access"
      onKeyDown={(event) => onRailKey(event, railHandlers, known.current)}
      className={cn(
        "flex w-[248px] shrink-0 flex-col overflow-hidden px-2 py-3",
        className,
      )}
    >
      {/* The way File Explorer opens: the top, the ways of looking across
          everything, then every place, with the Trash at the foot. */}
      <div ref={(node) => void (options.containerRef.current = node)} className="flex shrink-0 flex-col">
        {options.order.map((key) => {
          const { label, icon, to } = OPTIONS.find((option) => option.key === key)!;
          const home = to.kind === "folder";
          const active = home ? location.kind === "folder" && location.nodeId === null : sameView(location, to);
          return (
            <button
              key={key}
              type="button"
              data-rail-row
              {...(home ? { "data-drop-node": "root", "data-drop-kind": "container", "data-life-receive": "" } : {})}
              tabIndex={active ? 0 : -1}
              {...options.itemProps(key)}
              onClick={() => handlers.onNavigate(to)}
              className={cn(row(active), home && dropNodeId === "root" && "ring-2 ring-brand")}
            >
              <Icon name={icon} size={16} className="shrink-0" />
              <span className="min-w-0 truncate">{label}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-4 shrink-0 px-2 pb-1 text-caption font-medium text-[var(--text-tertiary)]">
        Places
      </div>
      {/* A long tree scrolls inside its own region instead of pushing the Trash away. */}
      <div ref={treeScroll} className="organizer-rail-tree min-h-0 flex-1 overflow-y-auto">
        <RailBranch
          parentId={null}
          depth={0}
          trail={[]}
          here={here}
          expanded={expanded}
          dropNodeId={dropNodeId}
          handlers={railHandlers}
          picked={picked}
          openArtifactId={openArtifactId}
        />
      </div>

      <button
        type="button"
        data-rail-row
        tabIndex={location.kind === "trash" ? 0 : -1}
        onClick={() => handlers.onNavigate({ kind: "trash" })}
        className={cn(row(location.kind === "trash"), "mt-2")}
      >
        <Trash2 className="size-4 shrink-0" strokeWidth={1.9} />
        Trash
      </button>
    </nav>
  );
});

function RailBranch({
  parentId,
  depth,
  trail,
  here,
  expanded,
  dropNodeId,
  handlers,
  picked,
  openArtifactId,
}: {
  parentId: string | null;
  depth: number;
  trail: readonly TreeNode[];
  /** The row marked as where the person is. */
  here: string | null;
  expanded: ReadonlySet<string>;
  dropNodeId: string | null | undefined;
  handlers: RailHandlers;
  picked?: ReadonlySet<string>;
  openArtifactId?: string | null;
}) {
  /* This component only exists while its parent is open, so the subscription
     lives exactly as long as the branch the reader can see. */
  const { nodes, status, loadMore } = useTreeContainers(parentId, true);
  const inside = useTreeChildren(parentId, { sortKey: "name", withoutThreads: true, withoutType: NOT_FILES, pageSize: 30 });
  const files = inside.nodes.filter((node) => node.kind === "work" || node.kind === "link");
  const seen = handlers.onNodesSeen;
  useEffect(() => {
    seen?.([...nodes, ...inside.nodes]);
  }, [nodes, inside.nodes, seen]);

  // A branch opened for the first time comes in whole: no grey bars that push the rows under it twice.
  if (status === "LoadingFirstPage") return depth === 0 ? <RailSkeleton /> : null;
  if (nodes.length === 0 && status === "Exhausted" && files.length === 0 && inside.status === "Exhausted")
    return depth === 0 ? null : (
      <p
        className="py-1 text-caption text-[var(--text-tertiary)]"
        style={{ paddingLeft: 24 + depth * 13 }}
      >
        Empty
      </p>
    );

  return (
    <div role="tree" aria-label={depth === 0 ? "Top level" : undefined}>
      {nodes.map((node) => {
        const open = expanded.has(node.nodeId);
        const selected = here === node.nodeId;
        const identity = nodeIdentity(node, open);
        const Icon = identity.icon;
        const hasChildren = (node.childCount ?? 0) > 0;
        const isPicked = picked?.has(node.nodeId) ?? false;
        return (
          <div
            key={node.nodeId}
            role="treeitem"
            aria-expanded={open}
            aria-selected={selected}
          >
            <div
              data-drop-node={node.nodeId}
              data-drop-kind="container"
              data-life-receive
              data-rail-row
              data-rail-node={node.nodeId}
              data-open={open}
              data-branch={hasChildren}
              data-picked={isPicked || undefined}
              tabIndex={selected ? 0 : -1}
              onPointerDown={(event) => handlers.onBeginDrag?.(event, node)}
              onContextMenu={(event) => handlers.onContextMenu?.(event, node)}
              onClick={(event) => {
                const intent = clickIntent(event);
                if (intent !== "replace" && handlers.onPick) {
                  handlers.onPick(node, intent, railOrder(event.currentTarget));
                  return;
                }
                handlers.onNavigate({ kind: "folder", nodeId: node.nodeId }, [...trail, node]);
              }}
              className={cn(
                "rail-folder group flex h-9 cursor-pointer items-center gap-1.5 rounded-chip pr-1.5 text-body transition-colors",
                ROW_FOCUS,
                isPicked
                  ? "bg-[color-mix(in_oklab,var(--brand-primary)_11%,var(--bg-elevated))] text-[var(--text-primary)]"
                  : selected
                  ? "bg-[var(--bg-hover)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
                dropNodeId === node.nodeId &&
                  "ring-2 ring-brand",
              )}
              style={{ paddingLeft: 2 + depth * 13 }}
            >
              <button
                type="button"
                aria-label={open ? `Collapse ${node.name}` : `Expand ${node.name}`}
                tabIndex={-1}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  handlers.onToggle(node.nodeId);
                }}
                className={cn(
                  "grid size-4 shrink-0 place-items-center rounded-chip text-[var(--text-tertiary)]",
                  hasChildren
                    ? "hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]"
                    : "invisible",
                )}
              >
                <ChevronRight
                  className={cn(
                    "size-3 transition-transform duration-[var(--motion-fast)] ease-standard",
                    open && "rotate-90",
                  )}
                />
              </button>
              <span
                aria-hidden
                className="rail-folder-chip flex size-[22px] shrink-0 items-center justify-center rounded-chip"
                style={isPicked ? { backgroundColor: "var(--brand-primary)" } : undefined}
              >
                {isPicked ? (
                  <Check className="rail-folder-check size-[13px] text-[var(--bg-primary)]" strokeWidth={2.4} />
                ) : (
                  <Icon
                    className="size-[17px]"
                    style={{ color: identity.color }}
                    strokeWidth={1.9}
                  />
                )}
              </span>
              <span className="min-w-0 flex-1 truncate">{node.name}</span>
              <FolderIssueMark nodeId={node.nodeId} className="shrink-0" />
              {node.kind === "workspace" && node.workspace?.status === "archived" ? (
                <span className="shrink-0 text-micro text-[var(--text-tertiary)]">
                  Archived
                </span>
              ) : null}
            </div>
            {open ? (
              <RailBranch
                parentId={node.nodeId}
                depth={depth + 1}
                trail={[...trail, node]}
                here={here}
                expanded={expanded}
                dropNodeId={dropNodeId}
                handlers={handlers}
                picked={picked}
                openArtifactId={openArtifactId}
              />
            ) : null}
          </div>
        );
      })}
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <button
          type="button"
          disabled={status === "LoadingMore"}
          onClick={() => loadMore(50)}
          className="mx-2 my-1 rounded-control px-2 py-1 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring-color)] disabled:opacity-50"
        >
          {status === "LoadingMore" ? "Loading…" : "Show more folders"}
        </button>
      ) : null}
      {files.map((node) => {
        const identity = nodeIdentity(node, false);
        const Icon = identity.icon;
        const isPicked = picked?.has(node.nodeId) ?? false;
        const front = Boolean(openArtifactId) && (node.target?.sourceId ?? node.sourceId) === openArtifactId;
        return (
          <div key={node.nodeId} role="treeitem" aria-selected={front}>
            <div
              data-rail-row
              data-rail-node={node.nodeId}
              data-picked={isPicked || undefined}
              tabIndex={front ? 0 : -1}
              title={node.name}
              {...handlers.dragProps?.(node)}
              onPointerDown={(event) => handlers.onBeginDrag?.(event, node)}
              onContextMenu={(event) => handlers.onContextMenu?.(event, node)}
              onClick={(event) => {
                const intent = clickIntent(event);
                if (intent !== "replace" && handlers.onPick) handlers.onPick(node, intent, railOrder(event.currentTarget));
                else handlers.onOpen(node);
              }}
              className={cn(
                "rail-folder flex h-8 cursor-pointer items-center gap-1.5 rounded-chip pr-1.5 text-body transition-colors",
                ROW_FOCUS,
                isPicked
                  ? "bg-[color-mix(in_oklab,var(--brand-primary)_11%,var(--bg-elevated))] text-[var(--text-primary)]"
                  : front
                  ? "bg-[var(--bg-hover)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
              )}
              style={{ paddingLeft: 24 + depth * 13 }}
            >
              <Icon className="size-[15px] shrink-0" style={{ color: identity.color }} strokeWidth={1.9} />
              <span className="min-w-0 flex-1 truncate">{node.name}</span>
            </div>
          </div>
        );
      })}
      {inside.status === "CanLoadMore" && files.length ? (
        <button
          type="button"
          onClick={() => inside.loadMore(50)}
          className="mx-2 my-1 rounded-control px-2 py-1 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring-color)]"
          style={{ marginLeft: 16 + depth * 13 }}
        >
          Show more
        </button>
      ) : null}
    </div>
  );
}

function RailSkeleton() {
  return (
    <div data-life-ghost className="flex flex-col gap-1 py-1" aria-hidden>
      {[0, 1, 2, 3].map((row) => (
        <div data-life-ghost-bar
          key={row}
          className="h-6 animate-pulse rounded-chip bg-[var(--bg-tertiary)]"
          style={{ width: `${88 - row * 9}%` }}
        />
      ))}
    </div>
  );
}

/**
 * Marks a scroll region with what lies past its edges (data-more="above",
 * "below" or "both"), so a long tree fades where there is more (LIB-1). How
 * far it was scrolled carries over to the next page of the Library.
 */
let scrolledTo = 0;
function useScrollCue<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    /* Back where it was scrolled, once its folders are in and until the reader scrolls. */
    let owed = scrolledTo;
    const mark = () => {
      if (owed && element.scrollHeight - element.clientHeight >= owed) {
        element.scrollTop = owed;
        owed = 0;
      }
      const above = element.scrollTop > 2;
      const below = element.scrollTop + element.clientHeight < element.scrollHeight - 2;
      const value = above && below ? "both" : above ? "above" : below ? "below" : "";
      if (value) element.dataset.more = value;
      else delete element.dataset.more;
    };
    // Measured with the frame it is about to draw, never in the middle of building the page: its first look comes from the resize observer.
    let frame = 0;
    const soon = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        mark();
      });
    };
    const scrolled = () => {
      if (!owed) scrolledTo = element.scrollTop;
      mark();
    };
    const taken = () => void (owed = 0);
    element.addEventListener("scroll", scrolled, { passive: true });
    element.addEventListener("wheel", taken, { passive: true });
    const resize = new ResizeObserver(mark);
    resize.observe(element);
    const mutation = new MutationObserver(soon);
    mutation.observe(element, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("scroll", scrolled);
      element.removeEventListener("wheel", taken);
      resize.disconnect();
      mutation.disconnect();
    };
  }, []);
  return ref;
}
