"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/*
 * A side panel's edge you can drag, the same everywhere (the sidebar's own
 * handle is the model): drag to resize, double-click to put it back, arrow
 * keys for the keyboard. The width is a CSS variable on `target`, so the
 * panel's own CSS decides how it is used, and it is kept in localStorage.
 */

type Props = {
  /** The element that carries the width variable (usually the panels' shared frame). */
  target: RefObject<HTMLElement | null>;
  /** The variable set on `target`, like "--mail-list-width". */
  variable: string;
  storageKey: string;
  min: number;
  max: number;
  /** The width when nothing was chosen; double-click comes back here. */
  initial: number;
  /** Which edge of the panel the handle sits on: dragging away from the panel widens it. */
  edge?: "right" | "left";
  label: string;
  className?: string;
  /** Others read the variable too (the island does): putting it back sets the initial width rather than removing it. */
  alwaysSet?: boolean;
};

function remembered(storageKey: string, min: number, max: number) {
  try {
    const saved = Number(window.localStorage.getItem(storageKey));
    return saved >= min && saved <= max ? saved : null;
  } catch {
    return null;
  }
}

export function PanelResizer({ target, variable, storageKey, min, max, initial, edge = "right", label, className, alwaysSet }: Props) {
  const [width, setWidth] = useState(initial);
  const widthRef = useRef(initial);
  const clamp = (value: number) => Math.round(Math.min(max, Math.max(min, value)));
  const apply = (value: number | null) => {
    if (value === null) target.current?.style.removeProperty(variable);
    else target.current?.style.setProperty(variable, `${value}px`);
  };

  useLayoutEffect(() => {
    const saved = remembered(storageKey, min, max);
    if (saved === null) return;
    widthRef.current = saved;
    setWidth(saved);
    apply(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const commit = (next: number | null) => {
    const value = next === null ? initial : clamp(next);
    widthRef.current = value;
    setWidth(value);
    apply(next === null && !alwaysSet ? null : value);
    try {
      if (next === null) window.localStorage.removeItem(storageKey);
      else window.localStorage.setItem(storageKey, String(value));
    } catch {}
    window.dispatchEvent(new Event("resize"));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      data-edge={edge}
      className={className ? `panel-resizer ${className}` : "panel-resizer"}
      onDoubleClick={() => commit(null)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const grow = (event.key === "ArrowRight") === (edge === "right");
        commit(widthRef.current + (grow ? 16 : -16));
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const handle = event.currentTarget;
        handle.setPointerCapture(event.pointerId);
        const startX = event.clientX;
        const startWidth = widthRef.current;
        const root = document.documentElement;
        root.dataset.panelResizing = "";
        document.body.style.cursor = "ew-resize";
        document.body.style.userSelect = "none";
        let latest = startWidth;
        const move = (next: PointerEvent) => {
          const delta = next.clientX - startX;
          latest = clamp(startWidth + (edge === "right" ? delta : -delta));
          apply(latest);
        };
        const end = () => {
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", end);
          handle.removeEventListener("pointercancel", end);
          delete root.dataset.panelResizing;
          document.body.style.cursor = "";
          document.body.style.userSelect = "";
          commit(latest);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", end);
        handle.addEventListener("pointercancel", end);
      }}
    />
  );
}
