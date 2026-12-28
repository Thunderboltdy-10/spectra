"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";
import { Icon as UiIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { spectraBus } from "../events";
import { useTreeContainers, useTreePath, type TreeNode } from "./tree-client";
import { nodeIdentity } from "./node-identity";
import { WORKSPACE_DROP } from "./make-workspace";

/**
 * While something is being dragged, the places it can go rise in a strip
 * just above the island, so a folder or work can be let go on any of them
 * from wherever it is shown, a workspace's own shelf included, in the list
 * and on the overview alike. The way back comes first (the folders this one
 * sits in, nearest first), then the places at the top of the Library.
 *
 * Holding over a folder or workspace for a moment opens it in the strip: its
 * own folders take the places' room, with Back to go up one level. The strip
 * scrolls sideways with the wheel, and on its own while the hand rests near
 * either end.
 *
 * "New workspace" at the end makes one of what is let go on it: a folder turns
 * into it, anything else goes inside (make-workspace.ts).
 *
 * Each place is a drop target for both ways of dragging: the organiser's
 * (`data-drop-node`) and the shelf's (`data-shelf-place`). The strip follows
 * the hand itself (pointer position), so it works whichever of them is under
 * way.
 */

/** Holding this long over a place opens it in the strip. */
const OPEN_AFTER_MS = 650;
/** Holding this long over Back goes up a level. */
const BACK_AFTER_MS = 450;
/** Within this of either end, the strip scrolls towards it. */
const EDGE_PX = 56;
const EDGE_SPEED = 9;

type Level = { nodeId: string; name: string };

/** Within this of the screen's edge, letting go snaps the work there. */
const SNAP_EDGE_PX = 28;
type SnapSide = "left" | "right" | "top" | "bottom";

/** The work under the last press, so a drag that leaves the page knows what it carries. */
let pressedWork: { id: string; title: string } | null = null;
if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    (event) => {
      const source = (event.target as Element | null)?.closest?.<HTMLElement>("[data-work-source]");
      const id = source?.dataset.workSource;
      pressedWork = id ? { id, title: source.querySelector("[data-node-title]")?.textContent?.trim() || source.getAttribute("aria-label") || source.textContent?.trim().slice(0, 80) || "Artifact" } : null;
    },
    true,
  );
}

export function PlacesDock({
  dragging,
  overId,
  hereId,
}: {
  /** The organiser's own drag is under way. */
  dragging: boolean;
  /** The place the organiser's drag is over, to ring it. */
  overId?: string | null;
  /** The place being looked at, which needs no dock entry. */
  hereId?: string | null;
}) {
  const gathering = useShelfGathering();
  const shown = dragging || gathering;
  const [levels, setLevels] = useState<Level[]>([]);
  const browsing = levels.at(-1) ?? null;
  const top = useTreeContainers(null, shown && !browsing);
  const inside = useTreeContainers(browsing?.nodeId ?? null, shown && Boolean(browsing));
  const path = useTreePath(shown && hereId ? hereId : null);
  const listRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const [holding, setHolding] = useState<string | null>(null);
  const centre = useIslandCentre(shown);
  const snap = useEdgeSnap(shown);

  // Each drag starts at the top of the Library.
  useEffect(() => {
    if (!shown) setLevels([]);
  }, [shown]);

  // Following the hand: rest on a place to open it, on Back to go up, near an end to scroll.
  useEffect(() => {
    if (!shown) return;
    let timer = 0;
    let target: string | null = null;
    let frame = 0;
    let lean = 0;
    const roll = () => {
      const list = listRef.current;
      if (list && lean) list.scrollLeft += lean * EDGE_SPEED;
      frame = lean ? requestAnimationFrame(roll) : 0;
    };
    const move = (event: PointerEvent) => {
      const found = document
        .elementsFromPoint(event.clientX, event.clientY)
        .map((element) => element.closest<HTMLElement>("[data-dock-open],[data-dock-back]"))
        .find(Boolean) ?? null;
      const key = found ? (found.dataset.dockBack !== undefined ? "back" : found.dataset.dockOpen!) : null;
      if (key !== target) {
        target = key;
        window.clearTimeout(timer);
        setHolding(key);
        if (key === "back") timer = window.setTimeout(() => setLevels((current) => current.slice(0, -1)), BACK_AFTER_MS);
        else if (key && found) {
          const name = found.dataset.dockName ?? "";
          timer = window.setTimeout(() => {
            setLevels((current) => [...current, { nodeId: key, name }]);
            listRef.current?.scrollTo({ left: 0 });
          }, OPEN_AFTER_MS);
        }
      }
      const list = listRef.current?.getBoundingClientRect();
      const within = list && event.clientY >= list.top - 12 && event.clientY <= list.bottom + 12;
      const next = !within ? 0 : event.clientX < list.left + EDGE_PX ? -1 : event.clientX > list.right - EDGE_PX ? 1 : 0;
      if (next !== lean) {
        lean = next;
        if (lean && !frame) frame = requestAnimationFrame(roll);
      }
    };
    window.addEventListener("pointermove", move, true);
    return () => {
      window.removeEventListener("pointermove", move, true);
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      setHolding(null);
    };
  }, [shown]);

  if (!shown || typeof document === "undefined") return null;
  const route = browsing ? [] : [...(path?.ancestors ?? [])].reverse().filter((node) => node.isContainer);
  const routeIds = new Set(route.map((node) => node.nodeId));
  const places = (browsing ? inside.nodes : top.nodes).filter(
    (node) => node.nodeId !== hereId && !routeIds.has(node.nodeId) && node.workspace?.status !== "archived",
  );

  const place = (node: TreeNode, up = false) => {
    const identity = nodeIdentity(node);
    const Glyph = identity.icon;
    return (
      <span
        key={node.nodeId}
        className={cn("places-dock-place", overId === node.nodeId && "is-over", holding === node.nodeId && "is-holding")}
        data-drop-node={node.nodeId}
        data-drop-kind="container"
        data-shelf-place={node.nodeId}
        data-shelf-name={node.name}
        data-dock-open={node.nodeId}
        data-dock-name={node.name}
        data-up={up || undefined}
        title={up ? `Back up to ${node.name}` : `${node.name}. Hold to see inside`}
      >
        <span aria-hidden className="places-dock-glyph">
          {up ? <UiIcon name="arrowUp" size={14} /> : <Glyph className="size-4" style={{ color: identity.color }} strokeWidth={1.9} />}
        </span>
        <span className="min-w-0 truncate">{node.name}</span>
      </span>
    );
  };

  return createPortal(
    <>
    {snap ? <div aria-hidden className="edge-snap-preview" data-side={snap.side} data-panel={snap.panel || undefined} /> : null}
    <div
      ref={dockRef}
      className="places-dock"
      role="group"
      aria-label="Move to a place"
      style={(centre === null ? undefined : { "--dock-x": `${centre}px` }) as CSSProperties | undefined}
    >
      {browsing ? (
        <>
          <span className={cn("places-dock-back", holding === "back" && "is-holding")} data-dock-back title="Hold here to go back up a level" aria-label="Back up a level">
            <UiIcon name="chevronLeft" size={15} />
          </span>
          {/* The open folder itself takes what is let go on it. */}
          <span
            className={cn("places-dock-place places-dock-here", overId === browsing.nodeId && "is-over")}
            data-drop-node={browsing.nodeId}
            data-drop-kind="container"
            data-shelf-place={browsing.nodeId}
            data-shelf-name={browsing.name}
          >
            <span aria-hidden className="places-dock-glyph">
              <UiIcon name="folder" size={15} />
            </span>
            <span className="min-w-0 truncate">{browsing.name}</span>
          </span>
        </>
      ) : (
        <span className="places-dock-label">Move to</span>
      )}
      <div
        ref={listRef}
        className="places-dock-list"
        onWheel={(event) => {
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY;
        }}
      >
        {route.map((node) => place(node, true))}
        {route.length && places.length ? <span aria-hidden className="places-dock-rule" /> : null}
        {places.map((node) => place(node))}
        {browsing && !places.length && inside.status !== "LoadingFirstPage" ? (
          <span className="places-dock-empty">No folders inside</span>
        ) : null}
      </div>
      {browsing ? null : (
        <>
          <span aria-hidden className="places-dock-rule" />
          <span className="places-dock-place" {...WORKSPACE_DROP} title="Make it a workspace">
            <span aria-hidden className="places-dock-glyph">
              <UiIcon name="add" size={14} />
            </span>
            <span className="whitespace-nowrap">New workspace</span>
          </span>
        </>
      )}
    </div>
    </>,
    layerRoot(),
  );
}

/**
 * Snapping, as on a desktop: a work carried to the screen's edge opens there
 * when let go. The right edge opens it beside the page, in the Side; with a
 * work already open beside the page, any edge puts the two side by side,
 * this one on that edge. The drag itself is called off, so it does not also
 * file the work wherever the hand was.
 */
function useEdgeSnap(on: boolean) {
  const [snap, setSnap] = useState<{ side: SnapSide; panel: boolean } | null>(null);
  useEffect(() => {
    if (!on) return;
    const work = pressedWork;
    if (!work) return;
    let current: { side: SnapSide; panel: boolean } | null = null;
    const sideOf = (x: number, y: number): SnapSide | null => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (x >= width - SNAP_EDGE_PX) return "right";
      if (x <= SNAP_EDGE_PX) return "left";
      if (y <= SNAP_EDGE_PX) return "top";
      if (y >= height - SNAP_EDGE_PX) return "bottom";
      return null;
    };
    const host = () => document.querySelector<HTMLElement>("[data-snap-host]")?.dataset.snapHost ?? null;
    const move = (event: PointerEvent) => {
      const side = sideOf(event.clientX, event.clientY);
      const beside = host();
      // With nothing open beside the page, only the right edge has somewhere to put it.
      const next = !side || (!beside && side !== "right") || beside === work.id ? null : { side, panel: !beside };
      if (next?.side !== current?.side || next?.panel !== current?.panel) {
        current = next;
        setSnap(next);
      }
    };
    const up = () => {
      if (!current) return;
      const { side, panel } = current;
      current = null;
      setSnap(null);
      // Called off first: the drag's own let-go then has nothing to do.
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      const beside = host();
      if (panel || !beside) void spectraBus.command("work.open", { workId: work.id, surface: "panel" });
      else spectraBus.emit("work.tileBeside", { besideId: beside, side, works: [{ id: work.id, title: work.title }] });
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    return () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      setSnap(null);
    };
  }, [on]);
  return snap;
}

/** Where the island's middle is, so the strip stands over it wherever it is centred. */
function useIslandCentre(on: boolean) {
  const [x, setX] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!on) return;
    const bar = document.querySelector<HTMLElement>("[data-island] [data-island-bar], [data-island-dock]");
    if (!bar) return;
    const box = bar.getBoundingClientRect();
    setX(Math.round(box.left + box.width / 2));
  }, [on]);
  return x;
}

/** The shelf's card drag marks the page while it lasts (shelf-gather.ts). */
function useShelfGathering() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setOn(root.dataset.shelfGathering === "true");
    read();
    const watch = new MutationObserver(read);
    watch.observe(root, { attributes: true, attributeFilter: ["data-shelf-gathering"] });
    return () => watch.disconnect();
  }, []);
  return on;
}
