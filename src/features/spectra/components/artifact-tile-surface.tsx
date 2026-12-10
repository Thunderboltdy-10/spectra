"use client";

import dynamic from "next/dynamic";
import { HostLayer } from "@/components/ui/layer-context";
import { GitCompareArrows as SideBySide, GripVertical, LayoutGrid, Maximize2, Plus, X } from "@/components/icons/glyph-icons";
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useSpectraContextStore } from "@/stores/spectra-context-store";
import { StudioSplitPlaceholder } from "./artifact-studio-shell";
import type { SpectraArtifact } from "../data/api";
import type { ApplicationCommandDispatcher } from "../commands/application-dispatcher";
import { getWorkDefinition } from "../work/registry";
import { isArtifactTypeKey } from "../artifacts/registry";
import { presentArtifact } from "../artifacts/presentation";
import { spectraBus } from "../events";
import {
  applySnapLayout,
  besideLayout,
  createAutomaticWorkbenchLayout,
  collectWorkbenchTabs,
  dockWorkbenchTab,
  dockWorkbenchTabAtEdge,
  enforceWorkbenchMinimums,
  firstWorkbenchPaneId,
  nearestSnapSide,
  readSharedWorkbenchSession,
  snapLayoutsFor,
  swapWorkbenchPanes,
  writeSharedWorkbenchSession,
  validateWorkbenchTree,
  type SnapLayout,
  type SnapSide,
  type WorkbenchNode,
} from "../workbench";
import { WorkbenchSplitTree } from "./workbench-split-tree";
import { matchesAllWords, mergeMeaningMatches, useMeaningHits } from "../semantic/meaning-matches";

type ArtifactTileSurfaceProps = {
  artifacts: SpectraArtifact[];
  allArtifacts: SpectraArtifact[];
  dirtyIds: Set<string>;
  busyArtifactId?: string | null;
  sourceLabel: string;
  isolated?: boolean;
  actionSlot?: ReactNode;
  continuedThreadId?: string | null;
  onCloseArtifact: (artifactId: string) => void;
  onCloseAll: () => void;
  onAddArtifact?: (artifactId: string) => void;
  onFocusSet: () => void;
  onArchive?: (artifact: SpectraArtifact) => Promise<void> | void;
  onDirtyChange: (artifactId: string, dirty: boolean) => void;
  onContinueThread?: (threadId: string, title: string) => void;
  onOpenThread?: (thread: { id: string; title: string }) => void;
  executeApplicationCommand?: ApplicationCommandDispatcher;
};

const ArtifactStudio = dynamic(
  () => import("./artifact-studio").then((module) => module.ArtifactStudio),
  { loading: () => <StudioSplitPlaceholder /> },
);

/*
 * Works dropped from the Library beside the one open there: a snap asked for
 * before those works are on the surface. It is laid out once they all are,
 * and forgotten after a minute so a later set of tiles never inherits it.
 */
let queuedSnap: { hostId: string; side: SnapSide; workIds: string[]; at: number } | null = null;

export function queueTileSnap(hostId: string, side: SnapSide, workIds: string[]) {
  queuedSnap = { hostId, side, workIds, at: Date.now() };
}

function takeQueuedSnap(ids: string) {
  const queued = queuedSnap;
  if (!queued) return null;
  if (Date.now() - queued.at > 60_000) {
    queuedSnap = null;
    return null;
  }
  if ([queued.hostId, ...queued.workIds].sort().join(":") !== ids) return null;
  queuedSnap = null;
  return queued;
}

export function ArtifactTileSurface({
  artifacts,
  allArtifacts,
  dirtyIds,
  busyArtifactId,
  sourceLabel,
  isolated = false,
  actionSlot,
  continuedThreadId,
  onCloseArtifact,
  onCloseAll,
  onAddArtifact,
  onFocusSet,
  onArchive,
  onDirtyChange,
  onContinueThread,
  onOpenThread,
  executeApplicationCommand,
}: ArtifactTileSurfaceProps) {
  const uniqueArtifacts = useMemo(
    () =>
      artifacts.filter(
        (artifact, index, rows) =>
          rows.findIndex((row) => row._id === artifact._id) === index,
      ),
    [artifacts],
  );
  const order = useSpectraContextStore((state) => state.tileArtifactIds);
  const moveTileBefore = useSpectraContextStore(
    (state) => state.moveTileBefore,
  );
  const [draggingId, setDraggingId] = useState<string | null>(null);
  // Where a dragged tile would go: a half of the tile under it, the middle (trade places), or a half of everything.
  const [snap, setSnap] = useState<(Snap & { box: Box | null }) | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const stageRef = useRef<HTMLElement | null>(null);
  const [inlineSize, setInlineSize] = useState(1200);
  const visibleArtifacts = useMemo(
    () =>
      [...uniqueArtifacts].sort(
        (a, b) =>
          (order.indexOf(a._id) < 0 ? 999 : order.indexOf(a._id)) -
          (order.indexOf(b._id) < 0 ? 999 : order.indexOf(b._id)),
      ),
    [order, uniqueArtifacts],
  );
  const workbenchTabs = useMemo(
    () =>
      visibleArtifacts.map((artifact) => {
        const responsive = isArtifactTypeKey(artifact.blueprintKey)
          ? getWorkDefinition(artifact.blueprintKey).responsive
          : { minInlineSize: 320, preferredInlineSize: 640 };
        return {
          id: artifact._id,
          title: artifact.title,
          minInlineSize: responsive.minInlineSize,
          preferredInlineSize: responsive.preferredInlineSize,
        };
      }),
    [visibleArtifacts],
  );
  const automaticLayout = useMemo(
    () => createAutomaticWorkbenchLayout(workbenchTabs),
    [workbenchTabs],
  );
  // Which works are laid out, not their order: a tile moved by hand keeps the layout it was moved in.
  const tabSignature = workbenchTabs.map((tab) => tab.id).sort().join(":");
  const [layout, setLayout] = useState<WorkbenchNode | null>(null);
  const [fallbackLayout, setFallbackLayout] = useState<WorkbenchNode | null>(
    null,
  );
  useEffect(() => {
    const session = readSharedWorkbenchSession(window.localStorage);
    const storedIds = session.openPanes
      ? collectWorkbenchTabs(session.openPanes)
          .map((tab) => tab.id)
          .sort()
          .join(":")
      : "";
    const nextIds = workbenchTabs
      .map((tab) => tab.id)
      .sort()
      .join(":");
    const queued = takeQueuedSnap(nextIds);
    const snapped = queued ? besideLayout(workbenchTabs, queued.hostId, queued.side, queued.workIds) : null;
    setLayout(
      snapped ??
        (session.openPanes &&
        storedIds === nextIds &&
        validateWorkbenchTree(session.openPanes).length === 0
          ? session.openPanes
          : automaticLayout),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the works laid out are represented by tabSignature
  }, [tabSignature]);
  useEffect(() => {
    if (!layout) return;
    const session = readSharedWorkbenchSession(window.localStorage);
    writeSharedWorkbenchSession(window.localStorage, {
      ...session,
      openPanes: layout,
      activePaneId: firstWorkbenchPaneId(layout),
    });
  }, [layout]);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) =>
      setInlineSize(entry?.contentRect.width ?? 1200),
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);
  const fittedLayout = useMemo(
    () => (layout ? enforceWorkbenchMinimums(layout, inlineSize) : null),
    [inlineSize, layout],
  );
  const minimumFallback = Boolean(
    layout?.type === "split" && fittedLayout?.type === "pane",
  );
  const renderedLayout =
    minimumFallback && fallbackLayout ? fallbackLayout : fittedLayout;
  useEffect(() => setFallbackLayout(null), [inlineSize, layout]);

  /*
   * Snapping, as on a desktop. Near an edge of the surface, a tile takes that
   * half of everything; over another tile, the half of it nearest the pointer;
   * over its middle, the two trade places. The preview shows where it lands.
   *
   * The grip is dragged with the pointer, not the browser's drag and drop: a
   * small label follows the hand (moved directly, never through React), the
   * snap is read once a frame, and only a change of snap re-renders, which
   * leaves the works themselves alone (TileBody). The pointer stays captured,
   * so a frame or an editor inside a tile cannot swallow the drag.
   */
  function snapAt(x: number, y: number, movingId: string): Snap | null {
    const area = areaRef.current;
    if (!area) return null;
    const box = area.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
    if (visibleArtifacts.length > 2) {
      const edge = [
        ["left", x - box.left],
        ["right", box.right - x],
        ["top", y - box.top],
        ["bottom", box.bottom - y],
      ] as const;
      const nearest = edge.reduce((best, entry) => (entry[1] < best[1] ? entry : best));
      if (nearest[1] >= 0 && nearest[1] < SURFACE_EDGE) return { kind: "edge", side: nearest[0] };
    }
    const slot = [...area.querySelectorAll<HTMLElement>("[data-tile-id]")].find((candidate) => {
      const r = candidate.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    });
    const targetId = slot?.dataset.tileId;
    if (!slot || !targetId || targetId === movingId) return null;
    const tile = slot.getBoundingClientRect();
    const fx = (x - tile.left) / Math.max(1, tile.width);
    const fy = (y - tile.top) / Math.max(1, tile.height);
    const middle = fx > 0.3 && fx < 0.7 && fy > 0.3 && fy < 0.7;
    return { kind: "tile", targetId, zone: middle ? "center" : nearestSnapSide(x, y, tile) };
  }

  function applySnap(where: Snap, movingId: string) {
    if (where.kind === "edge") {
      setLayout((current) => (current ? dockWorkbenchTabAtEdge(current, movingId, where.side) : current));
      return;
    }
    if (where.zone === "center") {
      setLayout((current) => (current ? swapWorkbenchPanes(current, movingId, where.targetId) : current));
      moveTileBefore(movingId, where.targetId);
      return;
    }
    setLayout((current) => (current ? dockWorkbenchTab(current, movingId, where.targetId, where.zone as SnapSide) : current));
  }

  const drag = useRef<{ id: string; pointerId: number; x0: number; y0: number; x: number; y: number; started: boolean; frame: number; snap: Snap | null } | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const placeGhost = (x: number, y: number) => {
    if (ghostRef.current) ghostRef.current.style.transform = `translate3d(${x + 14}px, ${y + 12}px, 0)`;
  };
  const endDrag = (drop: boolean) => {
    const held = drag.current;
    drag.current = null;
    if (!held) return;
    cancelAnimationFrame(held.frame);
    if (held.started) {
      const where = drop ? snapAt(held.x, held.y, held.id) : null;
      setDraggingId(null);
      setSnap(null);
      if (where) applySnap(where, held.id);
    }
  };
  const gripHandlers = (id: string) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLSpanElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id, pointerId: event.pointerId, x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY, started: false, frame: 0, snap: null };
    },
    onPointerMove: (event: ReactPointerEvent<HTMLSpanElement>) => {
      const held = drag.current;
      if (!held || held.pointerId !== event.pointerId) return;
      held.x = event.clientX;
      held.y = event.clientY;
      if (!held.started) {
        if (Math.hypot(held.x - held.x0, held.y - held.y0) < 4) return;
        held.started = true;
        setDraggingId(id);
      }
      placeGhost(held.x, held.y);
      if (held.frame) return;
      held.frame = requestAnimationFrame(() => {
        const current = drag.current;
        if (!current) return;
        current.frame = 0;
        const next = snapAt(current.x, current.y, current.id);
        if (sameSnap(current.snap, next)) return;
        current.snap = next;
        setSnap(next ? { ...next, box: previewBox(next) } : null);
      });
    },
    onPointerUp: (event: ReactPointerEvent<HTMLSpanElement>) => {
      if (drag.current?.pointerId === event.pointerId) endDrag(true);
    },
    onPointerCancel: () => endDrag(false),
    onLostPointerCapture: () => {
      if (drag.current?.started) endDrag(false);
    },
  });
  // Escape puts the tile back where it was.
  useEffect(() => {
    if (!draggingId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") endDrag(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // endDrag reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draggingId]);

  // The works themselves re-render only when what they show changes, not when a drag moves.
  const tileActions = useRef({ safeClose: (_id: string) => {}, onCloseArtifact, onArchive, onDirtyChange, onContinueThread, onOpenThread, executeApplicationCommand });
  tileActions.current = { safeClose, onCloseArtifact, onArchive, onDirtyChange, onContinueThread, onOpenThread, executeApplicationCommand };

  /** The box the preview draws, in the area's own coordinates. */
  function previewBox(where: Snap): Box | null {
    const area = areaRef.current;
    if (!area) return null;
    const box = area.getBoundingClientRect();
    const host =
      where.kind === "edge"
        ? { left: 0, top: 0, width: box.width, height: box.height }
        : (() => {
            const slot = area.querySelector<HTMLElement>(`[data-tile-id="${CSS.escape(where.targetId)}"]`);
            if (!slot) return null;
            const tile = slot.getBoundingClientRect();
            return { left: tile.left - box.left, top: tile.top - box.top, width: tile.width, height: tile.height };
          })();
    if (!host) return null;
    const side = where.kind === "edge" ? where.side : where.zone;
    if (side === "center") return host;
    if (side === "left") return { ...host, width: host.width / 2 };
    if (side === "right") return { ...host, left: host.left + host.width / 2, width: host.width / 2 };
    if (side === "top") return { ...host, height: host.height / 2 };
    return { ...host, top: host.top + host.height / 2, height: host.height / 2 };
  }

  function safeClose(artifactId: string) {
    if (dirtyIds.has(artifactId)) {
      void spectraBus.command("work.requestClose", { workId: artifactId });
      return;
    }
    onCloseArtifact(artifactId);
  }

  function safeCloseAll() {
    const dirty = visibleArtifacts.find((artifact) =>
      dirtyIds.has(artifact._id),
    );
    if (dirty) {
      void spectraBus.command("work.requestClose", { workId: dirty._id });
      return;
    }
    onCloseAll();
  }

  if (visibleArtifacts.length === 0) return null;

  return (
    <HostLayer layer={isolated ? undefined : "panel"}>
    <section
      ref={stageRef}
      className={
        isolated
          ? "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-primary)]"
          : "absolute inset-0 z-panel flex min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--bg-primary)]"
      }
      aria-label={isolated ? "Focused artifact set" : "Workbench split layout"}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("application/x-spectra-artifact"))
          event.preventDefault();
      }}
      onDrop={(event) => {
        const artifactId =
          event.dataTransfer.getData("application/x-spectra-artifact") ||
          event.dataTransfer.getData("text/plain");
        if (
          artifactId &&
          allArtifacts.some((artifact) => artifact._id === artifactId)
        ) {
          event.preventDefault();
          onAddArtifact?.(artifactId);
        }
      }}
    >
      {/* The set's own bar, on the same ground as the works: what this is on
          the left, what can be done with all of it on the right. */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-primary)] pl-4 pr-2">
        <span className="flex min-w-0 flex-1 items-center gap-2 text-ui text-[var(--text-secondary)]">
          <SideBySide aria-hidden className="h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)]" />
          <span className="truncate">
            {visibleArtifacts.length === 1 ? "1 work" : `${visibleArtifacts.length} works side by side`}
          </span>
        </span>
        {actionSlot}
        {onAddArtifact ? (
          <div className="relative">
            <button
              type="button"
              onClick={() => setAddOpen((value) => !value)}
              className="flex h-8 items-center gap-1.5 rounded-control px-2.5 text-ui font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              aria-label="Add an artifact beside these"
              aria-expanded={addOpen}
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
            {addOpen ? (
              <AddWorkPicker
                artifacts={allArtifacts.filter((artifact) => !visibleArtifacts.some((visible) => visible._id === artifact._id))}
                onPick={(artifactId) => {
                  onAddArtifact(artifactId);
                  setAddOpen(false);
                }}
                onClose={() => setAddOpen(false)}
              />
            ) : null}
          </div>
        ) : null}
        {isolated ? null : (
          <button
            type="button"
            onClick={onFocusSet}
            className="flex h-8 items-center gap-1.5 rounded-control px-2.5 text-ui font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            title="Give these artifacts their own tab"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Own tab
          </button>
        )}
        <button
          type="button"
          onClick={safeCloseAll}
          className="flex h-8 items-center gap-1.5 rounded-control px-2.5 text-ui font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          title="Close every artifact here"
        >
          <X className="h-3.5 w-3.5" />
          Close all
        </button>
      </div>
      <div
        ref={areaRef}
        className="relative flex h-full min-h-0 min-w-0 flex-1"
        data-tiles-dragging={draggingId ? true : undefined}
        data-workbench-valid={
          renderedLayout
            ? validateWorkbenchTree(renderedLayout).length === 0
            : true
        }
      >
        {renderedLayout ? (
          <WorkbenchSplitTree
            node={renderedLayout}
            onChange={minimumFallback ? setFallbackLayout : setLayout}
            showPaneFocus={false}
            chrome="none"
            renderTab={(tab) => {
              const artifact = visibleArtifacts.find(
                (item) => item._id === tab.id,
              )!;
              return (
                <div
                  data-tile-id={artifact._id}
                  data-dragging={draggingId === artifact._id || undefined}
                  className="tile-slot relative flex h-full min-h-0 min-w-0 flex-1"
                >
                  {visibleArtifacts.length > 1 ? (
                    <span className="tile-handle">
                      <span
                        {...gripHandlers(artifact._id)}
                        className="tile-grip"
                        title="Drag to an edge to snap it there, or onto the middle of another to trade places"
                        aria-hidden
                      >
                        <GripVertical className="h-3.5 w-3.5 rotate-90" />
                      </span>
                      {layout && snapLayoutsFor(visibleArtifacts.length).length ? (
                        <SnapLayouts
                          title={artifact.title}
                          layouts={snapLayoutsFor(visibleArtifacts.length)}
                          onPick={(layoutId, slot) =>
                            setLayout((current) => (current ? applySnapLayout(current, layoutId, slot, artifact._id) : current))
                          }
                        />
                      ) : null}
                    </span>
                  ) : null}
                  <TileBody
                    artifact={artifact}
                    allArtifacts={allArtifacts}
                    dirty={dirtyIds}
                    busy={busyArtifactId === artifact._id}
                    sourceLabel={sourceLabel}
                    continuedThreadId={continuedThreadId}
                    has={`${onArchive ? "a" : ""}${onContinueThread ? "c" : ""}${onOpenThread ? "o" : ""}${executeApplicationCommand ? "x" : ""}`}
                    actions={tileActions}
                  />
                </div>
              );
            }}
          />
        ) : null}
        {snap && draggingId ? <SnapPreview box={snap.box} swap={snap.kind === "tile" && snap.zone === "center"} /> : null}
        {draggingId && typeof document !== "undefined"
          ? createPortal(
              <div ref={(node) => {
                ghostRef.current = node;
                if (node && drag.current) placeGhost(drag.current.x, drag.current.y);
              }} aria-hidden className="tile-drag-ghost">
                <GripVertical className="h-3.5 w-3.5 rotate-90 text-[var(--text-tertiary)]" />
                <span className="truncate">{visibleArtifacts.find((artifact) => artifact._id === draggingId)?.title ?? "Work"}</span>
              </div>,
              document.body,
            )
          : null}
      </div>
    </section>
    </HostLayer>
  );
}

type TileActions = {
  safeClose: (artifactId: string) => void;
  onCloseArtifact: (artifactId: string) => void;
  onArchive?: (artifact: SpectraArtifact) => Promise<void> | void;
  onDirtyChange: (artifactId: string, dirty: boolean) => void;
  onContinueThread?: (threadId: string, title: string) => void;
  onOpenThread?: (thread: { id: string; title: string }) => void;
  executeApplicationCommand?: ApplicationCommandDispatcher;
};

/** One work on the surface. Its handlers come through a ref, so a drag or a snap preview never re-renders it. */
const TileBody = memo(function TileBody({
  artifact,
  allArtifacts,
  dirty,
  busy,
  sourceLabel,
  continuedThreadId,
  has,
  actions,
}: {
  artifact: SpectraArtifact;
  allArtifacts: SpectraArtifact[];
  dirty: Set<string>;
  busy: boolean;
  sourceLabel: string;
  continuedThreadId?: string | null;
  /** Which optional handlers exist, as letters, so their presence is a prop and not their identity. */
  has: string;
  actions: { current: TileActions };
}) {
  const run = actions;
  const stable = useMemo(
    () => ({
      onClose: () => run.current.safeClose(artifact._id),
      onCloseTab: (id: string) => run.current.onCloseArtifact(id),
      onArchive: has.includes("a") ? (work: SpectraArtifact) => run.current.onArchive?.(work) : undefined,
      onDirtyChange: (id: string, value: boolean) => run.current.onDirtyChange(id, value),
      onContinueThread: has.includes("c") ? (threadId: string, title: string) => run.current.onContinueThread?.(threadId, title) : undefined,
      onOpenThread: has.includes("o") ? (thread: { id: string; title: string }) => run.current.onOpenThread?.(thread) : undefined,
      executeApplicationCommand: has.includes("x")
        ? (((...args: Parameters<ApplicationCommandDispatcher>) => run.current.executeApplicationCommand!(...args)) as ApplicationCommandDispatcher)
        : undefined,
    }),
    [artifact._id, has, run],
  );
  return (
    <ArtifactStudio
      mode="tab"
      compact={false}
      artifact={artifact}
      artifacts={allArtifacts}
      tabs={[]}
      dirtyIds={dirty}
      busy={busy}
      sourceLabel={sourceLabel}
      onClose={stable.onClose}
      onExpand={noop}
      onActivateTab={noop}
      onCloseTab={stable.onCloseTab}
      onArchive={stable.onArchive}
      onDirtyChange={stable.onDirtyChange}
      onContinueThread={stable.onContinueThread}
      onOpenThread={stable.onOpenThread}
      continuedThreadId={continuedThreadId}
      executeApplicationCommand={stable.executeApplicationCommand}
    />
  );
});
const noop = () => undefined;

type Snap = { kind: "edge"; side: SnapSide } | { kind: "tile"; targetId: string; zone: SnapSide | "center" };
type Box = { left: number; top: number; width: number; height: number };

/** How near an edge of the whole surface a tile has to be to take that half of everything. */
const SURFACE_EDGE = 28;

function sameSnap(a: Snap | null, b: Snap | null) {
  if (!a || !b) return a === b;
  if (a.kind === "edge" || b.kind === "edge") return a.kind === b.kind && (a as { side: SnapSide }).side === (b as { side: SnapSide }).side;
  return a.targetId === b.targetId && a.zone === b.zone;
}

/** Where a dragged tile will land, drawn before it does. */
function SnapPreview({ box, swap }: { box: Box | null; swap: boolean }) {
  if (!box) return null;
  return (
    <div aria-hidden className="tile-snap-preview" data-swap={swap || undefined} style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
      {swap ? <span className="tile-snap-label">Trade places</span> : null}
    </div>
  );
}

/**
 * The layouts a tile can be put in, as a desktop offers them on its maximize
 * button: a picture of each, and a click on a slot puts this tile there while
 * the others fill the rest in their order. Opens on hover or a click.
 */
function SnapLayouts({ title, layouts, onPick }: { title: string; layouts: SnapLayout[]; onPick: (layoutId: string, slot: number) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const hoverRef = useRef<number | null>(null);
  const clearHover = () => {
    if (hoverRef.current !== null) window.clearTimeout(hoverRef.current);
    hoverRef.current = null;
  };
  useEffect(() => clearHover, []);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <span
      ref={rootRef}
      className="relative flex"
      onPointerEnter={() => {
        clearHover();
        hoverRef.current = window.setTimeout(() => setOpen(true), 280);
      }}
      onPointerLeave={() => {
        clearHover();
        hoverRef.current = window.setTimeout(() => setOpen(false), 220);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        className="tile-layouts-button"
        aria-label={`Snap layouts for ${title}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <LayoutGrid className="h-3.5 w-3.5" />
      </button>
      {open ? (
        <span className="tile-layouts" role="group" aria-label={`Put ${title} in a layout`}>
          {layouts.map((layout) => (
            <span key={layout.id} className="tile-layout" title={layout.label}>
              {layout.boxes.map((box, slot) => (
                <button
                  key={slot}
                  type="button"
                  className="tile-layout-slot"
                  aria-label={`${layout.label}: put ${title} in place ${slot + 1} of ${layout.slots}`}
                  style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
                  onClick={() => {
                    onPick(layout.id, slot);
                    setOpen(false);
                  }}
                />
              ))}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  );
}

/** The works that can join the set, found by name; Escape or a click away closes it. */
function AddWorkPicker({
  artifacts,
  onPick,
  onClose,
}: {
  artifacts: SpectraArtifact[];
  onPick: (artifactId: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!rootRef.current?.parentElement?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose]);
  const meaning = useMeaningHits(query, ["artifact"]);
  const found = query.trim()
    ? mergeMeaningMatches({
        literal: artifacts.filter((artifact) => matchesAllWords(`${artifact.title} ${artifact.summary ?? ""}`, query)),
        hits: meaning.hits,
        known: artifacts,
        idOf: (artifact) => artifact._id,
      })
    : artifacts;
  return (
    <div
      ref={rootRef}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
      className="absolute right-0 top-[calc(100%+7px)] z-dropdown flex max-h-[340px] w-[280px] flex-col overflow-hidden rounded-card border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-hover"
    >
      <input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && found[0]) onPick(found[0]._id);
        }}
        placeholder="Find an artifact to add"
        aria-label="Find an artifact to add"
        className="h-10 shrink-0 border-b border-[var(--border-subtle)] bg-transparent px-3 text-ui text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {found.map((artifact) => (
          <button
            key={artifact._id}
            type="button"
            onClick={() => onPick(artifact._id)}
            className="flex w-full items-center gap-2 rounded-control px-2.5 py-2 text-left transition hover:bg-[var(--bg-hover)]"
          >
            <span className="min-w-0 flex-1 truncate text-ui text-[var(--text-primary)]">{artifact.title}</span>
            <span className="text-micro text-[var(--text-tertiary)]">{presentArtifact(artifact).label}</span>
          </button>
        ))}
        {found.length === 0 ? (
          <p className="px-2.5 py-3 text-caption text-[var(--text-tertiary)]">
            {artifacts.length ? "No artifact by that name." : "Every artifact is already here."}
          </p>
        ) : null}
      </div>
    </div>
  );
}
