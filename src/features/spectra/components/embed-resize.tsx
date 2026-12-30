"use client";

import { useEffect, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { EmbedSize } from "../../../../shared/embed-sections";

/** Near enough to the room there is to mean all of it. */
const FULL_WITHIN = 14;
const STEP = 24;
const LEAST = { width: 160, height: 90 };

/**
 * The corner an embed is made larger or smaller by. Dragged by its corner, or
 * with the arrow keys; a double-press gives it its own size again. What keeps
 * its shape (a picture, a graph, a slide) follows its width.
 */
export function EmbedResize({ frame, face, shaped, onDrag, onResize }: {
  frame: RefObject<HTMLElement | null>;
  /** The part the height belongs to. */
  face: RefObject<HTMLElement | null>;
  shaped: boolean;
  /** The size while it is being dragged; null once it is let go. */
  onDrag: (size: EmbedSize | null) => void;
  onResize: (size: EmbedSize) => void;
}) {
  const stop = useRef<(() => void) | null>(null);
  const settle = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    stop.current?.();
    window.clearTimeout(settle.current);
  }, []);

  const measure = () => {
    const outer = frame.current;
    const inner = face.current;
    const room = outer?.parentElement?.clientWidth ?? 0;
    // A slide or a board draws its page scaled; a pull on the screen counts in the page's own pixels.
    const scale = outer && outer.offsetWidth ? outer.getBoundingClientRect().width / outer.offsetWidth || 1 : 1;
    return { width: outer?.offsetWidth ?? 0, height: inner?.offsetHeight ?? 0, room, scale };
  };
  const sized = (width: number, height: number | undefined, room: number): EmbedSize => ({
    ...(width >= room - FULL_WITHIN ? {} : { width: Math.round(Math.max(LEAST.width, width)) }),
    ...(height === undefined || shaped ? {} : { height: Math.round(Math.max(LEAST.height, height)) }),
  });

  const down = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = measure();
    const from = { x: event.clientX, y: event.clientY };
    let last: EmbedSize | null = null;
    const move = (at: PointerEvent) => {
      const across = (at.clientX - from.x) / start.scale;
      const down = (at.clientY - from.y) / start.scale;
      if (!last && Math.abs(across) < 4 && Math.abs(down) < 4) return;
      // Only a pull downwards or upwards gives it a height of its own.
      const height = shaped || (Math.abs(down) < 4 && !last?.height) ? undefined : start.height + down;
      last = sized(start.width + across, height, start.room);
      onDrag({ ...last, width: last.width ?? start.room });
    };
    const end = (keep: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
      if (keep && last) onResize(last);
      onDrag(null);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (pressed: globalThis.KeyboardEvent) => {
      if (pressed.key !== "Escape") return;
      pressed.preventDefault();
      pressed.stopPropagation();
      end(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    stop.current = cancel;
  };

  const press = (event: KeyboardEvent) => {
    const across = event.key === "ArrowRight" ? STEP : event.key === "ArrowLeft" ? -STEP : 0;
    const down = event.key === "ArrowDown" ? STEP : event.key === "ArrowUp" ? -STEP : 0;
    if (!across && (!down || shaped)) return;
    event.preventDefault();
    event.stopPropagation();
    const now = measure();
    const next = sized(now.width + across, down ? now.height + down : undefined, now.room);
    onDrag({ ...next, width: next.width ?? now.room });
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      onResize(next);
      onDrag(null);
    }, 500);
  };

  return (
    <button
      type="button"
      className="work-embed-resize"
      aria-label={shaped ? "Change its size. Left and right arrows." : "Change its size. Arrow keys."}
      title="Drag to change its size. Double-click for its own size."
      onPointerDown={down}
      onKeyDown={press}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onResize({});
      }}
    >
      <svg viewBox="0 0 12 12" aria-hidden fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round"><path d="M10.5 3.5v3a4 4 0 0 1-4 4h-3" /></svg>
    </button>
  );
}
