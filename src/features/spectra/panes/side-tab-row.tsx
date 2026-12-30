"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { spectraBus } from "../events";
import { SideAccount } from "../connections/side-account";
import { frontBeside, tabsBeside, type PaneTab } from "./pane-model";
import { usePhone } from "../shell/phone";
import { usePanes } from "./pane-store";
import { TAB_MIME, closePaneTab, dropIndexAt, expandBeside, land, showBeside } from "./pane-drop";
import { PaneTabChip, useRunningThreads } from "./main-tab-row";
import { useLayoutProfile } from "../shell/layout-profile";
import { tileHosts } from "./tile-drop";

/*
 * The second row of tabs (01): everything open beside the page, whatever it
 * is, one in front. It reads quieter than the main row, so the two are never
 * mistaken for each other. Each tab carries full screen (it moves to the main
 * row, as dragging it there does) and close; the button in the page's top
 * corner puts the whole Side away (its tabs kept) and brings it back. Closing the last tab closes the panel. A drag over the Side opens a
 * gap in this row; a drop on the Side's open middle lands at the end.
 */

function useSideDrop(rowRef: React.RefObject<HTMLDivElement | null>) {
  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (!usePanes.getState().drag && !event.dataTransfer.types.includes(TAB_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const state = usePanes.getState();
    const onRow = rowRef.current?.contains(event.target as Node);
    state.setOver({ pane: "side", index: onRow && rowRef.current ? dropIndexAt(rowRef.current, event.clientX) : state.side.length });
  };
  const onDrop = (event: DragEvent<HTMLElement>) => {
    const state = usePanes.getState();
    if (!state.drag) return;
    event.preventDefault();
    land(state.drag, state.over?.pane === "side" ? state.over : { pane: "side", index: state.side.length });
    state.setDrag(null);
  };
  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) usePanes.getState().setOver(null);
  };
  return { onDragOver, onDrop, onDragLeave };
}

export function SideTabRow() {
  const { side, sideActive, page, drag, over } = usePanes();
  const rowRef = useRef<HTMLDivElement>(null);
  const running = useRunningThreads();
  const drop = useSideDrop(rowRef);

  // The whole Side takes drops, not only its row.
  useEffect(() => {
    const host = rowRef.current?.closest<HTMLElement>("[data-pane='side']");
    if (!host) return;
    const over = (event: Event) => drop.onDragOver(event as unknown as DragEvent<HTMLElement>);
    const dropped = (event: Event) => drop.onDrop(event as unknown as DragEvent<HTMLElement>);
    const left = (event: Event) => drop.onDragLeave(event as unknown as DragEvent<HTMLElement>);
    host.addEventListener("dragover", over);
    host.addEventListener("drop", dropped);
    host.addEventListener("dragleave", left);
    return () => {
      host.removeEventListener("dragover", over);
      host.removeEventListener("drop", dropped);
      host.removeEventListener("dragleave", left);
    };
  });

  const gap = over?.pane === "side" ? over.index : null;
  const front = frontBeside({ side, sideActive }, page);

  // The wheel runs the row along, as it does on the island's.
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX) || row.scrollWidth <= row.clientWidth) return;
      event.preventDefault();
      row.scrollLeft += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 32 : event.deltaY;
    };
    row.addEventListener("wheel", wheel, { passive: false });
    return () => row.removeEventListener("wheel", wheel);
  }, []);
  // The tab in front is in sight, however many there are, also once the row has its real width: it is drawn before the panel stands.
  const frontId = front?.id;
  useEffect(() => {
    const row = rowRef.current;
    const tab = frontId ? [...(row?.querySelectorAll<HTMLElement>("[data-pane-tab]") ?? [])].find((each) => each.dataset.paneTab === frontId) : null;
    if (!row || !tab) return;
    const show = () => {
      const [box, own] = [row.getBoundingClientRect(), tab.getBoundingClientRect()];
      if (own.left < box.left) row.scrollLeft += own.left - box.left - 6;
      else if (own.right > box.right) row.scrollLeft += own.right - box.right + 6;
    };
    show();
    if (typeof ResizeObserver === "undefined") return;
    const sized = new ResizeObserver(show);
    sized.observe(row);
    sized.observe(tab);
    return () => sized.disconnect();
  }, [frontId, side.length]);
  return (
    <div className="pane-row pane-row--side" data-dropping={drag ? "" : undefined} data-over={gap !== null || undefined}>
      <div ref={rowRef} className="pane-row-tabs" data-pane-row role="tablist" aria-label="Open beside the page">
        {tabsBeside(side, page).map((tab) => (
          <PaneTabChip
            key={tab.id}
            pane="side"
            tab={tab}
            active={tab.id === front?.id}
            working={tab.kind === "thread" && running.has(tab.ref)}
            style={{ order: side.indexOf(tab) * 2 }}
            onActivate={() => tab.id !== front?.id && showBeside(tab)}
            onClose={() => closePaneTab("side", tab.id)}
            onExpand={() => expandBeside(tab)}
          />
        ))}
        {gap !== null ? <span aria-hidden className="pane-gap" style={{ order: gap * 2 - 1 }} /> : null}
      </div>
    </div>
  );
}

/** Shows and puts away what is open beside, from the page's top corner whatever the page and however the Side is drawn. */
export function SideToggle() {
  const { side, sideActive, sideTucked, page } = usePanes();
  const phone = usePhone();
  const tabs = tabsBeside(side, page);
  const front = frontBeside({ side, sideActive }, page);
  // A phone shows one thing at a time: there is no beside.
  const shown = tabs.length > 0 && !phone;
  const open = Boolean(front) && !sideTucked;
  useLayoutEffect(() => {
    if (!shown) return;
    // "corner": nothing stands beside, so the button lies over the page's own top corner.
    document.documentElement.setAttribute("data-side-toggle", open ? "" : "corner");
    return () => document.documentElement.removeAttribute("data-side-toggle");
  }, [shown, open]);
  if (!shown) return null;
  return (
    <IconButton
      icon="sidePanel"
      label={open ? "Hide what is open beside" : "Show what is open beside"}
      size="compact"
      tooltipSide="bottom"
      aria-expanded={open}
      className="pane-side-toggle"
      onClick={() => {
        if (open) return usePanes.getState().tuckSide(true);
        const tab = front ?? tabs.at(-1)!;
        showBeside(tab);
        // The island comes up to reply to a thread, without changing how it rests.
        if (tab.kind === "thread") spectraBus.emit("island.compose", { thread: { threadId: tab.ref, title: tab.title } });
      }}
    />
  );
}

/** A page that sits beside: an account from Connections, for now. */
export function SidePagePanel({ tab, width }: { tab: PaneTab; width: number; onWidthChange: (width: number, fitted?: boolean) => void }) {
  const [, kind, id] = tab.ref.split(":");
  return (
    <section className="pane-side-page" style={{ width } as CSSProperties} aria-label={tab.title}>
      <div className="pane-side-page-body">{kind === "account" && id ? <SideAccount connectionId={id} onClose={() => closePaneTab("side", tab.id)} /> : null}</div>
    </section>
  );
}

/**
 * While something is dragged and no Side is open, the right edge offers one:
 * a soft column that says where the drop goes.
 */
/** Where this page has no Side, or the artifact on screen takes the drag itself (TileDropLayer), there is no zone. */
export function SideDropZone() {
  const hasSide = useLayoutProfile().rail === "side";
  const drag = usePanes((state) => state.drag);
  const over = usePanes((state) => state.over);
  const [sideOpen, setSideOpen] = useState(true);
  useEffect(() => {
    if (drag) setSideOpen(Boolean(document.querySelector("[data-pane='side']")) || (drag.seed.kind === "artifact" && tileHosts(drag.seed.ref).length > 0));
  }, [drag]);
  const rowRef = useRef<HTMLDivElement>(null);
  const drop = useSideDrop(rowRef);
  if (!hasSide || !drag || sideOpen) return null;
  return (
    <div
      className="pane-side-zone"
      data-pane-drop="side"
      data-over={over?.pane === "side" || undefined}
      onDragOver={drop.onDragOver}
      onDrop={drop.onDrop}
      onDragLeave={drop.onDragLeave}
    >
      <div ref={rowRef} className="pane-side-zone-card">
        <Icon name="sidePanel" size={20} />
        <span>Open beside</span>
      </div>
    </div>
  );
}
