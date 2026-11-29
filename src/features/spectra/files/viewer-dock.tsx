"use client";

import type { ReactNode } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { MAX_ZOOM, MIN_ZOOM, zoomLabel } from "./viewer-math";

/*
 * The controls that float over a PDF or a picture: one pill at the bottom of
 * the view, out of the way of what is being read. Each viewer fills it with
 * its own controls; the zoom group is the same in both.
 */

export function ViewerDock({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="viewer-dock" role="toolbar" aria-label={label}>
      {children}
    </div>
  );
}

export function DockGap() {
  return <span className="viewer-dock-gap" aria-hidden="true" />;
}

/** Zoom out, the zoom (pressing it fits the view again), zoom in. */
export function ZoomGroup({ zoom, fitted, onZoom, onFit }: { zoom: number; fitted: boolean; onZoom: (direction: 1 | -1) => void; onFit: () => void }) {
  return (
    <>
      <IconButton icon="zoomOut" label="Zoom out" shortcut="-" size="compact" disabled={zoom <= MIN_ZOOM + 0.001} onClick={() => onZoom(-1)} />
      <button
        type="button"
        className="viewer-dock-zoom"
        data-fitted={fitted || undefined}
        aria-label={fitted ? `Zoom ${zoomLabel(zoom)}, fitted` : `Zoom ${zoomLabel(zoom)}. Fit to the view`}
        title={fitted ? undefined : "Fit to the view (0)"}
        onClick={onFit}
      >
        <span key={zoomLabel(zoom)} className="viewer-dock-zoom-value">{zoomLabel(zoom)}</span>
      </button>
      <IconButton icon="zoomIn" label="Zoom in" shortcut="+" size="compact" disabled={zoom >= MAX_ZOOM - 0.001} onClick={() => onZoom(1)} />
    </>
  );
}

/**
 * Whether a key press belongs to this viewer: focus is inside it, on a panel
 * that holds it, inside the dialog it sits in, or nowhere.
 */
export function viewerOwnsKeys(root: HTMLElement | null) {
  if (!root) return false;
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  if (root.contains(active) || active.contains(root)) return true;
  const dialog = root.closest("[role='dialog']");
  return Boolean(dialog?.contains(active));
}

/** A click inside the viewer gives it the keys, unless it lands on a control or a field. */
export function takeKeys(event: { target: EventTarget; currentTarget: HTMLElement }) {
  const target = event.target;
  if (target instanceof Element && target.closest("button, input, textarea, select, a, [contenteditable='true']")) return;
  event.currentTarget.focus({ preventScroll: true });
}

/** True when the key was typed into a field, where viewer shortcuts must not fire. */
export function typingInField(event: KeyboardEvent) {
  const target = event.target;
  return target instanceof Element && Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}
