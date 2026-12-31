import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AbsoluteFill, continueRender, delayRender, Img, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { arrive, clamp, glide, level, linear, mix, seg, settle, track } from "@/app/landing/work/film/engine";
import { drawPrism, orientation, PRISM_PALETTES, REST_POSE } from "@/features/spectra/life/prism";
import { PLACES } from "./places";
import { TAKES } from "./takes";

/*
 * The launch film. Everything in it is the real app, filmed a frame at a time,
 * under one camera that never stops: each scene is left through the thing that
 * was pressed or made in it, and the next one is on the other side. `t` is in
 * seconds, and every frame is a plain function of it.
 */

export const LENGTH = 48;
const out = (k: number) => 1 - Math.pow(1 - k, 4);
const inn = (k: number) => k * k * k;
const bump = (k: number) => Math.sin(clamp(k) * Math.PI);

/** Where the camera is over a take: the point of it that is looked at, where that is on screen, and how near. */
type Cam = { fx: number; fy: number; x: number; y: number; s: number; rx: number; ry: number; rz: number; o: number; blur: number };
const CAM: Cam = { fx: 800, fy: 450, x: 0, y: 0, s: 1, rx: 0, ry: 0, rz: 0, o: 1, blur: 0 };
type Key = [at: number, cam: Partial<Cam>, ease?: (k: number) => number];
/** Each key says only what changes; the rest stays as it was. */
const path = (keys: Key[]) => {
  let was = CAM;
  return track<Cam>(CAM, keys.map(([at, cam, ease]) => [at, (was = { ...was, ...cam }), ease ?? glide]));
};
const film = (keys: [at: number, second: number][]) => level(keys.map(([at, second]) => [at, second, linear]));

type Shot = { take: keyof typeof TAKES; from: number; to: number; cam: (t: number) => Cam; clock: (t: number) => number; z?: number; round?: ReactNode };

/* 3.0 Home · 9 the report · 17 what files become · 24 the same work anywhere · 32 together · 37 the week · 42 the Library · 45 the name */
const SHOTS: Shot[] = [
  {
    take: "home", from: 2.55, to: 9.3, z: 3,
    clock: film(TAKES.home.cut),
    cam: path([
      [2.55, { s: 0.04, y: 0, o: 0, rz: -7, blur: 6 }],
      [2.7, { o: 1 }, linear],
      [3.35, { s: 1.24, y: 96, rz: 0, blur: 0 }, settle],
      [4.1, { s: 1.27 }, linear],
      [4.75, { fx: 1120, fy: 560, x: 0, y: 40, s: 1.85, ry: -6 }],
      [5.6, { fx: 500, fy: 430, s: 2.0, ry: 6 }],
      [6.35, { s: 2.08, ry: 3 }, linear],
      [6.95, { fx: 800, fy: 430, y: 20, s: 1.45, ry: 0 }],
      [8.0, { s: 1.5 }, linear],
      [8.75, { fx: 1130, fy: 470, s: 2.0 }],
      [9.3, { fx: 1215, fy: 472, s: 9, o: 0, blur: 12 }, inn],
    ]),
    round: <Press from={[752, 364]} to={[1218, 474]} at={8.72} />,
  },
  {
    take: "gpt", from: 9.0, to: 17.2, z: 4,
    clock: film(TAKES.gpt.report),
    cam: path([
      [9.0, { s: 0.7, o: 0, blur: 10, y: 60 }],
      [9.55, { s: 1.24, o: 1, blur: 0, y: 104 }, out],
      [10.5, { s: 1.27 }, linear],
      [11.3, { fx: 800, fy: 690, x: 0, y: 130, s: 2.0, rx: 5 }],
      [12.3, { s: 2.08 }, linear],
      [13.2, { fx: 760, fy: 470, x: 0, y: 0, s: 1.95, rx: 0, ry: -4 }],
      [15.6, { fx: 760, fy: 520, s: 2.15, ry: 3 }, linear],
      [16.35, { fx: 800, fy: 450, s: 1.3, ry: 0, y: 0 }],
      [16.95, { s: 0.16, x: -640, y: -40, rz: -14, o: 0 }, inn],
    ]),
  },
  {
    take: "files", from: 16.85, to: 24.35, z: 5,
    clock: film(TAKES.files.cut),
    cam: path([
      [16.85, { fx: 800, fy: 450, x: 1900, y: 60, s: 1.3, ry: -30, blur: 14 }],
      [17.5, { x: 0, y: 84, ry: 0, blur: 0 }, out],
      [19.6, { s: 1.42, ry: -5 }, linear],
      [21.6, { s: 1.47, ry: 5 }, linear],
      [23.6, { s: 1.52, ry: -4 }, linear],
      [24.3, { fx: 940, s: 5, blur: 16, o: 0 }, inn],
    ]),
  },
  {
    take: "gpt", from: 23.95, to: 27.5, z: 6,
    clock: film(TAKES.gpt.chat),
    cam: path([
      [23.95, { s: 0.6, o: 0, y: 100, blur: 8 }],
      [24.5, { s: 1.22, o: 1, y: 112, blur: 0 }, out],
      [26.6, { s: 1.29 }, linear],
      [27.2, { ry: 90, s: 1.12 }, inn],
      [27.5, { o: 0 }, linear],
    ]),
  },
  {
    take: "claude", from: 27.2, to: 30.1, z: 7,
    clock: film(TAKES.claude.cut),
    cam: path([
      [27.2, { ry: -90, s: 1.12, y: 112 }],
      [27.85, { ry: 0, s: 1.24 }, out],
      [29.35, { s: 1.3 }, linear],
      [30.0, { x: -1900, ry: 24, blur: 16 }, inn],
    ]),
  },
  {
    take: "word", from: 29.65, to: 33.1, z: 8,
    clock: film(TAKES.word.cut),
    cam: path([
      [29.65, { fx: TAKES.word.at[0], fy: TAKES.word.at[1], x: 1900, ry: -24, s: 1.12, y: 112, blur: 16 }],
      [30.3, { x: 0, ry: 0, blur: 0 }, out],
      [32.4, { s: 1.24 }, linear],
      [33.05, { y: -1250, rx: 24, blur: 12 }, inn],
    ]),
  },
  {
    take: "together", from: 32.7, to: 38.0, z: 9,
    clock: film(TAKES.together.cut),
    cam: path([
      [32.7, { y: 1250, rx: -24, s: 1.22, blur: 12 }],
      [33.4, { y: 108, rx: 0, blur: 0 }, out],
      [34.2, { s: 1.25 }, linear],
      [35.0, { fx: 945, fy: 465, s: 2.15, y: 30, ry: -5 }],
      [37.2, { s: 2.28, ry: 4 }, linear],
      [37.9, { s: 0.3, o: 0, ry: 0, y: 0, blur: 8 }, inn],
    ]),
    round: <Hands />,
  },
  {
    take: "plan", from: 37.55, to: 42.7, z: 10,
    clock: film(TAKES.plan.cut),
    cam: path([
      [37.55, { fx: 690, fy: TAKES.plan.at[1], s: 2.4, o: 0, blur: 12, y: 90 }],
      [38.2, { s: 1.16, o: 1, blur: 0, y: 104 }, out],
      [38.9, { s: 1.18 }, linear],
      [40.0, { s: 1.7, fx: TAKES.plan.near[0], fy: TAKES.plan.near[1], y: 40, ry: 6 }],
      [41.6, { s: 1.82, ry: 1 }, linear],
      [42.4, { s: 0.3, o: 0, rz: 8 }, inn],
    ]),
    round: <Tasks />,
  },
  {
    take: "gpt", from: 42.1, to: 45.5, z: 11,
    clock: film(TAKES.gpt.library),
    cam: path([
      [42.1, { s: 0.5, o: 0, y: 100, blur: 8, fx: 800, fy: 430 }],
      [42.7, { s: 1.24, o: 1, blur: 0, y: 116 }, out],
      [44.4, { s: 1.38, y: 100 }, linear],
      [45.15, { s: 0.02, y: 0, rz: 26, fy: 450 }, inn],
      [45.4, { o: 0 }, linear],
    ]),
  },
];

/** The light of each scene: two colours and where they stand. */
const LIGHT: [at: number, a: string, b: string][] = [
  [0, "#ff8a5c", "#f6b84e"], [3, "#9176e8", "#ffab4a"], [9, "#4f9fe6", "#48c997"], [17, "#ff647f", "#ffab4a"],
  [24, "#48c997", "#4f9fe6"], [27.3, "#ff8a5c", "#e8c07a"], [30, "#4f9fe6", "#9176e8"], [33, "#ff647f", "#ff8a5c"],
  [38, "#48c997", "#5fb8e8"], [42.3, "#9176e8", "#4f9fe6"], [45, "#9176e8", "#ff8a5c"],
];

function Light({ t }: { t: number }) {
  return (
    <AbsoluteFill style={{ background: "#fbfaf6" }}>
      {LIGHT.map(([at, a, b], index) => {
        const next = LIGHT[index + 1]?.[0] ?? 99;
        const on = seg(t, at - 0.35, at + 0.35) * (1 - seg(t, next - 0.1, next + 0.6));
        if (at === 0 ? t > next + 0.7 : on <= 0) return null;
        const k = t * 0.5 + index * 2.1;
        return (
          <AbsoluteFill key={at} style={{ opacity: at === 0 ? 1 - seg(t, next - 0.1, next + 0.6) : on, background: `
            radial-gradient(58% 78% at ${50 + 40 * Math.cos(k)}% ${46 + 40 * Math.sin(k * 0.9)}%, color-mix(in oklab, ${a} 62%, transparent), transparent),
            radial-gradient(54% 74% at ${50 - 42 * Math.cos(k * 0.8)}% ${54 - 38 * Math.sin(k)}%, color-mix(in oklab, ${b} 58%, transparent), transparent)` }} />
        );
      })}
    </AbsoluteFill>
  );
}

/** One ribbon of Spectra's light goes from each scene into the next. */
const SWEEPS: [at: number, d: string, width: number][] = [
  [9.0, "M-200 900C300 760 520 300 900 520S1500 900 2150 180", 90],
  [16.75, "M2150 260C1500 120 1300 860 860 640S200 160 -220 620", 120],
  [23.95, "M960 1300C300 1000 420 260 960 300S1700 760 2150 420", 90],
  [29.7, "M2200 860C1500 1000 1100 420 700 480S60 700 -220 300", 120],
  [32.75, "M420 1300C260 760 900 760 1040 480S1560 160 1500 -220", 110],
  [37.6, "M-220 260C420 60 640 760 1100 620S1700 180 2160 700", 90],
  [42.1, "M2160 1000C1600 600 1300 980 900 620S260 60 -220 240", 90],
];
function Ribbon({ t }: { t: number }) {
  return (
    <svg viewBox="0 0 1920 1080" style={{ position: "absolute", inset: 0, overflow: "visible" }}>
      <defs>
        <linearGradient id="spectrum" x1="0" x2="1" y1="0" y2="0.4">
          {["#ff647f", "#ffab4a", "#f6d75d", "#48c997", "#4f9fe6", "#9176e8", "#d070b8"].map((c, i) => <stop key={c} offset={i / 6} stopColor={c} />)}
        </linearGradient>
        <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="26" /></filter>
      </defs>
      {SWEEPS.map(([at, d, width]) => {
        const k = (t - at + 0.25) / 1.15;
        if (k <= 0 || k >= 1) return null;
        const head = glide(clamp(k * 1.25));
        const tail = glide(clamp(k * 1.25 - 0.25));
        const dash = { pathLength: 1, strokeDasharray: `${Math.max(0.0001, head - tail)} 2`, strokeDashoffset: -tail, fill: "none", stroke: "url(#spectrum)", strokeLinecap: "round" as const };
        return (
          <g key={at}>
            <path d={d} {...dash} strokeWidth={width} opacity={0.5} filter="url(#soft)" />
            <path d={d} {...dash} strokeWidth={width * 0.16} opacity={0.95} />
          </g>
        );
      })}
    </svg>
  );
}

/* ---- The first three seconds: five programs land round the title, and are pulled into one point. */
const Shown = ({ of }: { of: string }) => <Img src={staticFile(of)} style={{ display: "block", width: "100%", height: "100%" }} />;
const PILE: { body: ReactNode; w: number; h: number; x: number; y: number; s: number; r: number; from: [number, number] }[] = [
  { body: PLACES[0]!.body, w: 1240, h: 776, x: -590, y: -335, s: 0.6, r: -6, from: [-1700, -600] },
  { body: <Shown of="word.png" />, w: 921, h: 857, x: 600, y: -375, s: 0.62, r: 5, from: [1700, -700] },
  { body: PLACES[4]!.body, w: 1080, h: 776, x: -560, y: 340, s: 0.6, r: 5, from: [-1700, 800] },
  { body: <Shown of="chatgpt.png" />, w: 706, h: 1020, x: 560, y: 370, s: 0.56, r: -6, from: [1600, 900] },
];
function Problem({ t }: { t: number }) {
  if (t > 3.1) return null;
  return (
    <div style={{ position: "absolute", left: 960, top: 540 }}>
      {PILE.map((place, order) => {
        const { body, w, h } = place;
        const at = 0.05 + order * 0.22;
        const k = settle(clamp((t - at + 0.18) / 0.55));
        const pull = inn(clamp((t - 2.05 - order * 0.05) / 0.52));
        const spin = pull * (order % 2 ? 1 : -1);
        const x = mix(mix(place.from[0]!, place.x, k), 0, pull);
        const y = mix(mix(place.from[1]!, place.y, k), 0, pull) + Math.sin(t * 1.6 + order) * 5;
        return (
          <div key={order} style={{ position: "absolute", left: -w / 2, top: -h / 2, width: w, height: h, borderRadius: 12, overflow: "hidden", boxShadow: "0 50px 90px -30px rgb(60 40 30 / 0.45), 0 0 0 1px rgb(60 40 30 / 0.08)", zIndex: order,
            transform: `translate(${x}px, ${y}px) rotate(${place.r * (2 - k) + spin * 80}deg) scale(${mix(place.s * mix(1.35, 1, k), 0.01, pull)})`, opacity: clamp((t - at + 0.18) * 9) * (1 - clamp((pull - 0.9) * 10)) }}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

/** Light bursts where the pile went in and Home comes out, and where the Library becomes the prism. */
function Burst({ t, at, size = 1 }: { t: number; at: number; size?: number }) {
  const k = (t - at) / 0.9;
  if (k <= 0 || k >= 1) return null;
  const r = 60 + out(k) * 1250 * size;
  return (
    <>
      <div style={{ position: "absolute", left: 960 - 700, top: 540 - 700, width: 1400, height: 1400, opacity: bump(k * 1.1) * 0.95, background: "radial-gradient(closest-side, #fff, rgb(255 255 255 / 0.5) 34%, transparent)", scale: `${0.3 + out(k) * 0.9 * size}` }} />
      <div style={{ position: "absolute", left: 960 - r, top: 540 - r, width: r * 2, height: r * 2, borderRadius: "50%", opacity: 1 - k, background: "conic-gradient(from 200deg, #ff647f, #ffab4a, #f6d75d, #48c997, #4f9fe6, #9176e8, #d070b8, #ff647f)", maskImage: `radial-gradient(closest-side, transparent ${84 + k * 8}%, #000 ${93 + k * 5}%, transparent 100%)` }} />
    </>
  );
}

/** The two others in the deck: a friend and Spectra, each with their name, going to what they change. */
function Hands() {
  const t = useCurrentFrame() / useVideoConfig().fps;
  const T = TAKES.together.hands;
  const who = [
    { name: "Leo", hue: "#e4572e", at: track({ x: 0, y: 0 }, [[33.3, { x: 180, y: 720 }], [34.2, { x: T.leo[0], y: T.leo[1] }], [35.0, { x: T.leo[0] + 6, y: T.leo[1] + 4 }], [37.5, { x: T.leo[0] - 8, y: T.leo[1] - 6 }]]), says: t > 34.9 && t < 37.3 ? "can you add the total?" : "" },
    { name: "Spectra", hue: "#7c5ce0", at: track({ x: 0, y: 0 }, [[33.5, { x: 1420, y: 120 }], [34.4, { x: T.spectra[0], y: T.spectra[1] }], [35.8, { x: T.spectra[0] - 4, y: T.spectra[1] + 3 }], [36.3, { x: T.title[0], y: T.title[1] }], [37.0, { x: T.title[0] + 125, y: T.title[1] + 4 }]]), says: "" },
  ];
  return (
    <>
      {who.map(({ name, hue, at, says }) => {
        const { x, y } = at(t);
        return (
          <div key={name} style={{ position: "absolute", left: x, top: y, opacity: seg(t, 33.4, 33.8), filter: "drop-shadow(0 3px 5px rgb(40 25 60 / 0.25))" }}>
            <svg width="20" height="22" viewBox="0 0 20 22"><path d="M2 1.500 18 10l-7 2.200L7.600 19z" fill={hue} stroke="#fff" strokeWidth="1.600" strokeLinejoin="round" /></svg>
            <span style={{ position: "absolute", left: 14, top: 18, padding: "3px 10px 4px", borderRadius: 11, background: hue, color: "#fff", font: "550 13px/1.35 Figtree", whiteSpace: "nowrap" }}>{name}{says ? <span style={{ opacity: 0.95, fontWeight: 450 }}> · {says.slice(0, Math.floor(clamp((t - 34.9) / 0.8) * says.length))}</span> : null}</span>
          </div>
        );
      })}
    </>
  );
}

const POINTER = "M2 1.500 18 10l-7 2.200L7.600 19z";
/** The student's own pointer, going to a button and pressing it. */
function Press({ from, to, at }: { from: [number, number]; to: [number, number]; at: number }) {
  const t = useCurrentFrame() / useVideoConfig().fps;
  const k = seg(t, at - 0.95, at - 0.1);
  const ring = clamp((t - at) / 0.45);
  return (
    <>
      {t > at - 1 ? <span style={{ position: "absolute", left: 750, top: 363, width: 52, height: 40, background: "rgb(240 239 236)" }} /> : null}
      {ring > 0 && ring < 1 ? <span style={{ position: "absolute", left: to[0] - 60, top: to[1] - 60, width: 120, height: 120, borderRadius: "50%", border: "5px solid #4f9fe6", scale: `${0.15 + out(ring)}`, opacity: 1 - ring }} /> : null}
      {t > at - 1 ? (
        <div style={{ position: "absolute", left: mix(from[0], to[0], k), top: mix(from[1], to[1], k) - bump(k) * 46, scale: `${1 - 0.2 * bump((t - at + 0.1) / 0.24)}`, transformOrigin: "0 0" }}>
          <svg width="20" height="22" viewBox="0 0 20 22" style={{ display: "block" }}><path d={POINTER} fill="#4f9fe6" stroke="#fff" strokeWidth="2.200" strokeLinejoin="round" /></svg>
          <span style={{ position: "absolute", left: 17, top: 21, padding: "2px 7px 3px", borderRadius: "3px 7px 7px", background: "#4f9fe6", color: "#fff", font: "600 11.5px/1.2 Figtree" }}>You</span>
        </div>
      ) : null}
    </>
  );
}

/** The three things to do, flying into the free hours they were found. */
const TASKS: { text: string; time: string; to: [number, number]; from: [number, number] }[] = [
  { text: "Learn the flashcards", time: "20 min", to: [290, 477], from: [1240, 250] },
  { text: "Write up the yeast lab", time: "45 min", to: [420, 523], from: [1300, 420] },
  { text: "Do a past paper", time: "1 h", to: [553, 537], from: [1240, 590] },
];
function Tasks() {
  const t = useCurrentFrame() / useVideoConfig().fps;
  return (
    <>
      {TASKS.map(({ text, time, to, from }, index) => {
        const into = seg(t, 38.35 + index * 0.12, 38.9 + index * 0.12, settle);
        const k = seg(t, 39.35 + index * 0.17, 40.2 + index * 0.17);
        const gone = seg(t, 40.12 + index * 0.17, 40.32 + index * 0.17, linear);
        if (into <= 0 || gone >= 1) return null;
        return (
          <div key={text} style={{ position: "absolute", left: 0, top: 0, width: 250, marginLeft: -125, marginTop: -34, padding: "13px 18px 14px", borderRadius: 14, background: "#fff", borderLeft: "5px solid #4f9fe6", boxShadow: "0 18px 36px -14px rgb(30 50 90 / 0.4)", font: "600 17px/1.3 Figtree", color: "#24222a", opacity: into * (1 - gone),
            transform: `translate(${mix(from[0] + (1 - into) * 260, to[0], k)}px, ${mix(from[1], to[1], k) - bump(k) * 130}px) rotate(${bump(k) * -9}deg) scale(${mix(1, 0.44, k)})` }}>
            {text}<span style={{ display: "block", font: "450 14px/1.35 Figtree", color: "#77717c" }}>{time}</span>
          </div>
        );
      })}
    </>
  );
}

function Take({ shot, t }: { shot: Shot; t: number }) {
  if (t < shot.from || t >= shot.to) return null;
  const take = TAKES[shot.take];
  const c = shot.cam(t);
  const frame = Math.max(0, Math.min(take.frames - 1, Math.round(shot.clock(t) * take.fps)));
  // A little life while it is looked at, so the picture never stands still.
  const sway = Math.sin((t - shot.from) * 1.15) * 0.9;
  return (
    <div style={{ position: "absolute", zIndex: shot.z, left: 960 - c.fx, top: 540 - c.fy, width: 1600, height: 900, transformOrigin: `${c.fx}px ${c.fy}px`, opacity: c.o, filter: c.blur > 0.3 ? `blur(${c.blur}px)` : undefined,
      transform: `translate(${c.x}px, ${c.y}px) perspective(2200px) rotateX(${c.rx + sway * 0.5}deg) rotateY(${c.ry + sway}deg) rotate(${c.rz}deg) scale(${c.s})` }}>
      <Img src={staticFile(`takes/${shot.take}/${String(frame).padStart(4, "0")}.webp`)} style={{ position: "absolute", inset: 0, width: 1600, height: 900 }} />
      {shot.round}
    </div>
  );
}

type Line = { from: number; to: number; text: string; y: number; size?: number; lit?: [word: string, at: number][] };
const LINES: Line[] = [
  { from: -0.12, to: 2.0, text: "Your schoolwork is everywhere.", y: 540, size: 118 },
  { from: 3.0, to: 4.15, text: "See what to do next.", y: 92 },
  { from: 9.45, to: 11.0, text: "Pick up where you stopped.", y: 92 },
  { from: 17.15, to: 24.0, text: "Make anything from your notes.", y: 108 },
  { from: 24.3, to: 32.6, text: "Use it in ChatGPT, Claude and Word.", y: 92, lit: [["ChatGPT,", 24.6], ["Claude", 27.4], ["Word.", 30.0]] },
  { from: 33.1, to: 34.2, text: "Work on it together.", y: 88 },
  { from: 37.95, to: 39.5, text: "It finds time for the rest.", y: 92 },
  { from: 42.55, to: 44.85, text: "All in one place.", y: 92 },
];
const HUES = ["#4f9fe6", "#7a6ee6", "#c76bd0", "#ff647f", "#ff8a5c"];
function Titles({ t }: { t: number }) {
  return (
    <>
      {LINES.map(({ from, to, text, y, size = 88, lit }) => {
        if (t < from || t > to + 0.35) return null;
        const gone = clamp((t - to) / 0.3);
        const words = text.split(" ");
        return (
          <h1 key={text} style={{ position: "absolute", zIndex: 40, left: 60, right: 60, top: y, translate: `0 calc(-50% - ${inn(gone) * 46}px)`, margin: 0, textAlign: "center", whiteSpace: "nowrap", font: `500 ${size}px/1.1 Newsreader`, letterSpacing: "-0.024em", opacity: 1 - gone, filter: gone ? `blur(${gone * 8}px)` : undefined }}>
            {words.map((word, index) => {
              const k = clamp((t - from - index * 0.06) / 0.6);
              const e = settle(k);
              const own = lit?.find(([name]) => name === word);
              const quiet = lit && own ? 1 - 0.68 * (1 - seg(t, own[1] - 0.1, own[1] + 0.3)) : 1;
              const hop = own ? bump((t - own[1]) / 0.5) : 0;
              return (
                <span key={index} style={{ display: "inline-block", marginRight: "0.24em", opacity: clamp(k * 4) * quiet, translate: `0 ${(1 - e) * 0.9 - hop * 0.12}em`, rotate: `${(1 - e) * 5}deg`, transformOrigin: "0 100%", color: `color-mix(in oklab, #1c1a20 ${clamp((k - 0.35) / 0.65) * 100}%, ${HUES[Math.floor((index / words.length) * HUES.length)]})` }}>{word}</span>
              );
            })}
          </h1>
        );
      })}
    </>
  );
}

function Ending({ t }: { t: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const k = seg(t, 45.12, 45.85, settle);
  const spin = out(clamp((t - 44.95) / 2.3));
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, 900, 900);
    drawPrism(ctx, { ...REST_POSE, orientation: orientation(-0.46 - (1 - spin) * Math.PI * 5 + Math.sin(t) * 0.12, 0.2), hue: 0.08 + t * 0.1, spectrum: 1, glint: bump((t - 46.2) / 1.1) }, { x: 450, y: 450, size: 560, palette: PRISM_PALETTES.light, pixelRatio: 1, detail: "hero" });
  });
  if (t < 44.95) return null;
  const up = seg(t, 45.75, 46.45);
  const name = seg(t, 45.95, 46.6, arrive);
  const address = seg(t, 46.5, 47.0, arrive);
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 30 }}>
      <canvas ref={canvas} width={900} height={900} style={{ position: "absolute", left: 960 - 330, top: 540 - 330, width: 660, height: 660, translate: `0 ${-up * 170}px`, scale: `${0.1 + k * mix(0.95, 0.68, up)}`, opacity: clamp(k * 3) }} />
      <h1 style={{ position: "absolute", left: 0, right: 0, top: 596, margin: 0, textAlign: "center", font: "500 172px/1 Newsreader", letterSpacing: "-0.035em", color: "#1c1a20", opacity: name, translate: `0 ${(1 - name) * 60}px`, filter: name < 1 ? `blur(${(1 - name) * 12}px)` : undefined }}>Spectra</h1>
      <p style={{ position: "absolute", left: 0, right: 0, top: 800, margin: 0, textAlign: "center", font: "500 46px/1.2 Figtree", color: "#5b5560", opacity: address, translate: `0 ${(1 - address) * 24}px` }}>spectra.ink</p>
    </div>
  );
}

export function Launch() {
  const t = useCurrentFrame() / useVideoConfig().fps;
  const [held] = useState(() => delayRender("The letters"));
  useLayoutEffect(() => {
    const faces = ["500 90px Newsreader", "400 20px Newsreader", "500 20px Figtree", "600 20px Figtree", "400 20px Carlito", "700 20px Carlito", "400 14px 'Noto Sans'", "400 14px Inter"];
    void Promise.all(faces.map((face) => document.fonts.load(face))).then(() => continueRender(held));
  }, [held]);
  const shots = useMemo(() => SHOTS, []);
  return (
    <AbsoluteFill className="fl-root fl-launch wk-root" style={{ background: "#fbfaf6" } as CSSProperties}>
      <Light t={t} />
      <div style={{ position: "absolute", inset: 0, zIndex: 1 }}><Ribbon t={t} /></div>
      <Problem t={t} />
      <Burst t={t} at={2.5} />
      {shots.map((shot, index) => <Take key={index} shot={shot} t={t} />)}
      <Burst t={t} at={44.85} size={0.8} />
      
      <Ending t={t} />
      <Titles t={t} />
    </AbsoluteFill>
  );
}
