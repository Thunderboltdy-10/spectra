/*
 * What goes out from the seal when a work is finished: a flash of the prism's
 * rays, two rings, sparks, and slips of paper that flutter down. It is a plain
 * function of the seconds since the seal landed, so it can be drawn at any
 * moment, forwards or backwards, and needs nothing kept between frames.
 */

export const BURST_SECONDS = 3.1;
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

export function drawBurst(ctx: CanvasRenderingContext2D, { x, y, size, colours, slips = 84 }: Burst, seconds: number) {
  if (seconds <= 0 || seconds >= BURST_SECONDS) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);

  // The rays: short, bright, turning a little as they go.
  const flash = seconds / 0.95;
  if (flash < 1) {
    const reach = 120 + 420 * out(flash);
    ctx.globalCompositeOperation = "lighter";
    for (let index = 0; index < 18; index += 1) {
      const angle = (index / 18) * Math.PI * 2 + flash * 0.5 + chance(index, 1) * 0.16;
      const wide = 0.05 + chance(index, 2) * 0.07;
      const far = reach * (0.62 + chance(index, 3) * 0.5);
      const light = ctx.createRadialGradient(0, 0, 20, 0, 0, far);
      const colour = SPECTRUM[index % SPECTRUM.length]!;
      light.addColorStop(0, `${colour}00`);
      light.addColorStop(0.24, `${colour}66`);
      light.addColorStop(1, `${colour}00`);
      ctx.globalAlpha = Math.sin(Math.PI * Math.pow(flash, 0.55)) * 0.8;
      ctx.fillStyle = light;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, far, angle - wide, angle + wide);
      ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
  }

  for (const [late, far, thick] of [[0, 330, 9], [0.09, 230, 5]] as const) {
    const k = (seconds - late) / 0.8;
    if (k <= 0 || k >= 1) continue;
    ctx.globalAlpha = 0.65 * (1 - k);
    ctx.strokeStyle = colours[late ? 1 % colours.length : 0]!;
    ctx.lineWidth = thick * (1 - k) + 0.4;
    ctx.beginPath();
    ctx.arc(0, 0, 26 + far * out(k), 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.lineCap = "round";
  for (let index = 0; index < 26; index += 1) {
    const k = seconds / (0.5 + chance(index, 4) * 0.35);
    if (k >= 1) continue;
    const angle = (index / 26) * Math.PI * 2 + chance(index, 5) * 0.2;
    const far = 40 + (150 + 190 * chance(index, 6)) * out(k);
    const long = 26 * (1 - k);
    ctx.globalAlpha = 1 - k * k;
    ctx.strokeStyle = SPECTRUM[index % SPECTRUM.length]!;
    ctx.lineWidth = 3.4 * (1 - k * 0.6);
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * far, Math.sin(angle) * far);
    ctx.lineTo(Math.cos(angle) * (far + long), Math.sin(angle) * (far + long));
    ctx.stroke();
  }

  // The slips are thrown up and out, slow in the air, then rock as they fall.
  const drag = 2.7;
  const slowed = (1 - Math.exp(-drag * seconds)) / drag;
  for (let index = 0; index < slips; index += 1) {
    const angle = -Math.PI / 2 + (chance(index, 7) - 0.5) * Math.PI * 1.5;
    const speed = 420 + chance(index, 8) * 980;
    const fall = 150 + chance(index, 9) * 110;
    const rock = Math.sin(seconds * (2.4 + chance(index, 10) * 2.6) + index) * 16 * clamp(seconds);
    const across = Math.cos(angle) * speed * slowed + rock;
    const down = Math.sin(angle) * speed * slowed + fall * (seconds - slowed);
    const turn = chance(index, 11) * 6 + seconds * (chance(index, 12) - 0.5) * 7;
    const face = Math.cos(seconds * (4 + chance(index, 13) * 6) + index);
    const wide = 7 + chance(index, 14) * 8;
    const pick = index % 5;
    ctx.save();
    ctx.translate(across, down);
    ctx.rotate(turn);
    ctx.scale(1, Math.abs(face) * 0.92 + 0.08);
    ctx.globalAlpha = 1 - clamp((seconds - 1.9 - chance(index, 15) * 0.6) / 0.55);
    ctx.fillStyle = pick === 4 ? "#fffdf8" : pick === 3 ? SPECTRUM[index % SPECTRUM.length]! : colours[pick % colours.length]!;
    ctx.beginPath();
    ctx.roundRect(-wide / 2, -wide * 0.68, wide, wide * 1.36, 1.6);
    ctx.fill();
    // Its far side is in the shade.
    if (face < 0) {
      ctx.fillStyle = "rgb(29 27 33 / 0.16)";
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
