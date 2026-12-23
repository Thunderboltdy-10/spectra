"use client";

import { useLayoutEffect, useState } from "react";
import { spectraBus } from "../events";
import { nearestSnapSide, type SnapSide } from "../workbench/layout/split-tree";
import { TAB_MIME } from "./pane-drop";
import { usePanes } from "./pane-store";

/*
 * An artifact's tab dragged onto the one on screen: the two open side by side,
 * the dragged one on the half nearest the pointer. Over works already side by
 * side it joins them there. A sheet over the work takes the drag, so an editor
 * or a frame underneath cannot swallow it.
 */

type Box = { left: number; top: number; width: number; height: number };
type Host = { id: string; box: Box };
type Spot = { host: Host; side: SnapSide };

const boxOf = (element: Element): Box => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
};
const seen = (box: Box) => box.width > 80 && box.height > 80;

/** The artifacts in front of the person that another can open beside. */
export function tileHosts(moving: string): Host[] {
  const main = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((element) => !element.closest("[data-pane='side'], [inert]"));
  const tiles = main("[data-tile-id]").map((element) => ({ id: element.dataset.tileId!, box: boxOf(element) }));
  const hosts = tiles.some((tile) => seen(tile.box))
    ? tiles
    : main("[data-studio-mode='tab'][data-artifact-id]").map((element) => ({ id: element.dataset.artifactId!, box: boxOf(element) }));
  if (hosts.some((host) => host.id === moving)) return [];
  return hosts.filter((host) => seen(host.box));
}

export function spotIn(hosts: readonly Host[], x: number, y: number): Spot | null {
  const host = hosts.find(({ box }) => x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height);
  return host ? { host, side: nearestSnapSide(x, y, host.box) } : null;
}

const half = ({ host: { box }, side }: Spot): Box => ({
  left: box.left + (side === "right" ? box.width / 2 : 0),
  top: box.top + (side === "bottom" ? box.height / 2 : 0),
  width: side === "left" || side === "right" ? box.width / 2 : box.width,
  height: side === "top" || side === "bottom" ? box.height / 2 : box.height,
});

export function TileDropLayer() {
  const seed = usePanes((state) => (state.drag?.seed.kind === "artifact" ? state.drag.seed : null));
  const [hosts, setHosts] = useState<Host[]>([]);
  const [spot, setSpot] = useState<Spot | null>(null);
  useLayoutEffect(() => {
    setSpot(null);
    setHosts(seed ? tileHosts(seed.ref) : []);
  }, [seed]);
  if (!seed || !hosts.length) return null;
  const left = Math.min(...hosts.map(({ box }) => box.left));
  const top = Math.min(...hosts.map(({ box }) => box.top));
  const right = Math.max(...hosts.map(({ box }) => box.left + box.width));
  const bottom = Math.max(...hosts.map(({ box }) => box.top + box.height));
  const preview = spot ? half(spot) : null;
  return (
    <div
      className="tile-drop-sheet"
      style={{ left, top, width: right - left, height: bottom - top }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(TAB_MIME)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        usePanes.getState().setOver(null);
        const next = spotIn(hosts, event.clientX, event.clientY);
        setSpot((current) => (current?.host.id === next?.host.id && current?.side === next?.side ? current : next));
      }}
      onDragLeave={() => setSpot(null)}
      onDrop={(event) => {
        const landed = spotIn(hosts, event.clientX, event.clientY);
        if (!landed) return;
        event.preventDefault();
        event.stopPropagation();
        spectraBus.emit("work.tileBeside", { besideId: landed.host.id, side: landed.side, works: [{ id: seed.ref, title: seed.title }] });
        usePanes.getState().setDrag(null);
      }}
    >
      {preview ? (
        <div aria-hidden className="tile-snap-preview" style={{ left: preview.left - left, top: preview.top - top, width: preview.width, height: preview.height }}>
          <span className="tile-snap-label">Open side by side</span>
        </div>
      ) : null}
    </div>
  );
}
