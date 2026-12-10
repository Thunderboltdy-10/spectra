"use client";

import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { SideAccount } from "../connections/side-account";
import type { PaneTab } from "./pane-model";
import { usePanes } from "./pane-store";
import { TAB_MIME, closePaneTab, dropIndexAt, land } from "./pane-drop";
import { PaneTabChip, useRunningThreads } from "./main-tab-row";
import { carryWorkBeside } from "../components/page-sides";
import { threadHref } from "../chat/home-routes";
import { useSpectraRouter } from "../hooks/use-spectra-router";

/*
 * Side's row of tabs (01): the threads open beside, shown only while a thread
 * is in front. An artifact or a page beside brings its own header instead.
 * It is the same row as the Library's: each tab carries its own "open as a
 * page" and close; the button at the row's end puts the whole Side away
 * (its tabs kept) and the page's top corner brings it back. Closing the last
 * thread closes the panel. A drag over the Side opens a gap in this row; a
 * drop anywhere on the Side's open middle lands at the end.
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

export function SideTabRow({ showing: shown }: { showing?: boolean } = {}) {
  const { side, sideActive, drag, over } = usePanes();
  const router = useSpectraRouter();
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
  const threads = side.filter((tab) => tab.kind === "thread");
  const showing = shown ?? side.find((tab) => tab.id === sideActive)?.kind === "thread";
  const frontThread = threads.some((tab) => tab.id === sideActive) ? sideActive : threads.at(-1)?.id;
  return (
    <div className="pane-row pane-row--side" hidden={!showing} data-dropping={drag ? "" : undefined} data-over={gap !== null || undefined}>
      <div ref={rowRef} className="pane-row-tabs" data-pane-row role="tablist" aria-label="Threads beside the page">
        {threads.map((tab) => (
          <PaneTabChip
            key={tab.id}
            pane="side"
            tab={tab}
            active={tab.id === frontThread}
            working={tab.kind === "thread" && running.has(tab.ref)}
            style={{ order: side.indexOf(tab) * 2 }}
            onActivate={() => usePanes.getState().activate("side", tab.id)}
            onClose={() => closePaneTab("side", tab.id)}
            onExpand={() => {
              carryWorkBeside();
              closePaneTab("side", tab.id);
              router.push(threadHref(tab.ref));
            }}
          />
        ))}
        {gap !== null ? <span aria-hidden className="pane-gap" style={{ order: gap * 2 - 1 }} /> : null}
      </div>
      <IconButton icon="sidePanel" label="Put the threads away" size="compact" tooltipSide="bottom" className="pane-side-tuck" onClick={() => usePanes.getState().tuckSide(true)} />
    </div>
  );
}

/** A page that sits beside: an account from Connections, for now. It has a header of its own. */
export function SidePagePanel({ tab, width }: { tab: PaneTab; width: number; onWidthChange: (width: number) => void }) {
  const [, kind, id] = tab.ref.split(":");
  return (
    <section className="pane-side-page" style={{ width: Math.max(380, Math.min(width, 560)) } as CSSProperties} aria-label={tab.title}>
      <header className="pane-side-page-head">
        <Icon name={tab.glyph} size={14} />
        <span className="pane-side-page-title">{tab.title}</span>
        <IconButton
          icon="openFull"
          label="Open full size"
          size="compact"
          tooltipSide="bottom"
          onClick={() => {
            const { kind: what, ref, href, title, glyph } = tab;
            land({ seed: { kind: what, ref, href, title, glyph }, from: { pane: "side", id: tab.id } }, { pane: "main", index: usePanes.getState().main.length });
          }}
        />
        <IconButton icon="close" label="Close" size="compact" tooltipSide="bottom" onClick={() => closePaneTab("side", tab.id)} />
      </header>
      <div className="pane-side-page-body">{kind === "account" && id ? <SideAccount connectionId={id} onClose={() => closePaneTab("side", tab.id)} /> : null}</div>
    </section>
  );
}

/**
 * While something is dragged and no Side is open, the right edge offers one:
 * a soft column that says where the drop goes.
 */
export function SideDropZone() {
  const drag = usePanes((state) => state.drag);
  const over = usePanes((state) => state.over);
  const [sideOpen, setSideOpen] = useState(true);
  useEffect(() => {
    if (drag) setSideOpen(Boolean(document.querySelector("[data-pane='side']")));
  }, [drag]);
  const rowRef = useRef<HTMLDivElement>(null);
  const drop = useSideDrop(rowRef);
  if (!drag || sideOpen) return null;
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
