"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { ProblemState } from "@/components/ui/page-state";
import { useSpectraMotion } from "../motion/motion-level";
import { DockGap, takeKeys, typingInField, viewerOwnsKeys, ViewerDock, ZoomGroup } from "./viewer-dock";
import { fitScale, MAX_ZOOM, MIN_ZOOM, stepZoom } from "./viewer-math";

/*
 * A picture in Spectra's viewer (docs/workspace/01-map.md): fitted at first,
 * then zoomed with the wheel at the pointer, dragged to move around (a flick
 * keeps going and slows), turned a quarter at a time, and double-clicked
 * between fitted and its own size. While zoomed in, a small copy of the
 * whole picture shows which part is in view.
 */

type View = { x: number; y: number; scale: number };
const EDGE = 32;
const DOCK = 72;
const MAP_WIDTH = 132;

export default function ImageView({ url, filename, onFailed }: { url: string; filename: string; onFailed?: () => void }) {
  const motion = useSpectraMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [turns, setTurns] = useState(0);
  const [view, setView] = useState<View | null>(null);
  const [glide, setGlide] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [lively, setLively] = useState(false);
  const fittedRef = useRef(true);
  const livelyTimer = useRef(0);
  const inertia = useRef(0);

  useLayoutEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setStage({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const sideways = turns % 2 !== 0;
  const shownWidth = natural ? (sideways ? natural.height : natural.width) : 0;
  const shownHeight = natural ? (sideways ? natural.width : natural.height) : 0;
  const room = { width: stage.width - EDGE * 2, height: stage.height - EDGE - DOCK };
  const fit = natural ? fitScale(shownWidth, shownHeight, room) : 1;
  const fitView = useCallback((): View => ({ x: stage.width / 2, y: EDGE + room.height / 2, scale: fit }), [fit, room.height, stage.width]);

  /** Keeps the picture where it can be seen: centred on an axis it fits in, edges no further in than the view's. */
  const contain = useCallback(
    (next: View): View => {
      const width = shownWidth * next.scale;
      const height = shownHeight * next.scale;
      const axis = (at: number, size: number, span: number, centre: number) =>
        size <= span ? centre : Math.min(size / 2, Math.max(span - size / 2, at));
      return { scale: next.scale, x: axis(next.x, width, stage.width, stage.width / 2), y: axis(next.y, height, stage.height, EDGE + room.height / 2) };
    },
    [room.height, shownHeight, shownWidth, stage.height, stage.width],
  );

  // Fitted until someone zooms; a resize or a turn re-fits a fitted picture.
  useLayoutEffect(() => {
    if (!natural || !stage.width) return;
    setView((now) => (!now || fittedRef.current ? fitView() : contain(now)));
  }, [natural, stage.width, stage.height, turns, fitView, contain]);

  const wake = useCallback(() => {
    setLively(true);
    window.clearTimeout(livelyTimer.current);
    livelyTimer.current = window.setTimeout(() => setLively(false), 1400);
  }, []);
  useEffect(() => () => {
    window.clearTimeout(livelyTimer.current);
    cancelAnimationFrame(inertia.current);
  }, []);

  const zoomAt = useCallback(
    (target: number | ((scale: number) => number), at: { x: number; y: number } | null, smooth: boolean) => {
      setView((now) => {
        if (!now) return now;
        const wanted = typeof target === "function" ? target(now.scale) : target;
        // A picture larger than the view may fit below the smallest zoom step; never below its fit.
        const next = Math.min(MAX_ZOOM, Math.max(Math.min(fit, MIN_ZOOM), wanted));
        const point = at ?? { x: stage.width / 2, y: stage.height / 2 };
        const ratio = next / now.scale;
        fittedRef.current = Math.abs(next - fit) < 0.001;
        if (fittedRef.current) return fitView();
        return contain({ scale: next, x: point.x + (now.x - point.x) * ratio, y: point.y + (now.y - point.y) * ratio });
      });
      setGlide(smooth && !motion.disabled);
      wake();
    },
    [contain, fit, fitView, motion.disabled, stage.height, stage.width, wake],
  );

  const toFit = useCallback(() => {
    fittedRef.current = true;
    setGlide(!motion.disabled);
    setView(fitView());
  }, [fitView, motion.disabled]);

  const turn = useCallback(() => {
    setGlide(!motion.disabled);
    setTurns((now) => now + 1);
    wake();
  }, [motion.disabled, wake]);

  // The wheel zooms at the pointer: a mouse wheel in steps, a trackpad pinch smoothly.
  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const speed = event.ctrlKey ? 110 : 420;
      const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      zoomAt((scale) => scale * Math.exp(-event.deltaY / speed), at, false);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [zoomAt]);

  // Dragging moves the picture; letting go mid-flick lets it travel on and slow.
  const drag = useRef<{ id: number; x: number; y: number; at: number; vx: number; vy: number } | null>(null);
  const zoomedIn = Boolean(view && view.scale > fit + 0.001);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !zoomedIn) return;
    cancelAnimationFrame(inertia.current);
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now(), vx: 0, vy: 0 };
    setDragging(true);
    setGlide(false);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (!held || held.id !== event.pointerId) return;
    const now = performance.now();
    const dx = event.clientX - held.x;
    const dy = event.clientY - held.y;
    const dt = Math.max(1, now - held.at);
    drag.current = { ...held, x: event.clientX, y: event.clientY, at: now, vx: (dx / dt) * 16, vy: (dy / dt) * 16 };
    setView((current) => (current ? contain({ ...current, x: current.x + dx, y: current.y + dy }) : current));
    wake();
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (!held || held.id !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (motion.reduced || performance.now() - held.at > 80) return;
    let { vx, vy } = held;
    const coast = () => {
      vx *= 0.92;
      vy *= 0.92;
      if (Math.hypot(vx, vy) < 0.4) return;
      setView((current) => (current ? contain({ ...current, x: current.x + vx, y: current.y + vy }) : current));
      inertia.current = requestAnimationFrame(coast);
    };
    inertia.current = requestAnimationFrame(coast);
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    if (zoomedIn) toFit();
    else zoomAt(fit >= 1 ? Math.min(MAX_ZOOM, fit * 2) : 1, at, true);
  };

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (!viewerOwnsKeys(rootRef.current) || typingInField(event) || event.altKey) return;
      const command = event.ctrlKey || event.metaKey;
      const scale = view?.scale ?? fit;
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        zoomAt(stepZoom(scale, 1), null, true);
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        zoomAt(stepZoom(scale, -1), null, true);
      } else if (event.key === "0") {
        event.preventDefault();
        toFit();
      } else if (!command && event.key.toLowerCase() === "r") {
        event.preventDefault();
        turn();
      } else if (zoomedIn && event.key.startsWith("Arrow")) {
        event.preventDefault();
        const step = event.shiftKey ? 240 : 60;
        const dx = event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0;
        const dy = event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0;
        setGlide(!motion.disabled);
        setView((current) => (current ? contain({ ...current, x: current.x + dx, y: current.y + dy }) : current));
        wake();
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [contain, fit, motion.disabled, toFit, turn, view?.scale, wake, zoomAt, zoomedIn]);

  if (failed) return <ProblemState compact title={`${filename} didn't show here.`} detail="Download it to open it in another app." />;

  const scale = view?.scale ?? fit;
  const picture = natural && view
    ? {
        width: natural.width,
        height: natural.height,
        transform: `translate(${view.x - natural.width / 2}px, ${view.y - natural.height / 2}px) rotate(${turns * 90}deg) scale(${view.scale})`,
      }
    : undefined;

  // Where the view sits on the whole picture, for the small copy in the corner.
  const mapHeight = shownWidth ? (shownHeight / shownWidth) * MAP_WIDTH : 0;
  const frame = view && shownWidth
    ? (() => {
        const width = shownWidth * view.scale;
        const height = shownHeight * view.scale;
        const left = view.x - width / 2;
        const top = view.y - height / 2;
        const clip = (value: number) => Math.min(1, Math.max(0, value));
        const x0 = clip(-left / width);
        const y0 = clip(-top / height);
        const x1 = clip((stage.width - left) / width);
        const y1 = clip((stage.height - top) / height);
        return { left: x0 * MAP_WIDTH, top: y0 * mapHeight, width: (x1 - x0) * MAP_WIDTH, height: (y1 - y0) * mapHeight };
      })()
    : null;

  return (
    <div ref={rootRef} className="image-view" data-image-view={natural ? "ready" : "loading"} tabIndex={-1} onPointerDown={takeKeys}>
      <div
        ref={stageRef}
        className="image-stage"
        data-zoomed={zoomedIn || undefined}
        data-dragging={dragging || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
      >
        {/* A kept copy at a storage address: the image optimizer has nothing to add. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={filename}
          draggable={false}
          className="image-picture"
          data-ready={(natural && view) || undefined}
          data-glide={glide || undefined}
          data-pixelated={scale >= 3 || undefined}
          style={picture}
          onTransitionEnd={() => setGlide(false)}
          onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
          onError={() => {
            setFailed(true);
            onFailed?.();
          }}
        />
        {natural && frame ? (
          <div className="image-map" data-shown={(zoomedIn && lively) || undefined} style={{ width: MAP_WIDTH, height: mapHeight }} aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt=""
              style={sideways ? { width: mapHeight, height: MAP_WIDTH, transform: `translate(${(MAP_WIDTH - mapHeight) / 2}px, ${(mapHeight - MAP_WIDTH) / 2}px) rotate(${turns * 90}deg)` } : { transform: `rotate(${turns * 90}deg)` }}
            />
            <span className="image-map-frame" style={frame} />
          </div>
        ) : null}
      </div>
      {natural ? (
        <ViewerDock label="Picture controls">
          <ZoomGroup zoom={scale} fitted={!zoomedIn && Math.abs(scale - fit) < 0.001} onZoom={(direction) => zoomAt(stepZoom(scale, direction), null, true)} onFit={toFit} />
          <DockGap />
          <IconButton icon="retry" label="Turn" shortcut="R" size="compact" className="image-turn" onClick={turn} />
        </ViewerDock>
      ) : null}
    </div>
  );
}
