"use client";

import { useEffect, useRef } from "react";
import { toast } from "@/components/ui/toast";
import { addToTray, trayHolds, trayItemOf, useTray } from "../tray/tray-store";
import { folderSpring } from "./folder-spring";
import { useFolderOf } from "./new-folder";
import { useShelfSelection } from "./shelf-selection";
import { treeFailureMessage, useTreeActions } from "./tree-client";
import { useWorkUnitActions } from "../work-units/use-work-units";
import { placeNameOnPage, undoMove } from "./workspace-transfer";
import { useWorkspaceFrom } from "./make-workspace";
import { dropOnOpenPage, openPageDropAt, showOpenPageDrop, type OpenPageDrop } from "./open-page-drop";

/*
 * Dragging cards on a shelf (LIBRARY.md, "Folders"). The card itself follows
 * the hand. Let go on another card, the two go into a new folder; let go on a
 * workspace, a folder or a step of the path, it moves there; let go on the page
 * open beside the Library, it is shown in it or beside it; let go anywhere
 * else, nothing happens, unless a folder opened under the hand on the way:
 * then its own page takes it. Let go on "New workspace", it becomes one. A picked card brings everything picked along,
 * and the tray takes what is let go on it. Pointer events, like the rest of the organiser's
 * dragging (organizer-drag.ts), so every frame is ordinary DOM.
 */

const START_THRESHOLD = 6;

/** Picks something up. `placesOnly`: a folder or a loose row only goes into places, never onto a card. */
export type ShelfGather = (event: React.PointerEvent<HTMLElement>, nodeId: string, placesOnly?: boolean) => void;

export function useShelfGather(): ShelfGather {
  const shelf = useShelfSelection();
  const moveInto = useShelfMoveInto();
  const folderOf = useFolderOf();
  const { add: join } = useWorkUnitActions();
  const workspaceFrom = useWorkspaceFrom();
  const drop = useRef({ moveInto, folderOf, join, workspaceFrom });
  useEffect(() => {
    drop.current = { moveInto, folderOf, join, workspaceFrom };
  });

  return function beginGather(event, nodeId, placesOnly = false) {
    if (event.button !== 0 || event.pointerType === "touch") return;
    if ((event.target as HTMLElement).closest("input")) return;
    const item = event.currentTarget.closest<HTMLElement>("[data-shelf-item],[data-shelf-drag]") ?? event.currentTarget;
    const node = shelf?.known.get(nodeId);
    const held = useTray.getState().items;
    const carried = node && trayHolds(held)(node) ? [...new Set([nodeId, ...held.flatMap((item) => (item.nodeId ? [item.nodeId] : []))])] : [nodeId];
    const targets = placesOnly || (carried.length > 1 && held.some((item) => item.kind !== "artifact")) ? "[data-tray-drop],[data-work-unit-drop],[data-workspace-drop],[data-shelf-place]" : "[data-tray-drop],[data-work-unit-drop],[data-workspace-drop],[data-shelf-item],[data-shelf-place]";
    const works = [
      ...new Map(
        [node, ...(carried.length > 1 ? held : [])].flatMap((each) => {
          const item = each && ("key" in each ? each : trayItemOf(each));
          return item?.kind === "artifact" ? [[item.id, { id: item.id, title: item.title, ...(item.type ? { type: item.type } : {}) }] as const] : [];
        }),
      ).values(),
    ];
    // A page shows artifacts: with a folder or a thread among them, it takes none.
    const forPage = works.length === carried.length ? works.map((work) => work.id) : [];
    const spring = folderSpring();
    const start = { x: event.clientX, y: event.clientY };
    let dragging = false;
    let over: HTMLElement | null = null;
    let onPage: { drop: OpenPageDrop; at: { x: number; y: number } } | null = null;
    let ghost: HTMLElement | null = null;

    const move = (moved: PointerEvent) => {
      const dx = moved.clientX - start.x;
      const dy = moved.clientY - start.y;
      if (!dragging) {
        if (Math.hypot(dx, dy) < START_THRESHOLD) return;
        dragging = true;
        ghost = liftGhost(item, start, carried.length);
        useTray.setState({ dragging: true });
        item.dataset.gatherSource = "true";
        document.documentElement.dataset.shelfGathering = "true";
      }
      if (ghost) ghost.style.translate = `${dx}px ${dy}px`;
      const under = document
        .elementsFromPoint(moved.clientX, moved.clientY)
        .map((element) => element.closest<HTMLElement>(targets))
        .find((element) => element && element !== item && !item.contains(element) && !element.contains(item)) ??
        (spring.opened() ? document.elementFromPoint(moved.clientX, moved.clientY)?.closest<HTMLElement>("[data-shelf-here]") : null) ??
        null;
      spring.rest(under?.dataset.shelfPlace && !carried.includes(under.dataset.shelfPlace) ? under : null);
      if (under !== over) {
        over?.removeAttribute("data-gather-over");
        under?.setAttribute("data-gather-over", "true");
        over = under;
      }
      const at = { x: moved.clientX, y: moved.clientY };
      const drop = under ? null : openPageDropAt(document.elementFromPoint(at.x, at.y), at.x, at.y, forPage);
      onPage = drop && { drop, at };
      showOpenPageDrop(drop);
    };

    // A press on a card is never the start of selecting text.
    const noSelection = (event: Event) => event.preventDefault();

    const finish = (cancelled: boolean) => {
      document.removeEventListener("selectstart", noSelection);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape, true);
      over?.removeAttribute("data-gather-over");
      spring.stop();
      showOpenPageDrop(null);
      if (dragging) useTray.setState({ dragging: false });
      ghost?.remove();
      ghost = null;
      delete item.dataset.gatherSource;
      delete document.documentElement.dataset.shelfGathering;
      if (!dragging) return;
      // The press that ended the drag is not also a click on the card.
      const swallow = (click: MouseEvent) => {
        click.stopPropagation();
        click.preventDefault();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      if (cancelled) return;
      if (over?.hasAttribute("data-tray-drop")) {
        if (node) addToTray([trayItemOf(node)]);
        return;
      }
      const unitId = over?.dataset.workUnitDrop;
      if (unitId) {
        void drop.current.join({ id: unitId, title: over?.dataset.workUnitName ?? "" }, works);
        return;
      }
      if (onPage) {
        dropOnOpenPage(onPage.drop, works, onPage.at);
        return;
      }
      if (over?.dataset.workspaceDrop !== undefined) {
        void drop.current.workspaceFrom(carried);
        return;
      }
      const placeId = over?.dataset.shelfPlace ?? over?.dataset.shelfHere;
      const ontoId = over?.dataset.shelfItem;
      if (placeId) drop.current.moveInto(carried, placeId);
      // The card dropped on comes first: the folder is made where it lives.
      else if (ontoId) void drop.current.folderOf([...new Set([ontoId, ...carried])]);
    };
    const up = () => finish(false);
    const cancel = () => finish(true);
    const escape = (key: KeyboardEvent) => {
      if (key.key !== "Escape" || !dragging) return;
      key.preventDefault();
      key.stopPropagation();
      finish(true);
    };

    document.addEventListener("selectstart", noSelection);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape, true);
  };
}

/**
 * A copy of the card that follows the hand above everything, so the shelf's
 * scrolling edge never clips it. It sits in a twin of the card's list, so
 * the card keeps its look; the card itself stays put, faded.
 */
function liftGhost(item: HTMLElement, hand: { x: number; y: number }, count: number) {
  const box = item.getBoundingClientRect();
  const parent = item.parentElement;
  const holder = document.createElement(parent?.tagName === "UL" || parent?.tagName === "OL" ? parent.tagName : "div");
  if (parent) holder.className = parent.className;
  holder.setAttribute("aria-hidden", "true");
  holder.dataset.shelfGhost = "";
  if (count > 1) holder.dataset.carrying = String(count);
  Object.assign(holder.style, {
    position: "fixed",
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    margin: "0",
    padding: "0",
    display: "block",
    listStyle: "none",
    pointerEvents: "none",
    zIndex: "var(--z-dropdown, 1000)",
    transformOrigin: "0 0",
    transition: matchMedia("(prefers-reduced-motion: reduce)").matches ? "none" : "left 140ms ease, top 140ms ease, scale 140ms ease",
  });
  const copy = item.cloneNode(true) as HTMLElement;
  copy.dataset.gathering = "true";
  copy.style.width = `${box.width}px`;
  copy.style.height = `${box.height}px`;
  copy.style.margin = "0";
  holder.append(copy);
  document.body.append(holder);
  // It shrinks and hangs just below the hand, so the place under the hand stays in sight.
  requestAnimationFrame(() => {
    holder.style.left = `${hand.x + 14}px`;
    holder.style.top = `${hand.y + 14}px`;
    holder.style.scale = box.width > 360 ? "0.45" : "0.6";
  });
  return holder;
}

/**
 * Files what was dragged on a shelf into the workspace, folder or breadcrumb
 * it was let go on.
 */
function useShelfMoveInto() {
  const actions = useTreeActions();
  return (carried: readonly string[], placeId: string) => {
    const nodeIds = carried.filter((id) => id !== placeId);
    if (!nodeIds.length) return;
    const before = placeNameOnPage(placeId);
    actions
      .move(nodeIds, placeId === "root" ? null : placeId)
      .then((result) => {
        // A folder opened under the drag may still have been unread when it was let go.
        const name = before ?? placeNameOnPage(placeId);
        toast.success(`Moved${nodeIds.length > 1 ? ` ${nodeIds.length} items` : ""}${name ? ` to ${name}` : ""}.`, { action: undoMove(actions, result.previous) });
      })
      .catch((error) => toast.error(treeFailureMessage(error, "That move did not go through.")));
  };
}
