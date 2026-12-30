/*
 * What goes out from the seal when a work is finished: a glow in the work's
 * colours, one fine ring of the spectrum, and a few slips of paper that rise
 * and drift down. It is a plain function of the seconds since the seal was
 * set, so it can be drawn at any moment, forwards or backwards, and needs
 * nothing kept between frames.
 */

export const BURST_SECONDS = 3.6;
const SPECTRUM = ["#ff6b6b", "#ff9f4a", "#ffd34d", "#4cc38a", "#4f9fe6", "#9176e8"];

export type Burst = {
  x: number;
  y: number;
  /** 1 is a sleeve about 420 pixels wide. */
  size: number;
  /** The colours of the work. */
  colours: readonly string[];
  /** How many slips of paper. */
  slips?: number;
};

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const out = (k: number) => 1 - Math.pow(1 - clamp(k), 3);
/** The same numbers every time for the same slip. */
const chance = (index: number, salt: number) => {
  const n = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453;
  return n - Math.floor(n);
};

/** The same colour with nothing of it left. "transparent" is black, and would leave a grey edge. */
function clearOf(ctx: CanvasRenderingContext2D, colour: string) {
  ctx.fillStyle = colour;
  const said = String(ctx.fillStyle);
  if (said.startsWith("#")) return `${said}00`;
  return said.startsWith("rgba") ? said.replace(/[\d.]+\)$/, "0)") : said.replace(/( \/ [\d.%]+)?\)$/, " / 0)");
}

export function drawBurst(ctx: CanvasRenderingContext2D, { x, y, size, colours, slips = 24 }: Burst, seconds: number) {
  if (seconds <= 0 || seconds >= BURST_SECONDS) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);

  // The glow comes up and goes, it never flashes.
  const glow = seconds / 1.7;
  if (glow < 1) {
    const reach = 90 + 150 * out(glow);
    const light = ctx.createRadialGradient(0, 0, 0, 0, 0, reach);
    ctx.globalAlpha = Math.sin(Math.PI * glow) * 0.34;
    light.addColorStop(0, colours[0]!);
    light.addColorStop(1, clearOf(ctx, colours[0]!));
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.arc(0, 0, reach, 0, Math.PI * 2);
    ctx.fill();
  }

  const ring = seconds / 1.5;
  if (ring < 1) {
    const round = ctx.createConicGradient(-Math.PI / 2, 0, 0);
    [...SPECTRUM, SPECTRUM[0]!].forEach((colour, index) => round.addColorStop(index / SPECTRUM.length, colour));
    ctx.globalAlpha = 0.6 * Math.pow(1 - ring, 1.4) * clamp(ring * 8);
    ctx.strokeStyle = round;
    ctx.lineWidth = 2.6 * (1 - ring) + 0.5;
    ctx.beginPath();
    ctx.arc(0, 0, 24 + 190 * out(ring), 0, Math.PI * 2);
    ctx.stroke();
  }

  // The slips leave one after another, slow in the air at once, then rock as they come down.
  const drag = 2.4;
  for (let index = 0; index < slips; index += 1) {
    const since = seconds - 0.05 - (index / slips) * 0.75;
    if (since <= 0) continue;
    const slowed = (1 - Math.exp(-drag * since)) / drag;
    const angle = -Math.PI / 2 + (chance(index, 7) - 0.5) * Math.PI * 1.05;
    const speed = 210 + chance(index, 8) * 330;
    const fall = 52 + chance(index, 9) * 44;
    const across = Math.cos(angle) * speed * slowed + Math.sin(since * (1.4 + chance(index, 10) * 1.2) + index) * 12 * clamp(since);
    const down = Math.sin(angle) * speed * slowed + fall * (since - slowed);
    const face = Math.cos(since * (2 + chance(index, 13) * 2.4) + index);
    const wide = 6 + chance(index, 14) * 5;
    const pick = index % 5;
    ctx.save();
    ctx.translate(across, down);
    ctx.rotate(chance(index, 11) * 6 + since * (chance(index, 12) - 0.5) * 3);
    ctx.scale(1, Math.abs(face) * 0.9 + 0.1);
    ctx.globalAlpha = clamp(since * 5) * (1 - clamp((seconds - 2.3 - chance(index, 15) * 0.6) / 0.7));
    ctx.fillStyle = pick === 4 ? "#fffdf8" : pick === 3 ? SPECTRUM[index % SPECTRUM.length]! : colours[pick % colours.length]!;
    ctx.beginPath();
    ctx.roundRect(-wide / 2, -wide * 0.68, wide, wide * 1.36, 1.6);
    ctx.fill();
    // Its far side is in the shade.
    if (face < 0) {
      ctx.fillStyle = "rgb(29 27 33 / 0.14)";
      ctx.fill();
    } else if (pick === 4) {
      ctx.strokeStyle = "rgb(52 40 28 / 0.2)";
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}

/** A canvas over the whole window that things burst on, drawn in window pixels. Gone once nothing is on it. */
export function burstCanvas(into: HTMLElement) {
  const canvas = document.createElement("canvas");
  canvas.className = "work-burst";
  canvas.setAttribute("aria-hidden", "true");
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(window.innerWidth * ratio);
  canvas.height = Math.round(window.innerHeight * ratio);
  into.append(canvas);
  const ctx = canvas.getContext("2d");
  return {
    draw(burst: Burst, seconds: number) {
      if (!ctx) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      drawBurst(ctx, burst, seconds);
    },
    leave: () => canvas.remove(),
  };
}
