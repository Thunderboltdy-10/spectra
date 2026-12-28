"use client";

import { useEffect, useRef, useState } from "react";
import { SpectraMark } from "@/components/spectra-mark";
import { drawPrism, PrismBody, PRISM_PALETTES, type PrismMode } from "@/features/spectra/life/prism";

/*
 * The prism in a line of the page, alive: the same body as the island's
 * (LIFE.md, "The prism"). It turns while Spectra works, faces you and warms
 * while it waits, turns twice and settles when done, and shakes and greys on
 * a problem, with its status dot beside its corner. It draws only while it
 * moves and is on screen; under reduced motion it holds still and only its
 * colours change. Until its canvas has drawn, the still mark stands in, so a
 * server-rendered page never shows a gap.
 *
 * `interactive` (the rail's brand): it answers the control it sits in as the
 * island's prism does: it leans toward the pointer, turns once on hover,
 * squashes on press and rebounds with a half turn. The control can mark itself
 * `data-prism-host` when it is not a link or a button. `turns` counts events
 * that each turn it round once, such as a message sent.
 */

export type PrismOptics = "dormant" | "working" | "waiting" | "completed" | "failed";

const MODE: Record<PrismOptics, PrismMode> = {
  dormant: "rest",
  working: "working",
  waiting: "needs",
  completed: "done",
  failed: "problem",
};

const FRAME_MS = 1000 / 60 - 2;
/** Room around the body for its turn and its status dot. */
const ROOM = 1.6;

export function reducedMotion() {
  const motion = document.documentElement.dataset.spectraMotion;
  return motion === "reduced" || motion === "none" || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export function PrismLoader({
  size = 28,
  optics = "working",
  className,
  label,
  interactive = false,
  turns = 0,
  turnOnHover = true,
}: {
  size?: number;
  optics?: PrismOptics;
  className?: string;
  label?: string;
  interactive?: boolean;
  turns?: number;
  /** Off where hovering already sets something else moving (the folded island shrinking into its bar). */
  turnOnHover?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bodyRef = useRef<PrismBody | null>(null);
  const wakeRef = useRef<() => void>(() => undefined);
  const [drawn, setDrawn] = useState(false);
  const box = Math.round(size * ROOM);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // One body for the element's life, so a change of state is a motion, not a new prism.
    const body = (bodyRef.current ??= new PrismBody());
    body.still = reducedMotion();
    body.setMode(MODE[optics]);
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = box * ratio;
    canvas.height = box * ratio;
    let frame = 0;
    let last = 0;
    let visible = true;
    let shown = false;
    const draw = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawPrism(ctx, body.pose(), {
        x: canvas.width / 2,
        y: canvas.height / 2,
        size: size * ratio,
        palette: PRISM_PALETTES[document.documentElement.classList.contains("dark") ? "dark" : "light"],
        pixelRatio: ratio,
        detail: size < 24 ? "mark" : "live",
      });
      if (!shown) {
        shown = true;
        setDrawn(true);
      }
    };
    const tick = (now: number) => {
      // Sixty a second is smooth; a faster screen would only draw the same turn more often.
      if (last && now - last < FRAME_MS) {
        frame = requestAnimationFrame(tick);
        return;
      }
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      body.step(dt);
      draw();
      frame = visible && body.isLively() ? requestAnimationFrame(tick) : 0;
      if (!frame) last = 0;
    };
    const wake = () => {
      if (!frame && visible) frame = requestAnimationFrame(tick);
    };
    wakeRef.current = wake;
    draw();
    wake();
    const seen =
      typeof IntersectionObserver === "function"
        ? new IntersectionObserver(([entry]) => {
            visible = Boolean(entry?.isIntersecting);
            if (visible) wake();
          })
        : null;
    seen?.observe(canvas);
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    // The control it sits in is what the pointer touches.
    const host = interactive ? (canvas.parentElement?.closest<HTMLElement>("a, button, [data-prism-host]") ?? canvas.parentElement) : null;
    const lean = (event: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      if (!r.width) return;
      body.setLean((event.clientX - (r.x + r.width / 2)) / (size * 1.2), (event.clientY - (r.y + r.height / 2)) / (size * 1.2));
      wake();
    };
    // A control that goes inert or moves out from under the pointer sends no
    // pointerleave: the next move anywhere else lets the prism go, so it
    // never stays leaned over.
    let hovering = false;
    const stray = (event: PointerEvent) => {
      if (hovering && host && !host.contains(event.target as Node | null)) leave();
    };
    const enter = (event: PointerEvent) => {
      lean(event);
      body.hover(true, turnOnHover);
      if (!hovering) window.addEventListener("pointermove", stray, { passive: true });
      hovering = true;
      wake();
    };
    const leave = () => {
      if (hovering) window.removeEventListener("pointermove", stray);
      hovering = false;
      body.hover(false);
      body.release();
      wake();
    };
    const press = () => {
      body.press();
      wake();
    };
    const lift = () => {
      body.release();
      wake();
    };
    host?.addEventListener("pointerenter", enter);
    host?.addEventListener("pointermove", lean);
    host?.addEventListener("pointerleave", leave);
    host?.addEventListener("pointerdown", press);
    host?.addEventListener("pointerup", lift);
    return () => {
      cancelAnimationFrame(frame);
      seen?.disconnect();
      theme.disconnect();
      host?.removeEventListener("pointerenter", enter);
      host?.removeEventListener("pointermove", lean);
      host?.removeEventListener("pointerleave", leave);
      host?.removeEventListener("pointerdown", press);
      host?.removeEventListener("pointerup", lift);
      window.removeEventListener("pointermove", stray);
    };
  }, [box, interactive, optics, size, turnOnHover]);

  useEffect(() => {
    if (!turns) return;
    bodyRef.current?.spin(1);
    wakeRef.current();
  }, [turns]);

  return (
    <span
      className={className ? `spectra-prism-optic ${className}` : "spectra-prism-optic"}
      data-optics={optics}
      role={label ? "img" : "presentation"}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ width: size, height: size }}
    >
      {drawn ? null : <SpectraMark size={size} />}
      <canvas ref={canvasRef} style={{ width: box, height: box, left: (size - box) / 2, top: (size - box) / 2 }} />
    </span>
  );
}

export function PrismRunMark({
  size = 18,
  optics = "working",
  slot,
}: {
  size?: number;
  optics?: PrismOptics;
  slot?: string;
}) {
  return (
    <span
      className="spectra-prism-slot"
      data-prism-slot={slot ?? "live-dock"}
      data-optics={optics}
      style={{ width: size, height: size }}
    >
      <PrismLoader size={size} optics={optics} />
    </span>
  );
}
