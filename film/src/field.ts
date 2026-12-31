import { clamp } from "@/app/landing/work/film/engine";

/*
 * Spectra's own material, the lattice of fine dots, and the ring of light that
 * leaves the prism and turns the dark into paper. Drawn for one moment, from
 * nothing but that moment.
 */

export type Glow = { x: number; y: number; r: number; hue: string; a: number };
export type Moment = {
  /** The ring's reach, in stage pixels, and how bright it is. */
  ring: number; bright: number; cx: number; cy: number;
  glows: Glow[];
  /** How far the dots have come out of the dark, and out of the paper. */
  dots: number;
  /** A small ripple where something has just happened: its age runs from 0 to 1. */
  pulses: { x: number; y: number; age: number; reach: number; a: number }[];
  /** The camera's place, so that the dots lie behind what moves. */
  pan: number;
  seconds: number;
};

const SPECTRUM: [number, number, number][] = [[255, 100, 127], [255, 171, 74], [246, 215, 93], [72, 201, 151], [79, 159, 230], [145, 118, 232], [208, 112, 184]];
function colourAt(turn: number): [number, number, number] {
  const at = (((turn % 1) + 1) % 1) * SPECTRUM.length;
  const a = SPECTRUM[Math.floor(at) % SPECTRUM.length]!;
  const b = SPECTRUM[(Math.floor(at) + 1) % SPECTRUM.length]!;
  const k = at % 1;
  return [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * k)) as [number, number, number];
}
const rgba = ([r, g, b]: [number, number, number], a: number) => `rgba(${r},${g},${b},${a})`;

const GAP = 32;
const ROW = GAP * 0.866;

export function drawField(ctx: CanvasRenderingContext2D, scale: number, { ring, bright, cx, cy, glows, dots, pan, seconds, pulses }: Moment) {
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, 1920, 1080);
  for (const { x, y, r, hue, a } of glows) {
    if (a <= 0.002) continue;
    const light = ctx.createRadialGradient(x, y, 0, x, y, r);
    const alpha = (k: number) => hue + Math.round(clamp(a * k) * 255).toString(16).padStart(2, "0");
    // Falls off as light does, without an edge.
    for (let i = 0; i <= 8; i += 1) light.addColorStop(i / 8, alpha(Math.pow(1 - i / 8, 2.2)));
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, 1920, 1080);
  }
  if (dots > 0.002 || bright > 0.002 || pulses.length) {
    const drift = ((pan % GAP) + GAP) % GAP;
    for (let row = -1; row * ROW < 1110; row += 1) {
      for (let col = -2; col * GAP < 1990; col += 1) {
        let x = col * GAP + (row % 2 ? GAP / 2 : 0) - drift;
        let y = row * ROW;
        const far = Math.hypot(x - cx, y - cy);
        // The ring lifts the dots it goes through and carries them a little way.
        const near = ring > 0 ? Math.exp(-(((far - ring) / 86) ** 2)) * bright : 0;
        if (near > 0.01) {
          x += ((x - cx) / (far || 1)) * near * 15;
          y += ((y - cy) / (far || 1)) * near * 15;
        }
        let stirred = 0;
        for (const pulse of pulses) {
          const away = Math.hypot(x - pulse.x, y - pulse.y);
          const at = 30 + pulse.reach * (1 - (1 - pulse.age) ** 2);
          const here = Math.exp(-(((away - at) / 46) ** 2)) * (1 - pulse.age) ** 1.4 * pulse.a;
          if (here < 0.01) continue;
          stirred += here;
          x += ((x - pulse.x) / (away || 1)) * here * 9;
          y += ((y - pulse.y) / (away || 1)) * here * 9;
        }
        const inside = far < ring;
        const glimmer = 0.75 + 0.25 * Math.sin(seconds * 1.3 + (col * 12.9898 + row * 78.233));
        const rest = inside ? 0 : dots * 0.3 * glimmer;
        const alpha = Math.min(0.95, rest + near + stirred);
        if (alpha < 0.012) continue;
        const angle = Math.atan2(y - cy, x - cx) / (Math.PI * 2);
        ctx.fillStyle = near > 0.05 ? rgba(colourAt(angle + 0.2), alpha) : stirred > 0.03 ? rgba(colourAt(Math.atan2(y - 540, x - 960) / (Math.PI * 2) + x / 2600), alpha) : `rgba(246,240,232,${alpha})`;
        ctx.beginPath();
        ctx.arc(x, y, 1.35 + (near + stirred) * 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  if (ring > 1 && bright > 0.002) {
    const round = ctx.createConicGradient(-1.2, cx, cy);
    for (let i = 0; i <= 28; i += 1) round.addColorStop(i / 28, rgba(colourAt(i / 28), 1));
    ctx.strokeStyle = round;
    for (const [width, alpha] of [[170, 0.05], [120, 0.07], [76, 0.1], [42, 0.16], [18, 0.32], [5, 0.95]] as const) {
      ctx.globalAlpha = alpha * bright;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(0.1, ring), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}

