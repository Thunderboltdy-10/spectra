import { createContext, useContext, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { drawPrism, orientation, PRISM_PALETTES, REST_POSE } from "@/features/spectra/life/prism";

/*
 * How everything in the film moves. A place is not a clip with a start and an
 * end: it is a sum of springs, so a thing sent somewhere new while it is still
 * on its way bends towards it and never stops between the two.
 */

/** The film is written at one pace and shown a little slower. */
export const RATE = 0.9;
export const useT = () => (useCurrentFrame() / useVideoConfig().fps) * RATE;
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const smooth = (t: number, a: number, b: number) => { const k = clamp((t - a) / (b - a)); return k * k * (3 - 2 * k); };
export const line = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
export const bump = (k: number) => (k <= 0 || k >= 1 ? 0 : Math.sin(k * Math.PI));

/** 0 before, 1 after, and a spring between: `f` is how quick, `z` how little it swings. */
export function spring(x: number, f = 2.1, z = 0.8) {
  if (x <= 0) return 0;
  const w = 2 * Math.PI * f;
  if (z >= 0.999) return 1 - Math.exp(-w * x) * (1 + w * x);
  const d = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * x) * (Math.cos(d * x) + ((z * w) / d) * Math.sin(d * x));
}
export type Key = [at: number, value: number, f?: number, z?: number];
export const tr = (t: number, from: number, keys: Key[]) => {
  let was = from;
  let sum = from;
  for (const [at, value, f, z] of keys) {
    sum += (value - was) * spring(t - at, f, z);
    was = value;
  }
  return sum;
};
/** Something was hit: it jumps and comes to rest. */
export const kick = (x: number, f = 3, decay = 6) => (x <= 0 ? 0 : Math.exp(-decay * x) * Math.sin(2 * Math.PI * f * x));

/** Middle, size, corner and turn. */
export type Box = [cx: number, cy: number, w: number, h: number, r: number, turn: number];
export type BoxKey = [at: number, box: Box, f?: number, z?: number];
export const trBox = (t: number, from: Box, keys: BoxKey[]): Box => from.map((v, i) => tr(t, v, keys.map(([at, box, f, z]) => [at, box[i]!, f, z] as Key))) as Box;
export const boxStyle = ([cx, cy, w, h, r, turn]: Box): CSSProperties => ({ position: "absolute", left: 0, top: 0, width: Math.max(0, w), height: Math.max(0, h), borderRadius: Math.max(0, r), transform: `translate(${cx - w / 2}px, ${cy - h / 2}px) rotate(${turn}deg)` });

export const INK = "#1c1a20";
export const SOFT = "#77717c";
export const HUE = { purple: "#7c5ce0", blue: "#2f86dc", green: "#1c9f6e", pink: "#d43c66", amber: "#d98a12", orange: "#ec6a3c" };
export const SPECTRUM = ["#ff647f", "#ffab4a", "#f6d75d", "#48c997", "#4f9fe6", "#9176e8", "#d070b8"];
export const DISPLAY = "Newsreader";
export const SANS = "Figtree";

/* ---- Words. They are measured, so that lines can move to make room for one another. */
let pen: CanvasRenderingContext2D | null = null;
const known = new Map<string, number>();
export function width(text: string, font: string, spacing = 0) {
  const key = `${font}|${spacing}|${text}`;
  const had = known.get(key);
  if (had !== undefined) return had;
  pen ??= document.createElement("canvas").getContext("2d")!;
  pen.font = font;
  const wide = pen.measureText(text).width + spacing * text.length;
  known.set(key, wide);
  return wide;
}
export const display = (size: number, weight = 500) => `${weight} ${size}px ${DISPLAY}`;
export const TIGHT = -0.026;
export const wide = (text: string, size: number) => width(text, display(size), size * TIGHT);

const line1: CSSProperties = { position: "absolute", margin: 0, whiteSpace: "pre", lineHeight: 1, letterSpacing: `${TIGHT}em`, color: INK };
type Look = "rise" | "drop" | "deal" | "zoom";
/** A line that comes in letter by letter, each on its own spring, and goes the same way. */
export function Words({ text, x, y, size, at, out = 99, look = "rise", color = INK, step = 0.017, tint, from = 0, style }: { text: string; x: number; y: number; size: number; at: number; out?: number; look?: Look; color?: string; step?: number; tint?: string; from?: number; style?: CSSProperties }) {
  const t = useT();
  if (t < at || t > out + 0.7) return null;
  const letters = [...text];
  let before = 0;
  return (
    <p style={{ ...line1, left: x, top: y, font: `${display(size)}`, lineHeight: 1, ...style }}>
      {letters.map((letter, index) => {
        const left = before;
        before = wide(text.slice(0, index + 1), size);
        const k = spring(t - at - index * step, look === "drop" ? 2.3 : 2.5, look === "drop" ? 0.55 : 0.68);
        const gone = spring(t - out - index * step * 0.6, 2.4, 1);
        const own = tint ? `color-mix(in oklab, ${color} ${clamp((t - at - index * step - 0.1) / 0.45) * 100}%, ${tint})` : color;
        const move = look === "drop" ? `translate(0, ${(1 - k) * -size * 1.6}px) rotate(${(1 - k) * (index % 2 ? 14 : -14)}deg)`
          : look === "deal" ? `translate(${(1 - k) * (from || size * 3)}px, 0) rotate(${(1 - k) * 18}deg)`
          : look === "zoom" ? `scale(${2.6 - 1.6 * k})`
          : `translate(0, ${(1 - k) * size * 0.95}px) rotate(${(1 - k) * 12}deg)`;
        return (
          <span key={index} style={{ position: "absolute", left, top: 0, color: own, opacity: clamp((t - at - index * step) * 9) * (1 - clamp(gone * 1.4)), transform: `${move} translate(0, ${-gone * size * 0.8}px) rotate(${gone * -8}deg)`, transformOrigin: "20% 100%", filter: gone > 0.02 && gone < 0.98 ? `blur(${gone * 8}px)` : undefined }}>{letter}</span>
        );
      })}
    </p>
  );
}

/** Words that turn over in one place, like the numbers of a clock. The line stays in the middle as they change. */
export type Turned = { at: number; text: string; color?: string; mark?: ReactNode; markSize?: number };
export function Roll({ lead, turns, x, y, size, at, out = 99, align = "center" }: { lead: string; turns: Turned[]; x: number; y: number; size: number; at: number; out?: number; align?: "center" | "left" }) {
  const t = useT();
  if (t < at || t > out + 0.6) return null;
  const gap = lead ? size * 0.24 : 0;
  const first = lead ? wide(lead, size) : 0;
  const full = (turn: Turned) => wide(turn.text, size) + (turn.mark ? (turn.markSize ?? size * 0.8) + size * 0.2 : 0);
  const now = tr(t, full(turns[0]!), turns.slice(1).map((turn) => [turn.at, full(turn), 2.2, 0.85] as Key));
  const start = align === "center" ? x - (first + gap + now) / 2 : x;
  const gone = spring(t - out, 2.2, 1);
  return (
    <div style={{ position: "absolute", left: 0, top: y, opacity: 1 - clamp(gone * 1.3), transform: `translate(0, ${-gone * size * 0.7}px)`, filter: gone > 0.02 ? `blur(${gone * 8}px)` : undefined }}>
      {lead ? <Words text={lead} x={start} y={0} size={size} at={at} /> : null}
      {turns.map((turn, index) => {
        const next = turns[index + 1]?.at ?? 99;
        const come = spring(t - turn.at, 2.3, 0.62);
        const go = spring(t - next, 2.6, 0.95);
        if (t < turn.at || go > 0.99) return null;
        const mark = turn.markSize ?? size * 0.8;
        return (
          <span key={index} style={{ position: "absolute", left: start + first + gap, top: 0, display: "flex", height: size, alignItems: "center", perspective: 900, whiteSpace: "pre" }}>
            <span style={{ display: "flex", alignItems: "center", transformOrigin: `50% 50% -${size * 0.5}px`, transform: `rotateX(${(1 - come) * -95 + go * 95}deg)`, opacity: clamp((t - turn.at) * 12) * (1 - clamp(go * 1.5)), font: display(size), lineHeight: 1, letterSpacing: `${TIGHT}em`, color: turn.color ?? INK }}>
              {turn.mark ? <span style={{ display: "grid", width: mark, height: mark, marginRight: size * 0.2, placeItems: "center", transform: `rotate(${(1 - come) * -120}deg) scale(${come})` }}>{turn.mark}</span> : null}
              {turn.text}
            </span>
          </span>
        );
      })}
    </div>
  );
}

/** Small strokes thrown out where something lands. */
export function Pop({ x, y, at, color, size = 70, n = 9 }: { x: number; y: number; at: number; color?: string; size?: number; n?: number }) {
  const t = useT();
  const k = (t - at) / 0.5;
  if (k <= 0 || k >= 1) return null;
  const e = 1 - Math.pow(1 - k, 3);
  return (
    <svg style={{ position: "absolute", left: x, top: y, overflow: "visible" }} width="1" height="1">
      {Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2 + 0.3;
        const r1 = size * (0.45 + e * 0.75);
        const r0 = size * (0.45 + Math.max(0, e * 1.15 - 0.4) * 0.95);
        return <path key={i} d={`M${Math.cos(a) * r0} ${Math.sin(a) * r0}L${Math.cos(a) * r1} ${Math.sin(a) * r1}`} stroke={color ?? SPECTRUM[i % 7]} strokeWidth={size * 0.075} strokeLinecap="round" opacity={1 - k * k} />;
      })}
    </svg>
  );
}

/** Somebody's pointer, with their name. */
export function Pointer({ x, y, name, color, press = [], show = 1, size = 1.5, says }: { x: number; y: number; name: string; color: string; press?: number[]; show?: number; size?: number; says?: string }) {
  const t = useT();
  const down = press.reduce((sum, at) => sum + bump((t - at + 0.1) / 0.24), 0);
  return (
    <div style={{ position: "absolute", left: 0, top: 0, opacity: show, transform: `translate(${x}px, ${y}px) scale(${size * (1 - down * 0.22)})`, transformOrigin: "0 0", filter: "drop-shadow(0 5px 7px rgb(40 25 60 / 0.28))" }}>
      <svg width="24" height="26" viewBox="0 0 20 22" style={{ display: "block" }}><path d="M2 1.500 18 10l-7 2.200L7.600 19z" fill={color} stroke="#fff" strokeWidth="1.800" strokeLinejoin="round" /></svg>
      <span style={{ position: "absolute", left: 17, top: 21, padding: "4px 11px 5px", borderRadius: "4px 12px 12px", background: color, color: "#fff", font: `600 15px/1.25 ${SANS}`, whiteSpace: "nowrap" }}>{name}{says ? <span style={{ marginLeft: 9, fontWeight: 450 }}>{says}</span> : null}</span>
    </div>
  );
}

export function Prism({ size, turn = 0, hue, glint = 0, style }: { size: number; turn?: number; hue?: number; glint?: number; style?: CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const t = useT();
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const s = size * 2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, s, s);
    drawPrism(ctx, { ...REST_POSE, orientation: orientation(-0.46 + turn, 0.2), hue: hue ?? 0.08 + t * 0.12, spectrum: 1, glint }, { x: s / 2, y: s / 2, size: s * 0.66, palette: PRISM_PALETTES.light, pixelRatio: 1, detail: size > 160 ? "hero" : undefined } as Parameters<typeof drawPrism>[2]);
  });
  return <canvas ref={ref} width={size * 2} height={size * 2} style={{ width: size, height: size, ...style }} />;
}

/** Where words stand when they are set in lines `max` wide. */
export function setLines(words: string[], font: string, max: number, leading: number) {
  const space = width(" ", font);
  let x = 0;
  let y = 0;
  const places = words.map((word) => {
    const w = width(word, font);
    if (x > 0 && x + w > max) { x = 0; y += leading; }
    const place = { x, y, w };
    x += w + space;
    return place;
  });
  return places;
}
export const Ready = createContext(false);
export const useReady = () => useContext(Ready);
