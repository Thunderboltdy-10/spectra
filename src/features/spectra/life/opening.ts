import { drawPrism, orientation, PRISM_PALETTES, REST_ORIENTATION, REST_POSE, type PrismPose } from "./prism";
import { spectrumAt } from "./spectrum";

/*
 * Spectra opening: the prism turning in its own light. The desktop app's start
 * page (bundled into bridge/bridge-app/desktop/opening.js by
 * scripts/bundle-start-page.mjs) and the shell waiting for the account draw
 * the same thing, so a pose is only a matter of what time it is: the prism
 * goes on turning while the one page gives way to the other.
 */

const TAU = Math.PI * 2;
const TURN_MS = 3_200;

/** The prism, in CSS pixels, and the room it is drawn in. */
export const OPENING_SIZE = 92;
export const OPENING_ROOM = { width: 320, height: 240 };

export function openingPose(now: number): PrismPose {
  const t = now / TURN_MS;
  // It lingers as each face comes round, then goes on.
  const yaw = TAU * (t % 1) + Math.sin(TAU * ((t * 3) % 1)) * 0.2;
  return {
    ...REST_POSE,
    orientation: orientation(yaw, 0.26 + Math.sin(TAU * ((t / 2.3) % 1)) * 0.16, Math.sin(TAU * ((t / 3.1) % 1)) * 0.07),
    hue: (t * 0.5) % 1,
    spectrum: 1,
  };
}

type Draw = { width: number; height: number; ratio: number; dark: boolean; still: boolean; now: number };

export function drawOpening(ctx: CanvasRenderingContext2D, { width, height, ratio, dark, still, now }: Draw) {
  const pose: PrismPose = still ? { ...REST_POSE, orientation: REST_ORIENTATION, spectrum: 1 } : openingPose(now);
  const size = OPENING_SIZE * ratio;
  const x = width / 2;
  const y = height * 0.44;
  ctx.clearRect(0, 0, width, height);

  // The light it breaks, lying on the desk below and swinging as it turns.
  const t = still ? 0 : (now / TURN_MS) % 1;
  const spread = size * (1.5 + Math.cos(TAU * t * 2) * 0.14);
  const radius = size * 0.3;
  const bands = 26;
  ctx.save();
  ctx.translate(x + Math.sin(TAU * t) * 0.16 * size, y + size * 0.86);
  ctx.scale(1, 0.34);
  for (let i = 0; i < bands; i += 1) {
    const at = i / (bands - 1);
    const [r, g, b] = spectrumAt(at * 0.72 + pose.hue);
    const px = (at - 0.5) * spread;
    const strength = (dark ? 0.15 : 0.13) * Math.sin(Math.PI * (0.08 + at * 0.84));
    const colour = (alpha: number) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha.toFixed(3)})`;
    const glow = ctx.createRadialGradient(px, 0, 0, px, 0, radius);
    glow.addColorStop(0, colour(strength));
    glow.addColorStop(1, colour(0));
    ctx.fillStyle = glow;
    ctx.fillRect(px - radius, -radius, radius * 2, radius * 2);
  }
  ctx.restore();

  drawPrism(ctx, pose, { x, y, size, palette: PRISM_PALETTES[dark ? "dark" : "light"], pixelRatio: ratio, detail: "hero" });
}

/** Keeps the opening drawn on a canvas until told to stop. */
export function startOpening(canvas: HTMLCanvasElement, { dark, still }: { dark: () => boolean; still: () => boolean }) {
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = OPENING_ROOM.width * ratio;
  canvas.height = OPENING_ROOM.height * ratio;
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => undefined;
  let frame = 0;
  const draw = () => {
    const held = still();
    drawOpening(ctx, { width: canvas.width, height: canvas.height, ratio, dark: dark(), still: held, now: Date.now() });
    frame = held ? 0 : requestAnimationFrame(draw);
  };
  draw();
  return () => cancelAnimationFrame(frame);
}
