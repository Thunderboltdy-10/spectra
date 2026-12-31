import type { CSSProperties, ReactNode } from "react";
import { Img, staticFile } from "remotion";
import { ArrowUp, CreditCard, Search } from "lucide-react";
import { Icon } from "@/components/icons";
import { AppMark } from "@/app/landing/work/chatgpt-and-claude/chat";
import { Chrome, ManageBacMark } from "@/app/landing/work/outside/chrome";
import { WordTop } from "@/app/landing/work/outside/word";
import { DocumentTop } from "@/app/landing/work/workbars";
import { WorkFlap } from "@/features/spectra/work-units/finish/work-flap";
import { WordIcon } from "@/app/landing/work/desktop/marks";
import { PLACES } from "../places";
import { Cards, Deck, Diagram, Paper, Quiz, Sheet, Tick, TH, TW } from "./faces";
import { boxStyle, bump, clamp, display, DISPLAY, HUE, INK, kick, line, mix, Pointer, Pop, Prism, Roll, SANS, setLines, smooth, SOFT, SPECTRUM, spring, TIGHT, tr, trBox, useT, wide, width, Words, type Box, type Key } from "./kit";

export const LENGTH = 41.6;

/* ================= 0 to 5: four programs, and the four things to do that they become ================= */

const SLAM = [0.14, 0.7, 1.26, 1.8];
const PULL = (i: number) => 3.02 + i * 0.09;
const ROW = (i: number): Box => [1336, 436 + i * 112, 940, 104, 22, 0];
const OPEN = 5.65;
type Place = { w: number; h: number; x: number; y: number; s: number; turn: number; body: ReactNode; icon: "document" | "flashcards" | "quiz" | "slides"; color: string; title: string; line: string; act: string };
const Shown = ({ of }: { of: string }) => <Img src={staticFile(of)} style={{ display: "block", width: "100%", height: "100%" }} />;
const FROM: Place[] = [
  { w: 1240, h: 776, x: 400, y: 215, s: 0.6, turn: -6, body: PLACES[0]!.body, icon: "document", color: HUE.blue, title: "Finish your lab report", line: "Only the conclusion is left. It is due Monday.", act: "Open" },
  { w: 921, h: 857, x: 1540, y: 205, s: 0.58, turn: 5, body: <Shown of="word.png" />, icon: "slides", color: HUE.amber, title: "Check the group slides", line: "Leo changed two of them today.", act: "Open" },
  { w: 1080, h: 776, x: 390, y: 890, s: 0.6, turn: 5, body: PLACES[4]!.body, icon: "flashcards", color: HUE.purple, title: "Go over the three cards you missed", line: "They are all from Tuesday's notes.", act: "Start" },
  { w: 706, h: 1020, x: 1540, y: 900, s: 0.56, turn: -6, body: <Shown of="chatgpt.png" />, icon: "quiz", color: HUE.pink, title: "Take the respiration quiz", line: "You asked for it in ChatGPT yesterday.", act: "Start" },
];
/** Which row each program becomes. */
const LANDS = [0, 3, 1, 2];

function RowFace({ place, k }: { place: Place; k: number }) {
  return (
    <div style={{ position: "absolute", inset: 0, opacity: k }}>
      <span style={{ position: "absolute", left: 28, top: 28, color: place.color }}><Icon name={place.icon} size={46} /></span>
      <p style={{ position: "absolute", left: 102, top: 18, margin: 0, whiteSpace: "nowrap", font: `600 31px/1.1 ${SANS}`, color: INK }}>{place.title}</p>
      <p style={{ position: "absolute", left: 102, top: 57, margin: 0, whiteSpace: "nowrap", font: `450 25px/1.1 ${SANS}`, color: SOFT }}>{place.line}</p>
      <span style={{ position: "absolute", right: 30, top: 36, color: place.color, font: `600 28px/1.05 ${SANS}` }}>{place.act}</span>
    </div>
  );
}

/** Where window `i` is while it is a window, and the row it turns into. */
function fromBox(i: number, t: number): Box {
  const p = FROM[i]!;
  const at = SLAM[i]!;
  const k = spring(t - at, 1.45, 0.78);
  let x = p.x;
  let y = p.y;
  SLAM.forEach((hit, j) => {
    if (j <= i) return;
    const other = FROM[j]!;
    const d = Math.hypot(x - other.x, y - other.y) || 1;
    x += ((p.x - other.x) / d) * 30 * kick(t - hit - 0.1, 1.7, 5);
    y += ((p.y - other.y) / d) * 30 * kick(t - hit - 0.1, 1.7, 5);
  });
  const out = 1 + 0.07 * spring(t - 2.34, 2.4, 0.5);
  x = 960 + (x - 960) * out;
  y = 540 + (y - 540) * out;
  const s = p.s * mix(2.1, 1, k);
  const row = ROW(LANDS[i]!);
  const pull = spring(t - PULL(i), 1.75, 0.74);
  const arc = bump(clamp(pull)) * (i % 2 ? -150 : 150);
  return [
    mix(x + Math.sin(t * 2.1 + i * 2) * 7, row[0], pull), mix(y + Math.cos(t * 1.8 + i) * 7, row[1], pull) + arc,
    mix(p.w * s, row[2], pull), mix(p.h * s, row[3], pull), mix(12 * s, row[4], clamp(pull)), mix(p.turn * (2.4 - 1.4 * k), 0, pull),
  ];
}
export const rowOne = (t: number) => fromBox(0, t);

function Arrivals() {
  const t = useT();
  return (
    <>
      {[1, 2, 3, 0].map((i) => {
        if (i === 0 && t >= OPEN) return null;
        if (t < SLAM[i]! || t > OPEN + 1.65) return null;
        const p = FROM[i]!;
        let box = fromBox(i, t);
        // The others make way for the one that was pressed.
        const away = spring(t - OPEN - LANDS[i]! * 0.035, 1.5, 0.95);
        if (i) box = [box[0] + away * 900, box[1] + away * 420, box[2], box[3], box[4], box[5] + away * 16];
        const lift = i ? spring(t - 5.08, 2, 0.9) : 0;
        const up = i ? 0 : spring(t - 5.08, 2, 0.6);
        const pull = clamp(spring(t - PULL(i), 1.75, 0.74));
        const face = smooth(pull, 0.35, 0.75);
        const cover = Math.max(box[2] / p.w, box[3] / p.h);
        // On Home they are lines of a list; the one that is pointed at stands up from it.
        const shown = Math.max(1 - smooth(t, PULL(i) + 0.5, PULL(i) + 0.95), clamp(up * 1.6));
        return (
          <div key={i} style={{ ...boxStyle(box), zIndex: i ? i : 6, overflow: "hidden", background: `rgb(255 255 255 / ${shown})`, opacity: clamp((t - SLAM[i]!) * 14) * (1 - lift * 0.45), scale: `${1 + up * 0.045 - lift * 0.03 - bump((t - OPEN + 0.1) / 0.24) * (i ? 0 : 0.03)}`, boxShadow: `0 ${mix(50, 20 + up * 22, pull)}px ${mix(90, 40 + up * 40, pull)}px -26px rgb(60 40 60 / ${0.5 * shown}), 0 0 0 1px rgb(60 40 60 / ${0.07 * shown})` }}>
            {face < 1 ? <div style={{ position: "absolute", left: "50%", top: 0, width: p.w, height: p.h, marginLeft: -p.w / 2, transform: `scale(${cover})`, transformOrigin: "50% 0", opacity: 1 - face }}>{p.body}</div> : null}
            {face > 0 ? <RowFace place={p} k={face} /> : null}
          </div>
        );
      })}
      {FROM.map((p, i) => <Pop key={i} x={p.x + (p.x < 960 ? 330 : -270)} y={p.y + (p.y < 540 ? 190 : -190)} at={SLAM[i]! + 0.16} size={90} />)}
      {[0, 1, 2, 3].map((i) => <Pop key={i} x={ROW(LANDS[i]!)[0] - 419} y={ROW(LANDS[i]!)[1]} at={PULL(i) + 0.42} color={FROM[i]!.color} size={62} />)}
    </>
  );
}

const PAPER = "#f4f1ec";
function Evening() {
  const t = useT();
  if (t < 2.95 || t > OPEN + 1.25) return null;
  const k = spring(t - 3.02, 1.4, 0.85);
  const away = spring(t - OPEN, 1.3, 1);
  const due = smooth(t, 4.05, 4.5);
  const week = (i: number) => spring(t - 3.6 - i * 0.08, 1.8, 0.75);
  return (
    <div style={{ position: "absolute", left: 806, top: 60, width: 1060, height: 1100, borderRadius: 34, overflow: "hidden", background: PAPER, boxShadow: "0 60px 120px -40px rgb(60 40 90 / 0.45), 0 0 0 1.5px rgb(60 40 60 / 0.09)", transform: `translate(${away * 260}px, ${(1 - k) * 1000 + away * 240}px)`, opacity: 1 - clamp(away * 1.2) }}>
      <Words text="Good evening." x={56} y={46} size={100} at={3.18} />
      <p style={{ position: "absolute", left: 58, top: 166, margin: 0, whiteSpace: "nowrap", font: `450 30px/1.2 ${SANS}`, color: SOFT, opacity: smooth(t, 3.4, 3.7) }}>Your lab report is <span style={{ color: `color-mix(in oklab, #a5620b ${due * 100}%, ${SOFT})`, fontWeight: 600, backgroundImage: "linear-gradient(#e9a94a, #e9a94a)", backgroundRepeat: "no-repeat", backgroundPosition: "0 100%", backgroundSize: `${due * 100}% 4px`, paddingBottom: 3 }}>due on Monday.</span></p>
      <p style={{ position: "absolute", left: 58, top: 250, margin: 0, font: display(46), lineHeight: 1, letterSpacing: `${TIGHT}em`, opacity: smooth(t, 3.4, 3.7) }}>Your evening</p>
      <p style={{ position: "absolute", left: 58, top: 800, margin: 0, font: display(46), lineHeight: 1, letterSpacing: `${TIGHT}em`, opacity: smooth(t, 3.5, 3.8) }}>This week</p>
      <div style={{ position: "absolute", left: 54, top: 868, width: 950, height: 260, overflow: "hidden", borderRadius: 24, boxShadow: "0 0 0 1.5px rgb(60 40 60 / 0.12), 0 24px 40px -30px rgb(60 40 60 / 0.4)" }}>
        <div style={{ position: "absolute", left: 0, top: 0, width: 370, height: 260, background: "#fcfbf8", borderRight: "1.5px solid rgb(60 40 60 / 0.1)" }}>
          <b style={{ position: "absolute", left: 26, top: 14, font: display(72), lineHeight: 1, color: "#6a4de8" }}>15</b>
          <span style={{ position: "absolute", left: 118, top: 20, font: `600 25px/1.25 ${SANS}` }}>Tomorrow<br /><span style={{ color: SOFT, fontWeight: 450 }}>Friday</span></span>
        </div>
        {[["14", "Today", "Done for today"], ["16", "Sat", "Free"]].map(([n, day, what], i) => <p key={n} style={{ position: "absolute", left: 400, top: 18 + i * 68, margin: 0, display: "flex", alignItems: "baseline", gap: 18, font: `500 24px/1.2 ${SANS}`, color: SOFT, transform: `translateX(${(1 - week(i)) * 200}px)` }}><b style={{ font: display(38), color: INK }}>{n}</b><span style={{ width: 70, color: INK }}>{day}</span>{what}</p>)}
      </div>
    </div>
  );
}

/* ================= The report. One sheet, from the row that was pressed to the first tile of the strip ================= */

const ASK = 7.65;
const SENT = 8.52;
const CHART = 10.22;
const IN = 11.45;
const CLAUDE = 12.75;
const WORD = 13.95;
const STRIP = 15.05;

export const STEP = 1060;
const TURNS = [15.4, 16.6, 17.52, 18.3, 18.98];
export const stripX = (t: number) => tr(t, 0, TURNS.map((at, i) => [at, (i + 1) * STEP, 1.3 + i * 0.04, i === 4 ? 0.82 : 1] as Key));
/** How fast the strip goes by, for the blur. */
const stripV = (t: number) => Math.abs(stripX(t + 0.008) - stripX(t - 0.008)) / 0.016;

export const sheetBox = (t: number): Box => {
  const box = trBox(t, rowOne(OPEN), [
    [OPEN, [960, 640, 1360, 1180, 30, 0], 1.2, 0.9],
    [SENT + 0.1, [1290, 640, 1150, 1180, 30, 0], 1.5, 0.85],
    [IN, [1240, 745, 1100, 720, 0, 0], 1.4, 1],
    [WORD, [960, 745, 1110, 640, 4, 0], 1.6, 0.9],
    [STRIP, [960, 460, TW, TH, 30, 0], 1.6, 0.78],
  ]);
  box[0] -= stripX(t);
  return box;
};

const DOC = 1360;
const BAR = 180;
const LEFT = 130;
const TABLE = 960;
const END = 1200;
const GROW = 240;
const FULL = `450 36px ${SANS}`;
const LEAD = 58;
const HEATS = ["15 °C", "25 °C", "35 °C", "45 °C", "55 °C"];
const GAS = [4.2, 9.8, 17.5, 12.1, 2.3];

type Said = { text: string; at: number; from?: [col: number, row: 0 | 1]; ink?: string };
const say = (words: string, at: number, step: number, ink?: string): Said[] => words.split(" ").map((text, i) => ({ text, at: at + i * step, ink }));
const W0 = SENT + 0.42;
const SAID: Said[] = [
  ...say("Yeast respires fastest at", W0, 0.05), { text: "35 °C,", at: W0 + 0.36, from: [2, 0] }, ...say("where it made", W0 + 0.36, 0.05), { text: "17.5 cm³", at: W0 + 0.6, from: [2, 1] },
  ...say("of gas. At", W0 + 0.6, 0.05), { text: "15 °C", at: W0 + 0.84, from: [0, 0] }, ...say("it made only", W0 + 0.84, 0.05), { text: "4.2 cm³.", at: W0 + 1.08, from: [0, 1] },
  ...say("Above 35 °C its enzymes start to lose their shape.", IN + 0.75, 0.045, HUE.green),
  ...say("Next time I would test each one three times.", CLAUDE + 0.62, 0.045, HUE.orange),
  ...say("The balloon leaked a little at 45 °C.", WORD + 0.62, 0.06, HUE.blue),
];
let places: { x: number; y: number; w: number }[] | null = null;
const spots = () => (places ??= setLines(SAID.map(({ text }) => text), FULL, 1100, LEAD));

const cellX = (i: number) => 455 + i * 156;
const chartX = (i: number) => 260 + i * 215;
const chartY = (i: number) => TABLE + 350 - GAS[i]! * 17;

const scrollAt = (t: number) => tr(t, 0, [[OPEN + 0.42, 890, 1.15, 0.82], [SENT + 0.05, 800, 1.5, 0.9], [CHART, 905, 1.3, 1], [IN, 1255, 1.4, 1], [WORD, 1290, 1.5, 0.9], [STRIP, 960, 1.6, 0.9]]);

const METHOD = ["We mixed yeast with sugar and water in five flasks.", "Each flask had a balloon over the top to catch the gas.", "We kept them at five different temperatures for ten minutes.", "Then we measured how much gas was in each balloon."];

function Report() {
  const t = useT();
  if (t < OPEN || t > STRIP + 1.9) return null;
  const box = sheetBox(t);
  const s = box[2] / DOC;
  const k = clamp(spring(t - OPEN, 1.2, 0.9));
  const scroll = scrollAt(t);
  const m = spring(t - CHART, 1.5, 0.8);
  const grow = GROW * m;
  const word = spring(t - WORD, 1.6, 0.9) - spring(t - STRIP, 1.6, 0.9);
  const head = BAR * (1 - word);
  const typed = "Pick up where you stopped.";
  const letters = Math.round(typed.length * line(t, 6.5, 7));
  const wipe = smooth(t, 7.22, 7.4);
  const eat = 1 - smooth(t, ASK - 0.2, ASK);
  const gone = t > ASK;
  const caretX = LEFT + (gone ? 0 : wide(typed.slice(0, letters), 96) * eat);
  const spot = spots();
  const inside = clamp(spring(t - IN, 1.4, 1) - spring(t - WORD, 1.4, 1));
  const shade = 0.14 + 0.1 * bump((t - OPEN) / 0.8);
  return (
    <div style={{ ...boxStyle(box), zIndex: 8, overflow: "hidden", background: "#fff", boxShadow: `0 50px 100px -34px rgb(50 40 90 / ${(shade + 0.3) * (1 - inside)}), 0 0 0 1px rgb(60 40 60 / 0.07)` }}>
      <div style={{ position: "absolute", left: 0, top: 0, width: DOC, transform: `scale(${s})`, transformOrigin: "0 0" }}>
        <div style={{ position: "absolute", left: 0, top: head - scroll, width: DOC }}>
          <p style={{ position: "absolute", left: LEFT, top: 60, margin: 0, width: 1050, font: display(66), lineHeight: 1.06, letterSpacing: `${TIGHT}em`, opacity: smooth(t, OPEN + 0.08, OPEN + 0.25) }}>How does temperature change how fast yeast respires?</p>
          {METHOD.map((text, i) => {
            const c = spring(t - OPEN - 0.1 - i * 0.04, 2, 0.8);
            return <p key={i} style={{ position: "absolute", left: LEFT, top: 290 + i * 62, margin: 0, whiteSpace: "nowrap", font: FULL, opacity: clamp(c), transform: `translateY(${(1 - c) * 120}px)` }}><span style={{ display: "inline-block", width: 46, color: HUE.blue, fontWeight: 650 }}>{i + 1}</span>{text}</p>;
          })}
          <Flasks y={570} />
          <p style={{ position: "absolute", left: LEFT, top: TABLE - 78, margin: 0, font: display(50), letterSpacing: `${TIGHT}em` }}>Results</p>
          <Results m={m} />
          <p style={{ position: "absolute", left: LEFT, top: END + grow, margin: 0, font: display(50), letterSpacing: `${TIGHT}em` }}>Conclusion</p>
          {/* The title is typed where the student stopped. */}
          {t < ASK + 0.02 && letters > 0 ? (
            <div style={{ position: "absolute", left: LEFT, top: END + 78, height: 118, width: (wide(typed, 96) + 30) * eat, overflow: "hidden", marginLeft: -10, paddingLeft: 10 }}>
              <span style={{ position: "absolute", left: 0, top: 0, height: 118, width: (wide(typed, 96) + 20) * wipe * eat, borderRadius: 14, background: "#dcd3fb" }} />
              <p style={{ position: "absolute", left: 10, top: 10, margin: 0, whiteSpace: "pre", font: display(96), lineHeight: 1, letterSpacing: `${TIGHT}em` }}>{typed.slice(0, letters)}</p>
            </div>
          ) : null}
          {t > OPEN + 0.5 && t < ASK ? <i style={{ position: "absolute", left: caretX + 6, top: END + 80, width: 7, height: 104, borderRadius: 4, background: HUE.purple, opacity: letters > 0 && letters < typed.length ? 1 : t % 0.5 < 0.32 ? 1 : 0.25 }} /> : null}
          {/* What Spectra writes from the student's own numbers, and what is added in each of the other places. */}
          {SAID.map(({ text, at, from, ink }, i) => {
            if (t < at - 0.45) return null;
            const place = spot[i]!;
            const x = LEFT + place.x;
            const y = END + 84 + grow + place.y;
            if (from) {
              const go = spring(t - at + 0.42, 1.5, 0.8);
              const x0 = from[1] ? cellX(from[0]) : cellX(from[0]);
              const y0 = TABLE + (from[1] ? 108 : 26);
              const big = 1 + bump(clamp(go)) * 0.85;
              return <span key={i} style={{ position: "absolute", zIndex: 5, left: mix(x0, x, go), top: mix(y0, y, go) - bump(clamp(go)) * 70, padding: "2px 9px 4px", margin: "-2px -9px", borderRadius: 11, whiteSpace: "nowrap", font: `650 36px/1.25 ${SANS}`, color: "#14704e", background: "#d9f3e6", boxShadow: `0 ${bump(clamp(go)) * 26}px ${bump(clamp(go)) * 40}px -12px rgb(20 110 80 / 0.55)`, transform: `scale(${big}) rotate(${bump(clamp(go)) * -7}deg)` }}>{text}</span>;
            }
            if (ink && ink !== HUE.blue) {
              const go = spring(t - at + 0.4, 1.35, 0.82);
              if (go <= 0) return null;
              const arc = bump(clamp(go));
              const cool = 1 - smooth(t, at + 0.8, at + 1.3);
              return <span key={i} style={{ position: "absolute", zIndex: 6, left: mix(-LEFT - 150, x, go), top: mix(END - 190 + (i % 3) * 26, y, go) - arc * 60, whiteSpace: "nowrap", font: `${arc > 0.2 ? 600 : 450} 36px/1.25 ${SANS}`, color: `color-mix(in oklab, ${ink} ${cool * 100}%, ${INK})`, transform: `scale(${1 + arc * 0.9}) rotate(${arc * (i % 2 ? 7 : -7)}deg)` }}>{text}</span>;
            }
            const c = spring(t - at, 2.6, 0.7);
            if (c <= 0) return null;
            const fresh = ink ? 1 - smooth(t, at + 0.75, at + 1.3) : 0;
            return <span key={i} style={{ position: "absolute", left: x, top: y, whiteSpace: "nowrap", font: `450 36px/1.25 ${SANS}`, color: ink ? `color-mix(in oklab, ${ink} ${fresh * 100}%, ${INK})` : INK, opacity: clamp(c * 1.5), transform: `translateY(${(1 - c) * 30}px)` }}>{text}</span>;
          })}
        </div>
        <div style={{ position: "absolute", left: 0, top: -BAR * clamp(word), width: DOC, height: BAR, background: "#fff", boxShadow: "0 2px 0 #eceae6", opacity: smooth(k, 0.25, 0.75) * (1 - clamp(word * 1.5)) }} className="wk-doc-top v3-top"><div className="wk-doc-top-fit"><DocumentTop title="" /></div></div>
      </div>
      {/* The row's own icon and title go up to be the report's. */}
      <span style={{ position: "absolute", left: mix(28, 86 * s, k), top: mix(28, 27 * s, k) - BAR * clamp(word), width: mix(46, 30 * s, k), height: mix(46, 30 * s, k), color: HUE.blue }}><Icon name="document" size={mix(46, 30 * s, k)} /></span>
      <p style={{ position: "absolute", left: mix(102, 132 * s, k), top: mix(18, 24 * s, k) - BAR * clamp(word), margin: 0, whiteSpace: "nowrap", font: k < 0.4 ? `600 31px/1.1 ${SANS}` : display(33 * s), lineHeight: 1.1, opacity: k < 0.4 ? 1 - k * 2.4 : smooth(k, 0.4, 0.6) }}>{k < 0.4 ? "Finish your lab report" : "Yeast lab report"}</p>
      <p style={{ position: "absolute", left: 102, top: 57, margin: 0, whiteSpace: "nowrap", font: `450 25px/1.1 ${SANS}`, color: SOFT, opacity: 1 - clamp(k * 6) }}>Only the conclusion is left. It is due Monday.</p>
    </div>
  );
}

/** Five flasks with their balloons, blown up as the page goes past. */
function Flasks({ y }: { y: number }) {
  const t = useT();
  return (
    <svg style={{ position: "absolute", left: LEFT, top: y }} width="1100" height="270" viewBox="0 0 1100 270">
      {GAS.map((gas, i) => {
        const r = (16 + gas * 2.6) * spring(t - OPEN - 0.25 - i * 0.06, 1.8, 0.55);
        const x = 110 + i * 220;
        const c = ["#4f9fe6", "#48c997", "#f2b33d", "#ff8a5c", "#e4506e"][i]!;
        return (
          <g key={i}>
            <ellipse cx={x} cy={112 - r * 0.95} rx={Math.max(0, r * 0.88)} ry={Math.max(0, r)} fill={c} opacity="0.85" />
            <path d={`M${x - 14} 112h28v42l40 82q6 16-12 16h-84q-18 0-12-16l40-82z`} fill="#fff" stroke="#b9b4ad" strokeWidth="5" strokeLinejoin="round" />
            <path d={`M${x - 34} 200h68l16 34q4 12-8 12h-84q-12 0-8-12z`} fill={c} opacity="0.32" />
          </g>
        );
      })}
    </svg>
  );
}

/** The student's table, whose numbers go up to be the points of its own chart. */
function Results({ m }: { m: number }) {
  const t = useT();
  const c = clamp(m);
  const drawn = smooth(t, CHART + 0.28, CHART + 0.85);
  const points = GAS.map((_, i) => [chartX(i), chartY(i)] as const);
  const path = points.map(([x, y], i) => {
    if (!i) return `M${x} ${y}`;
    const [px, py] = points[i - 1]!;
    return `C${px + 95} ${py} ${x - 95} ${y} ${x} ${y}`;
  }).join("");
  return (
    <>
      <div style={{ position: "absolute", left: LEFT, top: TABLE, width: 1100, height: 176 + GROW * m, borderRadius: 20, boxShadow: "inset 0 0 0 2px #e4e2dd", background: `color-mix(in oklab, #f3faf6 ${c * 100}%, #fff)` }}>
        <i style={{ position: "absolute", left: 0, right: 0, top: 88, height: 2, background: "#e4e2dd", opacity: 1 - c }} />
        {["Water", "Gas (cm³)"].map((name, i) => <span key={name} style={{ position: "absolute", left: 32, top: 26 + i * 84, font: `600 32px/1.1 ${SANS}`, color: SOFT, opacity: 1 - c }}>{name}</span>)}
      </div>
      <svg style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }} width="1" height="1" fill="none">
        {[0, 1, 2, 3].map((i) => <path key={i} d={`M190 ${TABLE + 50 + i * 100}h1000`} stroke="#dcebe3" strokeWidth="2.500" pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - smooth(t, CHART + i * 0.05, CHART + 0.4 + i * 0.05)} />)}
        <path d={`${path}V${TABLE + 350}H${chartX(0)}Z`} fill={HUE.green} opacity={drawn * 0.13} />
        <path d={path} stroke={HUE.green} strokeWidth="9" strokeLinecap="round" pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - drawn} />
      </svg>
      {GAS.map((gas, i) => {
        const go = spring(t - CHART - i * 0.05, 1.6, 0.68);
        const [px, py] = points[i]!;
        const hit = bump((t - (W0 - 0.1)) / 0.5) * (i === 0 || i === 2 ? 1 : 0);
        return (
          <div key={i}>
            <i style={{ position: "absolute", left: px - 15, top: mix(TABLE + 128, py, go) - 15, width: 30, height: 30, borderRadius: 15, background: "#fff", boxShadow: `inset 0 0 0 8px ${HUE.green}`, transform: `scale(${clamp(go * 1.4)})` }} />
            <span style={{ position: "absolute", left: mix(cellX(i), px - 34, go), top: mix(TABLE + 110, py - 66, go), font: `600 34px/1.1 ${SANS}`, color: `color-mix(in oklab, #14704e ${clamp(c + hit) * 100}%, ${INK})` }}>{gas}</span>
            <span style={{ position: "absolute", left: mix(cellX(i), px - 40, go), top: mix(TABLE + 26, TABLE + 366, go), font: `600 ${mix(34, 28, clamp(go))}px/1.1 ${SANS}`, color: `color-mix(in oklab, ${SOFT} ${c * 100}%, ${INK})` }}>{HEATS[i]}</span>
          </div>
        );
      })}
    </>
  );
}

/* ================= The island: the caret opens into it ================= */

const PROMPT = "Finish it with my results.";
function Island() {
  const t = useT();
  if (t < ASK - 0.02 || t > IN + 0.8) return null;
  // The caret it comes out of, on the page.
  const top = 50 + BAR + END + 80 - 890;
  const [cx, cy, w, h, r] = trBox(t, [960 - 680 + LEFT + 9.5, top + 52, 8, 104, 4, 0], [
    [ASK, [960, 668, 1240, 150, 34, 0], 1.6, 0.74],
    [SENT + 0.04, [1290, 930, 640, 92, 22, 0], 1.6, 0.78],
    [IN - 0.1, [1290, 1240, 480, 90, 34, 0], 1.7, 1],
  ]);
  const small = clamp(spring(t - SENT - 0.04, 1.6, 0.9));
  const letters = Math.round(PROMPT.length * line(t, ASK + 0.18, ASK + 0.68));
  const size = mix(62, 34, small);
  const open = smooth(t, ASK + 0.06, ASK + 0.24);
  const sent = spring(t - SENT, 1.7, 0.9);
  const thinking = ["Reading your results", "Writing your conclusion", "Drawing the chart"][t < W0 + 0.1 ? 0 : t < CHART - 0.1 ? 1 : 2]!;
  return (
    <div style={{ ...boxStyle([cx, cy, w, h, r, 0]), zIndex: 20, overflow: "hidden", background: "#fcfbf8", boxShadow: `0 40px 90px -20px rgb(110 80 220 / 0.6), 0 0 0 ${2 - small * 0.5}px color-mix(in oklab, ${HUE.purple} 26%, #dfdbd3)` }}>
      <span style={{ position: "absolute", left: mix(34, 22, small), top: "50%", translate: "0 -50%", opacity: open }}><Prism size={mix(92, 58, small)} turn={(1 - open) * -3 + sent * Math.PI * 2 + small * (t - SENT) * 1.6} /></span>
      <p style={{ position: "absolute", left: 150, top: "50%", translate: `0 calc(-50% - ${sent * 130}px)`, margin: 0, whiteSpace: "pre", font: `500 ${size}px/1 ${SANS}`, letterSpacing: "-0.02em", opacity: open * (1 - clamp(sent * 1.6)) }}>{PROMPT.slice(0, letters)}<i style={{ display: "inline-block", width: 4, height: size * 0.95, marginLeft: 5, verticalAlign: "-0.12em", borderRadius: 2, background: HUE.purple }} /></p>
      <p key={thinking} style={{ position: "absolute", left: 98, top: "50%", translate: `0 calc(-50% + ${(1 - clamp(sent)) * 70}px)`, margin: 0, whiteSpace: "nowrap", font: `600 30px/1 ${SANS}`, opacity: small, backgroundImage: `linear-gradient(100deg, #8d86a0 30%, ${HUE.purple} 45%, #ff8a5c 52%, #8d86a0 66%)`, backgroundPosition: `${(1 - ((t * 0.9) % 1)) * 200 - 50}% 0`, backgroundSize: "260% 100%", backgroundClip: "text", color: "transparent" }}>{thinking}</p>
<span style={{ position: "absolute", right: mix(150, 92, small), top: "50%", translate: "0 -50%", display: "flex", gap: mix(34, 20, small), color: "#6d6673", opacity: open }}><Icon name="attach" size={mix(46, 28, small)} /><Icon name="mic" size={mix(46, 28, small)} /></span>
      <span style={{ position: "absolute", right: mix(28, 16, small), top: "50%", translate: "0 -50%", display: "grid", width: mix(94, 60, small), height: mix(94, 60, small), placeItems: "center", borderRadius: 60, color: "#5a3fd0", background: `color-mix(in oklab, #6a4de8 ${10 + 14 * clamp(letters / 6)}%, #fcfbf8)`, opacity: open, transform: `scale(${1 - bump((t - SENT + 0.13) / 0.26) * 0.25})` }}><ArrowUp size={mix(50, 32, small)} strokeWidth={2.2} /></span>
    </div>
  );
}

/* ================= The same page in other places ================= */

const Bubble = ({ at, me, bg, x = 0, children }: { at: number; me?: boolean; bg: string; x?: number; children: ReactNode }) => {
  const t = useT();
  const k = spring(t - at, 2.3, 0.62);
  return <div style={{ alignSelf: me ? "flex-end" : "flex-start", maxWidth: 420, boxSizing: "border-box", padding: me ? "18px 24px 20px" : "4px 6px", marginRight: x, borderRadius: 26, background: bg, font: `450 30px/1.32 ${SANS}`, color: INK, opacity: clamp(k * 1.6), transform: `translateY(${(1 - k) * 90}px) scale(${mix(0.7, 1, k)})`, transformOrigin: me ? "100% 100%" : "0 0" }}>{children}</div>;
};

function Elsewhere() {
  const t = useT();
  if (t < IN - 0.1 || t > STRIP + 1) return null;
  const come = spring(t - IN, 1.55, 0.76);
  const off = spring(t - STRIP, 1.5, 0.95);
  const flip = spring(t - CLAUDE, 1.45, 0.72);
  const word = spring(t - WORD, 1.55, 0.82);
  const claude = flip > 0.5;
  const y = (1 - come) * 900 + off * 1000;
  const page = claude ? "#faf9f5" : "#ffffff";
  return (
    <>
      <div style={{ position: "absolute", left: 100, top: 214 + y, width: 1720, height: 900, zIndex: 4, borderRadius: 26, background: "#e9ebef", boxShadow: "0 60px 120px -30px rgb(50 40 90 / 0.5), 0 0 0 1px rgb(60 40 60 / 0.08)" }} />
      <div style={{ position: "absolute", left: 100, top: 214 + y, width: 1720 / 1.32, height: 900 / 1.32, zIndex: 5, transform: "scale(1.32)", transformOrigin: "0 0", opacity: 1 - clamp(word * 2) }}>
        <Chrome tab={claude ? "Claude" : "ChatGPT"} mark={<AppMark app={claude ? "claude" : "chatgpt"} size={16} />} host={claude ? "claude.ai" : "chatgpt.com"} path=""><div style={{ height: "100%", background: page }} /></Chrome>
      </div>
      {/* Spectra, open beside the chat. */}
      <div style={{ position: "absolute", left: 682 + (1 - come) * 900, top: 334 + off * 1000, width: 1118, height: 790, zIndex: 6, borderRadius: 18, background: "#fff", boxShadow: "0 0 0 1.5px #e3e0d9, 0 20px 40px -26px rgb(60 40 60 / 0.4)", opacity: 1 - clamp(word * 2) }}>
        <span style={{ position: "absolute", left: 24, top: 9, font: `400 34px/1 ${SANS}`, color: "#4b4650" }}>×</span>
        <b style={{ position: "absolute", left: 0, right: 0, top: 14, textAlign: "center", font: `600 23px/1 ${SANS}` }}>Spectra</b>
      </div>
      {/* The conversation is a card with one on each side. */}
      <div style={{ position: "absolute", left: 100 - (1 - come) * 700 - word * 760, top: 322 + off * 1000, width: 572, height: 792, zIndex: 9, transform: `perspective(1500px) rotateY(${flip * 180 + (1 - come) * -50}deg)`, transformStyle: "preserve-3d" }}>
        {(["chatgpt", "claude"] as const).map((app, side) => {
          const at = side ? CLAUDE + 0.12 : IN + 0.22;
          return (
            <div key={app} style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", gap: 22, padding: "104px 32px 0", boxSizing: "border-box", background: side ? "#faf9f5" : "#fff", backfaceVisibility: "hidden", transform: side ? "rotateY(180deg)" : undefined }}>
              <b style={{ position: "absolute", left: 32, top: 30, font: `${side ? 550 : 600} 27px/1 ${SANS}` }}>{side ? "Lab report" : "ChatGPT"}<span style={{ marginLeft: 8, color: SOFT, fontWeight: 400 }}>⌄</span></b>
              <span style={{ position: "absolute", right: 32, top: 20, padding: "11px 18px 12px", borderRadius: side ? 12 : 24, boxShadow: side ? "0 0 0 1.5px #dcd8ce" : undefined, font: `500 23px/1 ${SANS}` }}>Share</span>
              <Bubble at={at} me bg={side ? "#f0eee6" : "#f4f4f4"}>{side ? "What could I do better next time?" : "Say why it falls after 35 °C."}</Bubble>
              <Bubble at={at + 0.34} bg="transparent"><span style={{ font: side ? `400 31px/1.32 ${DISPLAY}` : undefined }}>{side ? "I added it to your lab report." : "Done. It's in your lab report."}</span></Bubble>
              {side ? <Bubble at={at + 0.5} bg="transparent"><AppMark app="claude" size={38} /></Bubble> : null}
              <div style={{ position: "absolute", left: 26, right: 26, bottom: 104, height: side ? 128 : 84, borderRadius: side ? 26 : 42, background: "#fff", boxShadow: "0 0 0 1.5px #e3e0da, 0 14px 30px -18px rgb(60 40 60 / 0.35)" }}><span style={{ position: "absolute", left: side ? 28 : 72, top: side ? 24 : 26, color: SOFT, font: `450 28px/1.1 ${SANS}` }}>{side ? "Reply to Claude" : "Ask anything"}</span><span style={{ position: "absolute", left: 26, top: side ? 76 : 22, font: `300 40px/1 ${SANS}`, color: "#4b4650" }}>+</span><i style={{ position: "absolute", right: 14, bottom: 14, display: "grid", width: 56, height: 56, placeItems: "center", borderRadius: side ? 16 : 28, background: side ? "#d97757" : "#0d0d0d", color: "#fff" }}><ArrowUp size={30} /></i></div>
            </div>
          );
        })}
      </div>
      {/* Word's own bars come down over the same page. */}
      {word > 0.01 ? <div className="fl-ribbon" style={{ position: "absolute", left: 100, top: 214, width: 1720, height: 206, zIndex: 13, overflow: "hidden", borderRadius: "26px 26px 0 0", background: "#f3f3f3", boxShadow: "0 20px 30px -22px rgb(40 40 60 / 0.5)", transformOrigin: "50% 0", transform: `translateY(${-off * 700}px) perspective(1400px) rotateX(${(1 - word) * -92}deg)` }}><div style={{ width: 1290, height: 154, transform: "scale(1.334)", transformOrigin: "0 0" }}><WordTop name="Yeast lab report" os="windows" font="Figtree" /></div></div> : null}
    </>
  );
}

/* ================= The strip: what it can be turned into ================= */

function Strip() {
  const t = useT();
  if (t < STRIP || t > GROWS + 1) return null;
  const x = stripX(t);
  const fast = Math.min(26, stripV(t) / 330);
  const faces = [null, <Cards key={1} at={TURNS[0]! + 0.12} />, <Quiz key={2} at={TURNS[1]! + 0.12} />, <Sheet key={3} at={TURNS[2]! + 0.2} />, <Diagram key={4} at={TURNS[3]! + 0.2} />];
  return (
    <>
      <svg width="0" height="0" style={{ position: "absolute" }}><filter id="rush" x="-30%" width="160%" y="-5%" height="110%"><feGaussianBlur stdDeviation={`${fast.toFixed(1)} 0`} /></filter></svg>
      {faces.map((face, i) => {
        const at = 960 + i * STEP - x - spring(t - GROWS, 1.6, 0.9) * 620;
        if (!face || at < -700 || at > 2700) return null;
        const d = (at - 960) / STEP;
        const come = spring(t - STRIP - 0.1, 1.5, 0.85);
        return <div key={i} style={{ position: "absolute", left: at - TW / 2 + (1 - come) * 900, top: 460 - TH / 2, width: TW, height: TH, zIndex: 7, borderRadius: 30, filter: fast > 0.8 ? "url(#rush)" : undefined, transform: `perspective(1800px) rotateY(${clamp(d, -1, 1) * -26}deg) scale(${1 - Math.min(1, Math.abs(d)) * 0.1}) rotate(${clamp(d, -1, 1) * 1.5}deg)`, boxShadow: i === 1 ? undefined : "0 50px 90px -34px rgb(50 40 90 / 0.5), 0 0 0 1px rgb(60 40 60 / 0.07)" }}>{face}</div>;
      })}
    </>
  );
}

/* ================= The last tile opens into the slide, which goes into the Work with the rest ================= */

const GROWS = 19.65;
const STAGES = 20.1;
const DRAG = 21.3;
const WORK = 22.85;
const TUCK = 24.2;
const KNOWS = 25.4;
const NEAR = 27.2;
const EACH = 0.62;
const WEEK = 29.4;
const SWEEP = 31.25;
const SWEPT = 33.05;
const FIN = 33.25;
const WALL = 35.7;
const NAME = 37.45;

/* The Work, as the Library draws it (spectra-work-units.css): 380 by 268, a back, what it holds, and a front cut for the thumb. */
const PW = 380;
const PH = 268;
const FACE = [169, 132] as const;
/** Where it is, and how big. Everything in it is placed from here. */
const SHUT_Y = 712;
const sleeveAt = (t: number) => ({
  x: 960,
  y: tr(t, 1650, [[WORK + 0.05, 733, 1.2, 0.86], [NEAR, 640, 1.1, 0.95], [WEEK + 0.62, 1700, 0.95, 1], [FIN, SHUT_Y, 1.1, 0.9]]) + IN_AT.reduce((sum, at) => sum + 13 * kick(t - at - 0.16, 1.9, 6), 0),
  q: 2.37 * (tr(t, 1, [[NEAR, 0.66, 1.1, 0.9], [WEEK + 1.4, 1, 3, 1]]) + 0.035 * bump((t - NEAR - 0.1) / 0.45)) * (1 - 0.03 * bump((t - WEEK + 0.12) / 0.24)),
});
/** When each paper drops in: the results and the cards right down, then the report and the slides, which stand out of it. */
const IN_AT = [TUCK + 0.52, TUCK, TUCK + 0.26, TUCK + 0.8];
const FAN = [[-640, 420, -8], [-216, 384, -3], [216, 384, 3], [640, 420, 8]] as const;
const KEPT = [[-89.5, 66, -1.1], [-44, 178, 1.5], [46, 182, -1.5], [89.5, 71, 0.8]] as const;
/** It lifts a little, turns upright over the mouth, and goes down between the back and the front. */
const dropped = (i: number, t: number) => spring(t - IN_AT[i]!, 1.55, 0.74);
function paperAt(i: number, t: number): Box {
  const { x, y, q } = sleeveAt(t);
  const over = spring(t - IN_AT[i]! + 0.34, 1.7, 0.95);
  const k = dropped(i, t);
  const [kx, ky, kr] = KEPT[i]!;
  const [fx, fy, fr] = FAN[i]!;
  const tuck = i === 1 || i === 2 ? 0 : smooth(t, FIN + 0.95, FIN + 1.35) * 118;
  const rise = t < NEAR ? Math.sin(t * 2 + i * 1.4) * 5 * (1 - over) : 0;
  return [mix(960 + fx, x + kx * q, over), mix(fy + rise - 34 * bump(clamp(over)), y + (ky + tuck - PH / 2) * q, k), FACE[0] * q, FACE[1] * q, 7 * q, mix(fr, kr, over)];
}
/** How far the mouth stands open. */
const mouth = (t: number) => smooth(t, TUCK - 0.25, TUCK + 0.1) * (1 - smooth(t, TUCK + 1.02, TUCK + 1.4)) + smooth(t, WEEK - 0.02, WEEK + 0.2) * (1 - smooth(t, FIN + 0.98, FIN + 1.2));
/** Each turns over in the air to the face the Library shows. */
const flipped = (i: number, t: number) => smooth(t, IN_AT[i]! - 0.42, IN_AT[i]! + 0.02);
const toward = (a: Box, b: Box, k: number) => a.map((v, i) => mix(v, b[i]!, k)) as Box;

const slideBox = (t: number): Box => {
  const box = trBox(t, [960 + 5 * STEP, 460, TW, TH, 30, 0], [[GROWS, [960 + 5 * STEP, 620, 1280, 740, 34, 0], 1.25, 0.88]]);
  box[0] -= stripX(t);
  const into = paperAt(3, t);
  into[3] = mix((into[2] * 740) / 1280, into[3], clamp(dropped(3, t)));
  return toward(box, into, spring(t - WORK, 1.15, 0.92));
};

const STAGE = [["1", "Glycolysis", "Cytoplasm", 0, "2 ATP"], ["2", "Link reaction", "Matrix", 2, "2 CO₂"], ["3", "Krebs cycle", "Matrix", 1, "2 ATP, 6 NADH"], ["4", "Electron transport", "Cristae", 3, "about 28 ATP"]] as const;
const slotX = (slot: number) => 516 + slot * 296;
/** The four cards on the slide, as if it had the whole stage. */
function cardBox(i: number, t: number): Box {
  const deal = spring(t - STAGES - i * 0.07, 1.45, 0.76);
  let at = slotX(STAGE[i]![3]);
  if (i === 1) at = tr(t, slotX(2), [[DRAG, slotX(1), 1.05, 0.95]]);
  if (i === 2) at = tr(t, slotX(1), [[DRAG + 0.22, slotX(2), 1.5, 0.78]]);
  const held = i === 1 ? bump(line(t, DRAG - 0.12, DRAG + 0.72)) : 0;
  return [mix(1330, at, deal), mix(560, 690, deal) - held * 30, mix(60, 272, deal), mix(60, 380, deal), 26, (1 - deal) * 40 - held * 4];
}

function Slide() {
  const t = useT();
  if (t < TURNS[3]! - 0.3 || flipped(3, t) >= 0.5) return null;
  const box = slideBox(t);
  const flip = flipped(3, t) * 180;
  const placed = boxStyle(box);
  const [, , w, h] = box;
  const wipe = spring(t - STAGES + 0.12, 1.1, 1);
  const more = ", about 32 ATP";
  const n = Math.round(more.length * line(t, DRAG + 0.5, DRAG + 1.05));
  const fast = t < GROWS ? Math.min(26, stripV(t) / 330) : 0;
  return (
    <div style={{ ...placed, transform: `${placed.transform ?? ""} perspective(1600px) rotateY(${flip}deg)`, zIndex: t > WORK ? 13 : 8, overflow: "hidden", filter: fast > 0.8 ? "url(#rush)" : undefined, background: "#fff", boxShadow: "0 50px 90px -34px rgb(50 40 90 / 0.5), 0 0 0 1px rgb(60 40 60 / 0.08)" }}>
      {t < STAGES + 1.2 ? <div style={{ position: "absolute", left: 0, top: 0, width: TW, height: TH, transform: `scale(${w / TW}, ${h / TH})`, transformOrigin: "0 0" }}><Deck k={spring(t - TURNS[4]! - 0.1, 1, 1)} /></div> : null}
      {/* The slide after it opens out of the circle on the first. */}
      {t > STAGES - 0.15 ? (
        <div style={{ position: "absolute", left: 0, top: 0, width: 1280, height: 740, transform: `scale(${w / 1280})`, transformOrigin: "0 0", background: "#fff", clipPath: wipe < 0.999 ? `circle(${wipe * 1500}px at 79% 46%)` : undefined }}>
          <p style={{ position: "absolute", left: 60, top: 54, margin: 0, whiteSpace: "pre", font: `700 68px/1 ${SANS}`, letterSpacing: "-0.03em", transform: `translateX(${(1 - spring(t - STAGES - 0.05, 1.5, 0.82)) * 500}px)` }}>Four stages{more.slice(0, n)}{t > DRAG + 0.4 && t < DRAG + 1.45 ? <i style={{ display: "inline-block", width: 5, height: 66, marginLeft: 6, verticalAlign: "-0.13em", background: HUE.purple }} /> : null}</p>
          {STAGE.map(([no, name, part, , made], i) => {
            const b = cardBox(i, t);
            const dark = i === 3;
            const held = i === 1 ? bump(line(t, DRAG - 0.12, DRAG + 0.72)) : 0;
            return (
              <div key={no} style={{ ...boxStyle([b[0] - 320, b[1] - 250, b[2], b[3], b[4], b[5]]), zIndex: i === 1 ? 2 : 1, overflow: "hidden", background: dark ? "#c0325c" : "#ffdfe6", color: dark ? "#fff" : "#5e1730", boxShadow: `0 ${10 + held * 40}px ${20 + held * 40}px -14px rgb(90 30 60 / ${0.18 + held * 0.35})` }}>
                <div style={{ position: "absolute", left: 26, top: 26 }}>
                  <b style={{ display: "block", font: `700 62px/1 ${SANS}` }}>{no}</b>
                  <b style={{ display: "block", width: 230, marginTop: 34, font: `650 32px/1.12 ${SANS}` }}>{name}</b>
                  <span style={{ display: "block", marginTop: 16, whiteSpace: "nowrap", font: `450 25px/1.2 ${SANS}`, opacity: 0.8 }}>{part}</span>
                </div>
                <span style={{ position: "absolute", left: 26, top: 318, whiteSpace: "nowrap", font: `500 25px/1.2 ${SANS}` }}>{made}</span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/* ================= A Work: a pouch that all there is for one thing goes into ================= */

/** A paper as the Library shows it standing out of a Work: its colour along the top, its name, and how it starts. */
function Face({ hue, name, children }: { hue: string; name: string; children?: ReactNode }) {
  return (
    <div style={{ position: "relative", width: FACE[0], height: FACE[1], boxSizing: "border-box", overflow: "hidden", padding: "11px 11px 0", borderRadius: "7px 7px 0 0", background: "#f6f4ef", boxShadow: `inset 0 3px 0 ${hue}, 0 0 0 1px color-mix(in oklab, ${hue} 18%, #dfdbd3), 0 6px 14px -8px rgb(52 40 28 / 0.4)` }}>
      <p style={{ margin: 0, font: `500 13.5px/1.2 ${DISPLAY}`, color: INK }}>{name}</p>
      <div style={{ marginTop: 5, font: `400 10.5px/1.4 ${DISPLAY}`, color: "#58524b" }}>{children}</div>
    </div>
  );
}
const KeptReport = () => <Face hue={HUE.blue} name="Yeast lab report"><b style={{ fontWeight: 650, color: INK }}>How does temperature change how fast yeast respires?</b><br />Results<br />The yeast made the most carbon dioxide at 35 °C.</Face>;
const KeptSlides = () => (
  <Face hue="#cf5a2a" name="Respiration slides">
    <div style={{ position: "relative", height: 86, borderRadius: 5, background: "#fff", boxShadow: "0 0 0 1px #e5e1d9", font: `700 9px/1 ${SANS}`, color: INK }}><span style={{ position: "absolute", left: 9, top: 9 }}>Four stages, about 32 ATP</span>{[0, 1, 2, 3].map((i) => <i key={i} style={{ position: "absolute", left: 9 + i * 33, top: 25, width: 29, height: 40, borderRadius: 5, background: i === 3 ? "#c0325c" : "#ffdfe6" }} />)}</div>
  </Face>
);
const KeptResults = () => (
  <Face hue={HUE.green} name="Yeast lab results">
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", font: `500 11px/1 ${SANS}` }}>{["Water", "Gas", "15", "4.2", "25", "9.8", "35", "17.5"].map((c, i) => <span key={i} style={{ padding: "5px 8px", background: i < 2 ? "#e6f1ea" : "#fff", boxShadow: "0 0 0 0.5px #dfe5e0" }}>{c}</span>)}</div>
  </Face>
);
const KeptCards = ({ name = "Respiration cards" }: { name?: string }) => (
  <Face hue="#6a4de8" name={name}>
    <div style={{ position: "relative", margin: "3px 14px 0", height: 80 }}>{[2, 1, 0].map((i) => <i key={i} style={{ position: "absolute", inset: 0, borderRadius: 7, background: "#fff", boxShadow: "0 0 0 1px #e0dbe9, 0 3px 6px -3px rgb(52 40 80 / 0.3)", transform: `translate(${i * 4}px, ${i * 2}px) rotate(${i * 2}deg)` }} />)}<span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: "0 12px", textAlign: "center", font: `500 12px/1.25 ${DISPLAY}`, color: INK }}>What is respiration for?</span></div>
  </Face>
);
const Written = ({ name, lead, text, hue = HUE.blue }: { name: string; lead: string; text: string; hue?: string }) => <Face hue={hue} name={name}><b style={{ fontWeight: 650, color: INK }}>{lead}</b><br />{text}</Face>;

type Kept = { name: string; due: string; soon?: boolean; done: string; next: string; more?: string; a: string; b: string; over?: string };
const OURS: Kept = { name: "Yeast lab report", due: "Due Monday", soon: true, done: "The report and slides are done.", next: "Practise presenting them.", more: "2 more", a: "#3f86c9", b: "#cf6a3a", over: "Handed in on Monday, with 4 things in it." };
const TEST: Kept = { name: "Biology test", due: "Due Monday", soon: true, done: "You know 5 of the 8 cards.", next: "Take the quiz.", more: "2 more", a: "#3f86c9", b: "#7c5ce0" };
const ESSAY: Kept = { name: "History essay", due: "Due 28 Jan", done: "Two sources are read.", next: "Write the opening.", a: "#c98a2a", b: "#3f86c9" };

function PouchBack({ of }: { of: Kept }) {
  return <div style={{ position: "absolute", inset: "26px 0 0", borderRadius: 16, background: `linear-gradient(rgb(52 40 28 / 0), rgb(52 40 28 / 0.13) 46%), linear-gradient(100deg, color-mix(in oklab, ${of.a} 24%, #fcfbf8), color-mix(in oklab, ${of.b} 24%, #fcfbf8))`, boxShadow: `0 0 0 1px color-mix(in oklab, ${of.a} 26%, #dfdbd3), 0 24px 40px -24px rgb(52 40 28 / 0.55)` }} />;
}
/** The front. `open` leans its edge out; `shut` is how far it is finished, when its words stand in the middle under the seal. */
function PouchFront({ of, open = 0, shut = 0, at }: { of: Kept; open?: number; shut?: number; at: number }) {
  const t = useT();
  const ours = of === OURS;
  const mark = (from: number, color: string) => ({ backgroundImage: `linear-gradient(${color}, ${color})`, backgroundRepeat: "no-repeat", backgroundSize: `${smooth(t, from, from + 0.45) * 100}% 100%`, borderRadius: 3, padding: "1px 3px 2px", margin: "0 -3px" });
  const line_ = "color-mix(in oklab, " + of.a + " 26%, rgb(52 40 28 / 0.3))";
  const press = ours ? bump((t - WEEK + 0.12) / 0.24) : 0;
  const nameW = wide(of.name, 28);
  const shine = smooth(t, FIN + 1.75, FIN + 2.3);
  const due = spring(t - at, 1.8, 0.7);
  const font = `450 14.6px/1.5 ${SANS}`;
  return (
    <div style={{ position: "absolute", inset: 0, transformOrigin: "50% 100%", transform: `perspective(900px) rotateX(${-open * 17}deg)` }}>
      <div style={{ position: "absolute", inset: "98px 0 0", filter: `drop-shadow(0 0 0.5px ${line_}) drop-shadow(0 0 0.5px ${line_}) drop-shadow(0 ${-5 - open * 5}px ${7 + open * 5}px rgb(52 40 28 / ${0.14 + open * 0.12}))` }}>
        <div style={{ position: "absolute", inset: 0, borderRadius: "14px 14px 16px 16px", background: `radial-gradient(52% 84px at 26% 0, color-mix(in oklab, ${of.a} 19%, transparent), transparent), radial-gradient(52% 84px at 74% 0, color-mix(in oklab, ${of.b} 19%, transparent), transparent), #fcfbf8`, WebkitMaskImage: "radial-gradient(ellipse 30px 13px at 50% 0, transparent 97%, #000 100%)", maskImage: "radial-gradient(ellipse 30px 13px at 50% 0, transparent 97%, #000 100%)" }} />
        {ours && shine > 0 && shine < 1 ? <div style={{ position: "absolute", inset: 0, borderRadius: "14px 14px 16px 16px", background: `linear-gradient(105deg, transparent 38%, rgb(255 255 255 / 0.95) 49%, #ffd9c4 54%, transparent 64%) ${130 - shine * 260}% 0 / 240% 100% no-repeat` }} /> : null}
      </div>
      <p style={{ position: "absolute", left: mix(22, (PW - nameW) / 2, shut), top: mix(128, 150, shut), margin: 0, whiteSpace: "nowrap", font: display(28), lineHeight: 1.1, letterSpacing: `${TIGHT}em`, color: INK }}>{of.name}</p>
      <span style={{ position: "absolute", right: 22, top: 138, font: `550 14px/1 ${SANS}`, color: of.soon ? "#b67616" : SOFT, opacity: 1 - clamp(shut * 3), transform: `scale(${due})`, transformOrigin: "100% 50%" }}>{of.due}</span>
      <p style={{ position: "absolute", left: 22, top: 170, width: 338, margin: 0, font, color: "#6d6673", opacity: 1 - clamp(shut * 3) }}><span style={ours ? mark(KNOWS + 0.3, "#cdeedd") : undefined}>{of.done}</span> <b style={{ fontWeight: 550, color: INK }}>{ours ? <><span style={mark(KNOWS + 0.95, "#ffdca3")}>Next: Practise</span><br /><span style={mark(KNOWS + 1.2, "#ffdca3")}>presenting them.</span></> : `Next: ${of.next}`}</b></p>
      <div style={{ position: "absolute", left: 24, right: 22, top: 230, display: "flex", height: 24, alignItems: "center", font: `500 14.6px/1 ${SANS}`, color: "#6d6673", opacity: 1 - clamp(shut * 3) }}>
        <span style={{ display: "flex", alignItems: "center", gap: 8, margin: "-6px -10px", padding: "6px 10px", borderRadius: 9, color: INK, fontWeight: 600, background: ours ? `rgb(106 77 232 / ${smooth(t, WEEK - 0.35, WEEK - 0.15) * 0.14})` : undefined, transform: `scale(${1 - press * 0.1})` }}><Icon name="play" size={16} />Continue</span>
        <span style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: 24 }}><Icon name="ways" size={16} />Other ideas</span>
        {of.more ? <span style={{ marginLeft: "auto", fontSize: 13.5 }}>{of.more}</span> : null}
      </div>
      {shut > 0 ? <p style={{ position: "absolute", left: 0, right: 0, top: 190, margin: 0, textAlign: "center", font, color: "#6d6673", opacity: smooth(shut, 0.5, 1) }}><b style={{ fontWeight: 600, color: INK }}>Finished.</b> {of.over}</p> : null}
    </div>
  );
}
/** The app's own flap and seal, that close a Work when it is finished. */
const Flap = ({ of, fold, seal }: { of: Kept; fold: number; seal: number }) => <div style={{ position: "absolute", inset: "26px 0 0", "--sleeve-a": of.a, "--card-paper": "#fcfbf8", "--fold": fold, "--seal": seal } as CSSProperties}><WorkFlap /></div>;

/** A whole one, for the ones beside ours and on the wall at the end. It is drawn around its own middle. */
function Whole({ of, faces, at, shut = 0 }: { of: Kept; faces: ReactNode[]; at: number; shut?: number }) {
  const t = useT();
  return (
    <div style={{ position: "absolute", left: -PW / 2, top: -PH / 2, width: PW, height: PH }}>
      <PouchBack of={of} />
      {shut ? null : faces.map((face, i) => <div key={i} style={{ position: "absolute", left: 16 + i * 179, top: (i ? 5 : 0) + (1 - spring(t - at - 0.2 - i * 0.12, 1.5, 0.66)) * 110, transform: `rotate(${i ? 0.8 : -1.1}deg)` }}>{face}</div>)}
      <PouchFront of={of} at={at} shut={shut} />
      {shut ? <Flap of={of} fold={1} seal={1} /> : null}
    </div>
  );
}

const PAPERS: { rich: ReactNode; kept: ReactNode; from: [number, number, number]; at: number }[] = [
  { rich: <Paper />, kept: <KeptReport />, from: [-420, 420, -50], at: 0 },
  { rich: <Sheet at={0} />, kept: <KeptResults />, from: [330, -420, 40], at: 0.18 },
  { rich: <Cards at={90} />, kept: <KeptCards />, from: [2350, 260, 60], at: 0.36 },
  { rich: null, kept: <KeptSlides />, from: [0, 0, 0], at: 0 },
];
const shadow = "0 40px 80px -36px rgb(50 40 90 / 0.6), 0 0 0 2px rgb(60 40 60 / 0.09)";
const FOLDED = (t: number) => { const k = line(t, FIN + 1.05, FIN + 1.62); return k * k * (3 - 2 * k); };

function Work() {
  const t = useT();
  if (t < WORK || t > WALL) return null;
  const { x, y, q } = sleeveAt(t);
  const at = { position: "absolute", left: 0, top: 0, width: PW, height: PH, transformOrigin: "0 0", transform: `translate(${x}px, ${y}px) scale(${q}) translate(-50%, -50%)` } as CSSProperties;
  const off = spring(t - WEEK - 0.3, 1.05, 1);
  const fold = FOLDED(t);
  const seal = Math.pow(line(t, FIN + 1.58, FIN + 1.76), 2);
  return (
    <>
      <div style={{ ...at, zIndex: 9 }}><PouchBack of={OURS} /></div>
      {PAPERS.map(({ rich, kept, from, at: late }, i) => {
        if (!rich && flipped(i, t) < 0.5) return null;
        const k = rich ? spring(t - WORK - 0.2 - late, 1.1, 0.86) : 1;
        const to = paperAt(i, t);
        const b = [mix(from[0], to[0], k), mix(from[1], to[1], k), to[2], to[3], to[4], mix(from[2], to[5], k)] as const;
        const turned = flipped(i, t);
        const s = b[2] / FACE[0];
        return (
          <div key={i} style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0, zIndex: i === 1 || i === 2 ? 10 : 12, transform: `translate(${b[0]}px, ${b[1]}px) rotate(${b[5]}deg)` }}>
            {turned < 0.5 ? <div style={{ position: "absolute", left: 0, top: 0, width: TW, height: TH, borderRadius: 30, transformOrigin: "0 0", transform: `scale(${(b[2] / TW) * mix(1.5, 1, clamp(k))}) translate(-50%, -50%) perspective(3400px) rotateY(${turned * 180}deg)`, boxShadow: shadow }}>{rich}</div> : null}
            {turned >= 0.5 ? <div style={{ position: "absolute", left: 0, top: 0, transformOrigin: "0 0", transform: `scale(${s}) translate(-50%, -50%) perspective(640px) rotateY(${turned * 180 - 180}deg)` }}>{kept}</div> : null}
          </div>
        );
      })}
      <div style={{ ...at, zIndex: 16 }}><PouchFront of={OURS} at={WORK + 0.7} open={mouth(t)} shut={smooth(t, FIN + 1.05, FIN + 1.5)} /></div>
      {fold > 0 ? <div style={{ ...at, zIndex: fold > 0.72 ? 17 : 8 }}><Flap of={OURS} fold={fold} seal={seal} /></div> : null}
      {([[TEST, [<Written key="n" name="Respiration notes" lead="Cell respiration" text="Respiration releases energy from glucose as ATP. It happens in every living cell." />, <KeptCards key="c" />], 1], [ESSAY, [<Written key="p" name="Essay draft" lead="Was the Enabling Act legal?" text="It was passed by 444 votes to 94, but the vote was not free." />, <Written key="s" name="Source pack" lead="Source A" text="The text of the Act, 23 March 1933." hue={HUE.amber} />], -1]] as const).map(([of, faces, side], i) => {
        const from = NEAR + EACH * (i + 1) - 0.12;
        const k = spring(t - from, 1.15, 0.84);
        if (k <= 0 || t > WEEK + 1.6) return null;
        return <div key={of.name} style={{ position: "absolute", left: 960 + side * (mix(1700, 624, k) + off * 1300), top: 640, zIndex: 8, transform: `scale(${2.37 * 0.66}) rotate(${side * (1 - k) * 14 + side * off * 10}deg)` }}><Whole of={of} faces={[...faces]} at={from} /></div>;
      })}
      {[0, 1, 2, 3].map((i) => <Pop key={i} x={960 + KEPT[i]![0] * 2.37} y={648} at={IN_AT[i]! + 0.14} size={i === 1 || i === 2 ? 110 : 150} color={[HUE.blue, HUE.green, HUE.purple, HUE.orange][i]} />)}
      <Pop x={960} y={SHUT_Y + (111 - PH / 2) * 2.37} at={FIN + 1.74} size={190} n={16} />
    </>
  );
}

/* ================= The Work opens into the week, and the week turns out to be one of many things ================= */

const COL = (i: number) => 236 + i * 308;
const HOURS = (h: number) => 420 + (h - 3) * 126;
const clock = (h: number) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;
const LESSONS: [day: number, from: number, to: number, name: string, color: string][] = [[0, 3, 4, "Spanish", "#b8702a"], [1, 3, 4, "History", "#2f8a5f"], [4, 3, 4, "Maths", "#cf3f63"], [0, 4.5, 5.5, "Football", "#7c5ce0"], [4, 6.5, 7.5, "Orchestra", "#7c5ce0"]];
type Task = { to: [day: number, from: number, to: number]; task: string };
const TASKS: Task[] = [
  { to: [1, 4.5, 5.25], task: "Go over your cards" },
  { to: [2, 3.5, 4.75], task: "Practise presenting" },
  { to: [3, 4.75, 5.75], task: "Take the quiz" },
  { to: [4, 4.5, 5.5], task: "Hand in the report" },
];
const nowX = (t: number) => mix(COL(0) + 60, COL(4) + 292, smooth(t, SWEEP, SWEPT) * 0.5 + line(t, SWEEP, SWEPT) * 0.5);
const LAND = (i: number) => WEEK + 0.95 + i * 0.17;

/** They come up out of the Work after the week, and each goes to where there is time for it. */
function taskBox(i: number, t: number): Box {
  const [day, a, b] = TASKS[i]!.to;
  const go = spring(t - LAND(i) + 0.42, 1.15, 0.84);
  const cal: Box = [COL(day) + 150, (HOURS(a) + HOURS(b)) / 2, 288, HOURS(b) - HOURS(a) - 6, 14, 0];
  const lift = bump(clamp(go));
  const box = toward([960 + (i - 1.5) * 90, 1130, 230, 100, 14, (i - 1.5) * 12], cal, go);
  box[1] -= lift * 90;
  box[5] += lift * (i % 2 ? 9 : -9);
  return box;
}

function TaskChip({ i, box, go = 1, done }: { i: number; box: Box; go?: number; done: number }) {
  const { task, to: [, a, b] } = TASKS[i]!;
  const hue = i === 3 ? "#cf3f63" : "#2f7fc4";
  return (
    <div style={{ ...boxStyle(box), zIndex: go < 1 ? 5 : 3, overflow: "hidden", background: `color-mix(in oklab, ${hue} 17%, #fbfaf7)`, boxShadow: `inset 6px 0 0 ${hue}, 0 ${6 + bump(go) * 40}px ${14 + bump(go) * 50}px -10px rgb(50 40 90 / ${0.12 + bump(go) * 0.4})` }}>
      <span style={{ position: "absolute", left: 20, top: 11, whiteSpace: "nowrap", font: `500 20px/1.2 ${SANS}`, color: `color-mix(in oklab, ${hue} 78%, #000)` }}>{i === 3 ? `Due ${clock(a)} PM` : `${clock(a)} – ${clock(b)} PM`}</span>
      <b style={{ position: "absolute", left: 20, top: 37, whiteSpace: "nowrap", font: `600 26px/1.15 ${SANS}`, color: INK }}>{task}</b>
      {done > 0.01 ? <span style={{ position: "absolute", right: 10, top: 9, display: "grid", width: 34, height: 34, placeItems: "center", borderRadius: 19, background: HUE.green, transform: `scale(${done}) rotate(${(1 - done) * -90}deg)` }}><Tick k={done} size={23} /></span> : null}
    </div>
  );
}

/** The week comes up out of the Work like a sheet of paper, opens out over it, and goes back into it when it is done. */
function Calendar() {
  const t = useT();
  if (t < WEEK || t > FIN + 1.35) return null;
  const box = trBox(t, [960, 620, 520, 250, 14, 0], [[WEEK + 0.02, [960, 400, 520, 250, 14, -2], 1.25, 0.9], [WEEK + 0.42, [960, 650, 1660, 800, 30, 0], 1.15, 0.9]]);
  const small = spring(t - FIN, 1.15, 1);
  const into = spring(t - FIN - 0.52, 1.5, 0.9);
  const { y, q } = sleeveAt(t);
  const gs = mix(1, (FACE[0] * q * 1.5) / 1660, small);
  const gy = mix(mix(650, 330, small), y + (190 - PH / 2) * q, into);
  return (
    <div style={{ position: "absolute", left: 0, top: 0, zIndex: t < WEEK + 0.42 || t > FIN ? 14 : 18, transformOrigin: "0 0", transform: `translate(960px, ${gy}px) scale(${gs}) rotate(${bump(clamp(small)) * -5}deg) translate(-960px, -650px)` }}>
      <div style={{ ...boxStyle(box), overflow: "hidden", background: "#f5f3ef", boxShadow: "0 60px 110px -36px rgb(50 40 90 / 0.5), 0 0 0 1.5px rgb(60 40 60 / 0.1)" }}><div style={{ position: "absolute", left: 0, top: 0, width: 1660, height: 800, transformOrigin: "0 0", transform: `scale(${box[2] / 1660}, ${box[3] / 800})` }}><Week /></div></div>
      {TASKS.map((task, i) => {
        const go = clamp(spring(t - LAND(i) + 0.42, 1.15, 0.84));
        if (go <= 0) return null;
        return <TaskChip key={task.task} i={i} box={taskBox(i, t)} go={go} done={spring(t - (SWEEP + ((COL(task.to[0]) + 170 - COL(0)) / (308 * 5)) * (SWEPT - SWEEP)) - 0.05, 2, 0.58)} />;
      })}
      {TASKS.map((task, i) => { const [day, a, b] = task.to; return <Pop key={i} x={COL(day) + 150} y={(HOURS(a) + HOURS(b)) / 2} at={LAND(i) + 0.05} color={i === 3 ? HUE.pink : HUE.blue} size={150} n={12} />; })}
      <Now />
    </div>
  );
}

/* The wall: rows of all that was made, going past, and the finished Work is one of them. */
const TILE = 460;
const PITCH = 506;
const CLOSE = (PW * 2.37) / TILE;
const SLOT = [960, 958] as const;
const ROW_Y = [122, 958] as const;
function Wall() {
  const t = useT();
  if (t < WALL) return null;
  const back = spring(t - WALL, 0.62, 1);
  const s = Math.exp(Math.log(CLOSE) * (1 - back));
  const near = (1 / s - 1) / (1 / CLOSE - 1);
  const cy = 540 + (SLOT[1] - (SHUT_Y - 540) / CLOSE - 540) * near;
  const flow = (t - WALL) * 26;
  const part = spring(t - NAME, 1, 1) * 34;
  const tile = (face: ReactNode, w = TW, h = TH) => <div style={{ position: "absolute", left: 0, top: 0, width: w, height: h, borderRadius: 30, transform: `scale(${TILE / w}) translate(-50%, -50%)`, transformOrigin: "0 0", boxShadow: shadow }}>{face}</div>;
  const work = (of: Kept, faces: ReactNode[], shut = 0) => <div style={{ transform: `scale(${TILE / PW})` }}><Whole of={of} faces={faces} at={0} shut={shut} /></div>;
  const week = (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", borderRadius: 30, background: "#f5f3ef" }}>
      <Week still />
      <div style={{ position: "absolute", left: -130, top: -250 }}>{TASKS.map((task, i) => <TaskChip key={task.task} i={i} box={taskBox(i, 90)} done={1} />)}</div>
    </div>
  );
  const rows: ReactNode[][] = [
    [tile(<Diagram at={0} />), tile(<Paper />), tile(week, 1660, 800), tile(<Cards at={90} />), tile(<Deck />), tile(<Quiz at={0} />)],
    [tile(<Deck />), tile(<Quiz at={0} />), work(OURS, [], 1), tile(<Sheet at={0} />), tile(<Diagram at={0} />), tile(<Paper name="Essay draft" text="Was the Enabling Act legal?" color={HUE.amber} />)],
  ];
  return (
    <div style={{ position: "absolute", left: 0, top: 0, zIndex: 16, transformOrigin: "0 0", transform: `translate(960px, 540px) scale(${s}) translate(-960px, ${-cy}px)` }}>
      {rows.map((row, r) => row.map((face, i) => {
        const ours = r === 1 && i === 2;
        const away = ours ? 0 : (1 - back) * 520;
        const px = SLOT[0] + (i - 2) * PITCH + (r ? flow : -flow - 253) + Math.sign(i - 1.99) * away;
        return <div key={`${r}${i}`} style={{ position: "absolute", left: px, top: ROW_Y[r]! + (r ? part * (ours ? 1 : 1.7) : -part - away) + Math.sin(t * 1.3 + i * 1.7 + r) * 5 * clamp(back), rotate: `${Math.sin(t * 0.9 + i * 2.1 + r) * 1.1 * clamp(back)}deg` }}>{face}</div>;
      }))}
    </div>
  );
}

function Week({ still }: { still?: boolean }) {
  const now = useT();
  const t = still ? 90 : now;
  const left = 130;
  const top = 250;
  const at = (x: number, f = 1.5) => (still ? 1 : spring(t - WEEK - x, f, 0.9));
  const fade = clamp(at(0.05) * 1.5);
  const p = clamp((nowX(t) - COL(0)) / 308, 0, 4.98);
  const day = Math.floor(p);
  const today = tr(t, 0, [1, 2, 3, 4].map((d) => [SWEEP + dayAt(d), d, 2.4, 0.8] as Key));
  const hour = 3 + (p % 1) * 5;
  const live = still ? 0 : smooth(t, SWEEP - 0.2, SWEEP);
  return (
    <div style={{ position: "absolute", left: 0, top: 0, width: 1660, height: 800, opacity: fade }}>
      <span style={{ position: "absolute", left: 34, top: 22, padding: "7px 16px 8px", borderRadius: 10, boxShadow: "0 0 0 1.5px rgb(80 60 90 / 0.14)", font: `550 21px/1 ${SANS}` }}>Today</span>
      <span style={{ position: "absolute", left: 146, top: 24, font: `400 30px/1 ${SANS}`, color: SOFT }}>‹&ensp;›</span>
      <b style={{ position: "absolute", left: 226, top: 18, font: display(37), lineHeight: 1, letterSpacing: `${TIGHT}em` }}>January 2027</b>
      <span style={{ position: "absolute", right: 30, top: 16, display: "flex", padding: 4, borderRadius: 12, background: "#e9e6df", font: `550 20px/1 ${SANS}`, color: SOFT }}>{["Day", "Week", "Month"].map((name) => <span key={name} style={{ padding: "9px 17px 10px", borderRadius: 9, background: name === "Week" ? "#fff" : undefined, color: name === "Week" ? INK : undefined }}>{name}</span>)}</span>
      <i style={{ position: "absolute", left: 0, right: 0, top: 71, height: 2, background: "rgb(80 60 90 / 0.09)" }} />
      {["Thu", "Fri", "Sat", "Sun", "Mon"].map((name, i) => {
        const c = at(0.12 + i * 0.05, 1.8);
        const x = COL(i) - left;
        const on = clamp(1 - Math.abs(today - i) * 1.6);
        return (
          <div key={name}>
            <i style={{ position: "absolute", left: x - 4, top: 72, width: 308, height: 728, background: i === 2 || i === 3 ? "rgb(110 90 80 / 0.06)" : undefined, boxShadow: "inset 2px 0 0 rgb(80 60 90 / 0.09)" }} />
            <i style={{ position: "absolute", left: x - 2, top: 72, width: 306, height: 728, background: `rgb(106 77 232 / ${on * 0.08})` }} />
            <p style={{ position: "absolute", left: x - 4, top: 80, width: 308, margin: 0, textAlign: "center", font: `600 19px/1 ${SANS}`, color: `color-mix(in oklab, ${INK} ${on * 100}%, ${SOFT})`, transform: `translateY(${(1 - c) * -40}px)` }}>{name}</p>
            <i style={{ position: "absolute", left: x + 129, top: 103, width: 42, height: 42, borderRadius: 21, background: "#6a4de8", transform: `scale(${on})` }} />
            <b style={{ position: "absolute", left: x - 4, top: 109, width: 308, textAlign: "center", font: display(31), lineHeight: 1, color: on > 0.5 ? "#fff" : INK, transform: `translateY(${(1 - c) * -40}px)` }}>{14 + i}</b>
          </div>
        );
      })}
      <i style={{ position: "absolute", left: 0, right: 0, top: 152, height: 2, background: "rgb(80 60 90 / 0.12)" }} />
      {[3, 4, 5, 6, 7].map((h) => <div key={h}><i style={{ position: "absolute", left: 96, right: 0, top: HOURS(h) - top - 3, height: 2, background: "rgb(80 60 90 / 0.09)" }} /><span style={{ position: "absolute", right: 1660 - 86, top: HOURS(h) - top - 12, whiteSpace: "nowrap", font: `500 19px/1 ${SANS}`, color: SOFT }}>{h} PM</span></div>)}
      {LESSONS.map(([d, a, b, name, color], i) => {
        const k = at(0.25 + i * 0.05, 1.8);
        return <div key={name} style={{ position: "absolute", left: COL(d) - left + 6, top: HOURS(a) - top, width: 288, height: HOURS(b) - HOURS(a) - 6, borderRadius: 14, background: `color-mix(in oklab, ${color} 17%, #fbfaf7)`, boxShadow: `inset 6px 0 0 ${color}`, opacity: clamp(k * 1.4), transform: `scale(${mix(0.8, 1, k)})` }}><span style={{ position: "absolute", left: 20, top: 11, whiteSpace: "nowrap", font: `500 20px/1.2 ${SANS}`, color: `color-mix(in oklab, ${color} 78%, #000)` }}>{clock(a)} – {clock(b)} PM</span><b style={{ position: "absolute", left: 20, top: 37, font: `600 26px/1.15 ${SANS}`, color: INK }}>{name}</b></div>;
      })}
      {/* The line that says what time it is goes down each day in turn. */}
      <div style={{ opacity: live, position: "absolute", left: 0, top: HOURS(hour) - top, zIndex: 4 }}>
        <i style={{ position: "absolute", left: 92, top: -1.5, width: COL(day) - left - 92, height: 3, background: "rgb(236 88 66 / 0.3)" }} />
        <i style={{ position: "absolute", left: COL(day) - left - 4, top: -2.5, width: 308, height: 5, borderRadius: 3, background: "#ec5842" }} />
        <i style={{ position: "absolute", left: COL(day) - left - 11, top: -8, width: 16, height: 16, borderRadius: 8, background: "#ec5842" }} />
        <span style={{ position: "absolute", left: 16, top: -17, width: 72, padding: "7px 0 8px", borderRadius: 17, background: "#ec5842", color: "#fff", textAlign: "center", font: `600 19px/1 ${SANS}` }}>{clock(Math.floor(hour * 12) / 12)}</span>
      </div>
    </div>
  );
}
/** Seconds into the sweep at which a day starts. */
const dayAt = (d: number) => { let x = 0; while (x < SWEPT - SWEEP && nowX(SWEEP + x) < COL(d)) x += 1 / 60; return x; };

/** Time itself: the line goes through the week with the sun on it, and the moon between the days. */
function Now() {
  const t = useT();
  const show = smooth(t, SWEEP - 0.25, SWEEP) * (1 - smooth(t, SWEPT + 0.1, SWEPT + 0.35));
  if (show <= 0) return null;
  const x = nowX(t);
  const night = Math.pow(Math.abs(Math.sin((((x - COL(0) - 150) / 308) * Math.PI))), 3);
  return (
    <div style={{ position: "absolute", left: x, top: 0, zIndex: 6, opacity: show }}>
      <svg style={{ position: "absolute", left: -70, top: 122 + night * 26, transform: `rotate(${(t - SWEEP) * 90}deg)` }} width="140" height="140" viewBox="-70 -70 140 140">
        {Array.from({ length: 10 }, (_, i) => <path key={i} d="M0 -50V-64" stroke="#ff9f3f" strokeWidth="7" strokeLinecap="round" transform={`rotate(${i * 36})`} opacity={1 - night} />)}
        <circle r={36} fill={`color-mix(in oklab, #7a6ee0 ${night * 100}%, #ffb23f)`} />
        <circle cx={mix(80, 15, night)} cy={mix(-50, -10, night)} r="30" fill="#f1edfb" opacity={night} />
      </svg>
    </div>
  );
}

/* ================= The name: the prism goes along the line and leaves the letters behind it ================= */

/** A line in all its colours, drawn under the address as if with a marker, with a light that runs along it after. */
function Underline({ at }: { at: number }) {
  const t = useT();
  if (t < at) return null;
  const w = wide("spectra.ink", 66) + 28;
  const x = 960 - w / 2;
  const k = 1 - Math.pow(1 - line(t, at, at + 0.62), 3);
  const run = line(t, at + 0.75, at + 1.45);
  const d = `M${x} 797C${x + w * 0.3} 787 ${x + w * 0.68} 787 ${x + w} 793`;
  return (
    <svg style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }} width="1920" height="1080" fill="none" strokeLinecap="round">
      <defs><linearGradient id="ink" gradientUnits="userSpaceOnUse" x1={x} x2={x + w}>{SPECTRUM.map((c, i) => <stop key={c} offset={i / (SPECTRUM.length - 1)} stopColor={c} />)}</linearGradient></defs>
      {k > 0.004 ? <path d={d} stroke="url(#ink)" strokeWidth={mix(5, 11, clamp(k * 1.4))} pathLength={1} strokeDasharray={`${k} 2`} /> : null}
      {run > 0 && run < 1 ? <path d={d} stroke="#fff" strokeWidth="5" opacity={bump(run) * 0.9} pathLength={1} strokeDasharray="0.12 3" strokeDashoffset={-mix(0, 0.88, run)} /> : null}
    </svg>
  );
}

function Name() {
  const t = useT();
  if (t < NAME - 0.1) return null;
  const size = 236;
  const all = wide("Spectra", size);
  const x = 960 - all / 2;
  const px = tr(t, -260, [[NAME, 960 + all / 2 + 110, 0.62, 1], [NAME + 1.02, 960, 1, 0.86]]);
  const up = spring(t - NAME - 1.02, 1, 0.8);
  const py = mix(560 - Math.abs(Math.sin((px - 200) / 165)) * 46, 352, up) - bump(clamp(up)) * 90;
  const rest = spring(t - NAME - 1.05, 0.7, 1);
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 22 }}>
      {[..."Spectra"].map((letter, i) => {
        const left = x + wide("Spectra".slice(0, i), size);
        // Each comes up as the prism goes over it.
        let hit = NAME;
        while (hit < NAME + 2 && tr(hit, -260, [[NAME, 960 + all / 2 + 110, 0.62, 1]]) < left + 30) hit += 1 / 120;
        const c = spring(t - hit, 1.7, 0.58);
        if (c <= 0) return null;
        return <span key={i} style={{ position: "absolute", left, top: 448 + (1 - c) * 130, font: display(size), lineHeight: 1, letterSpacing: `${TIGHT}em`, color: `color-mix(in oklab, ${INK} ${smooth(t, hit + 0.35, hit + 1.1) * 100}%, ${SPECTRUM[i]})`, opacity: clamp(c * 3), transform: `rotate(${(1 - c) * -16}deg) scale(${mix(0.6, 1, c)})`, transformOrigin: "0 100%" }}>{letter}</span>;
      })}
      <div style={{ position: "absolute", left: px - 170, top: py - 170, transform: `scale(${mix(0.8, 1, up)})` }}><Prism size={340} turn={(px / 330) * Math.PI * (1 - rest) + (960 / 330) * Math.PI * rest - Math.round(960 / 330) * Math.PI * rest + Math.sin(t * 1.3) * 0.2} glint={bump((t - NAME - 1.9) / 1.1)} /></div>
      <Words text="spectra.ink" x={960 - wide("spectra.ink", 66) / 2} y={708} size={66} at={NAME + 1.35} color="#5d5668" look="drop" step={0.03} />
      <Underline at={NAME + 2.15} />
    </div>
  );
}

/* ================= The words over it, each time in another way ================= */

function Says() {
  const t = useT();
  const mark = (node: ReactNode) => node;
  const big = 176;
  const slide = tr(t, 960, [[2.9, 428, 1.5, 0.9]]);
  return (
    <>
      {t < 5.3 ? (
        <>
          <Roll lead="" turns={[{ at: -0.2, text: "Your schoolwork is in" }, { at: 2.28, text: "Your schoolwork is" }, { at: 2.8, text: "Now it's all in" }]} x={slide} y={400} size={92} at={-0.2} out={4.32} />
          <Roll lead="" x={slide} y={500} size={big} at={0.02} out={4.32} turns={[
            { at: 0.08, text: "ManageBac", color: "#8c2f7b", mark: mark(<ManageBacMark size={136} />), markSize: 136 },
            { at: 0.62, text: "Word", color: "#1b5fc1", mark: <WordIcon size={136} />, markSize: 136 },
            { at: 1.18, text: "OneNote", color: "#7719aa", mark: <Icon name="onenote" size={136} />, markSize: 136 },
            { at: 1.72, text: "ChatGPT", mark: <AppMark app="chatgpt" size={130} />, markSize: 136 },
            { at: 2.28, text: "everywhere." },
            { at: 2.8, text: "Spectra", mark: <Prism size={190} turn={t * 2.4} />, markSize: 150 },
          ]} />
        </>
      ) : null}
      {/* Beside Home, with the last word marked and pointing at what it means. */}
      <Words text="See what" x={96} y={420} size={150} at={4.34} out={OPEN - 0.04} look="deal" from={-420} />
      <Words text="to do" x={96} y={566} size={150} at={4.44} out={OPEN} look="deal" from={-420} />
      {t > 4.7 && t < OPEN + 0.5 ? <i style={{ position: "absolute", left: 84, top: 762, width: (wide("next.", 150) + 26) * spring(t - 4.8, 1.9, 0.85), opacity: 1 - smooth(t, OPEN - 0.02, OPEN + 0.14), height: 92, borderRadius: 18, background: "#ffd9a0", rotate: "-1.200deg" }} /> : null}
      <Words text="next." x={96} y={712} size={150} at={4.54} out={OPEN + 0.04} look="deal" from={-420} />
      {/* While the numbers go across. */}
      <Words text="It uses" x={86} y={330} size={138} at={SENT + 0.22} out={IN - 0.2} />
      <Words text="your own" x={86} y={462} size={138} at={SENT + 0.4} out={IN - 0.17} />
      <Words text="results." x={86} y={594} size={138} at={SENT + 0.6} out={IN - 0.14} look="drop" color="#14704e" step={0.04} />
      <Roll lead="Use it in" x={960} y={58} size={128} at={IN + 0.02} out={STRIP - 0.08} turns={[
        { at: IN + 0.16, text: "ChatGPT", mark: <AppMark app="chatgpt" size={98} />, markSize: 104 },
        { at: CLAUDE, text: "Claude", color: "#c4603d", mark: <AppMark app="claude" size={98} />, markSize: 104 },
        { at: WORD, text: "Word", color: "#1b5fc1", mark: <WordIcon size={104} />, markSize: 104 },
      ]} />
      <Roll lead="Turn it into" x={960} y={838} size={146} at={STRIP + 0.1} out={GROWS + 0.05} turns={[
        { at: TURNS[0]! - 0.04, text: "flashcards", color: "#5a3fc0" }, { at: TURNS[1]!, text: "a quiz", color: "#bf2c55" }, { at: TURNS[2]!, text: "a spreadsheet", color: "#187a55" }, { at: TURNS[3]!, text: "a diagram", color: "#a37800" }, { at: TURNS[4]!, text: "slides", color: "#c0325c" },
      ]} />
      <Together />
      <Rest />
<WorkSays />
      <Words text="All in one place." x={960 - wide("All in one place.", 206) / 2} y={440} size={206} at={WALL + 0.42} out={NAME - 0.12} step={0.03} tint={HUE.orange} look="zoom" />
    </>
  );
}

/** Two people bring the two halves of the line, and then get to work on the slide. */
function Together() {
  const t = useT();
  if (t < STAGES + 0.1 || t > WORK + 0.6) return null;
  const size = 146;
  const a = "Work on it";
  const b = "together.";
  const wa = wide(a, size);
  const wb = wide(b, size);
  const gap = size * 0.24;
  const x0 = 960 - (wa + gap + wb) / 2;
  const xa = tr(t, -900, [[STAGES + 0.28, x0, 1.1, 0.92]]);
  const xb = tr(t, 2100, [[STAGES + 0.46, x0 + wa + gap, 1.1, 0.92]]);
  const y = 72;
  const off = spring(t - WORK + 0.12, 1.6, 1);
  const leave = DRAG - 0.38;
  const own = cardBox(1, t);
  const follow = spring(t - leave, 1.7, 0.9) * (1 - spring(t - DRAG - 0.7, 1.4, 1));
  const lx = mix(mix(xa + wa - 30, own[0] + 40, follow), mix(own[0] + 40, 700, clamp(spring(t - DRAG - 0.75, 1.3, 1))), t > DRAG + 0.7 ? 1 : 0);
  const ly = mix(mix(y + size - 14, own[1] + 30, follow), mix(own[1] + 30, 940, clamp(spring(t - DRAG - 0.75, 1.3, 1))), t > DRAG + 0.7 ? 1 : 0);
  const titleX = 320 + 60 + width("Four stages", `700 68px ${SANS}`, -2.04) + width(", about 32 ATP", `700 68px ${SANS}`, -2.04) * line(t, DRAG + 0.5, DRAG + 1.05);
  const sx = tr(t, 2100 + wb * 0.6, [[STAGES + 0.46, x0 + wa + gap + wb * 0.62, 1.1, 0.92], [DRAG - 0.05, 0, 1.6, 0.9]]) + titleX * spring(t - DRAG + 0.05, 1.6, 0.9);
  const sy = tr(t, y + size - 10, [[DRAG - 0.05, 372, 1.6, 0.9]]);
  return (
    <>
      {([[a, xa, "#e4572e", STAGES + 0.95], [b, xb, HUE.purple, STAGES + 1.05]] as const).map(([text, x, color, free]) => {
        const held = 1 - smooth(t, free, free + 0.2);
        return <p key={text} style={{ position: "absolute", left: x, top: y - off * 160, margin: 0, whiteSpace: "pre", font: display(size), lineHeight: 1, letterSpacing: `${TIGHT}em`, color: INK, opacity: 1 - clamp(off * 1.3), transform: `rotate(${held * -2.500}deg)` }}><i style={{ position: "absolute", inset: "-4px -18px -14px", borderRadius: 14, boxShadow: `inset 0 0 0 4px ${color}`, background: `color-mix(in oklab, ${color} 9%, transparent)`, opacity: held }} />{text}</p>;
      })}
      <Pointer x={lx} y={ly} name="Leo" color="#e4572e" size={1.75} show={1 - clamp(off * 1.5)} press={[DRAG - 0.08]} says={t > DRAG + 0.95 ? "that's better" : undefined} />
      <Pointer x={sx} y={sy} name="Spectra" color={HUE.purple} size={1.75} show={1 - clamp(off * 1.5)} />
    </>
  );
}

/** Over the Work: what it is, what it tells you, and that there is one for each thing. */
function WorkSays() {
  const t = useT();
  const size = 142;
  const a = "Keep it all ";
  const b = "in one Work.";
  const x = 960 - wide(a + b, size) / 2;
  const c = "See what's done ";
  const d = "and what's next.";
  const s2 = 120;
  const x2 = 960 - (wide(c + d, s2) + 20) / 2;
  const under = (at: number) => spring(t - at, 1.3, 1) * (1 - smooth(t, NEAR - 0.14, NEAR + 0.06));
  const bar = (left: number, w: number, at: number, color: string) => <i style={{ position: "absolute", left: left - 14, top: 116, width: (w + 28) * under(at), height: 66, borderRadius: 16, background: color, rotate: "-0.8deg" }} />;
  return (
    <>
      <Words text={a.trim()} x={x} y={66} size={size} at={WORK + 0.2} out={KNOWS - 0.12} look="deal" from={-500} />
      <Words text={b} x={x + wide(a, size)} y={66} size={size} at={WORK + 0.62} out={KNOWS - 0.06} look="deal" from={500} tint={HUE.blue} />
      {bar(x2 + wide("See ", s2), wide("what's done", s2), KNOWS + 0.3, "#bfead4")}
      {bar(x2 + wide(`${c}and `, s2), wide("what's next.", s2), KNOWS + 0.95, "#ffd9a0")}
      <Words text="Done on time." x={960 - wide("Done on time.", 150) / 2} y={58} size={150} at={FIN + 0.92} out={WALL - 0.05} look="drop" />
      <Words text={c.trim()} x={x2} y={78} size={s2} at={KNOWS} out={NEAR - 0.1} />
      <Words text={d} x={x2 + wide(c, s2)} y={78} size={s2} at={KNOWS + 0.5} out={NEAR - 0.06} />
      <Roll lead="One for your" x={960} y={80} size={138} at={NEAR + 0.02} out={WEEK - 0.02} turns={[{ at: NEAR + 0.12, text: "lab report", color: "#1f6db8" }, { at: NEAR + EACH, text: "Biology test", color: "#5a3fc0" }, { at: NEAR + EACH * 2, text: "History essay", color: "#9a5b00" }]} />
    </>
  );
}

/** The words fall in with the tasks. */
function Rest() {
  const t = useT();
  const size = 138;
  const words = ["It", "finds", "time", "for", "the", "rest."];
  const all = words.join(" ");
  let x = 960 - wide(all, size) / 2;
  return <>{words.map((word, i) => { const left = x; x += wide(`${word} `, size); return <Words key={i} text={word} x={left} y={74} size={size} at={WEEK + 0.12 + i * 0.13} out={SWEEP - 0.32 + i * 0.02} look="drop" step={0.022} />; })}</>;
}

/** The student's own pointer: once for the report, once to carry on with the Work. */
function You() {
  const t = useT();
  if (t > WEEK - 1 && t < WEEK + 0.6) {
    const { x, y, q } = sleeveAt(Math.min(t, WEEK));
    return <Pointer x={tr(t, 1300, [[WEEK - 0.85, x - 112 * q, 1.05, 0.95]])} y={tr(t, 1180, [[WEEK - 0.8, y + 112 * q, 1.05, 0.95]])} name="You" color={HUE.blue} size={1.9} press={[WEEK]} show={1 - smooth(t, WEEK + 0.12, WEEK + 0.4)} />;
  }
  if (t < 4.6 || t > OPEN + 0.7) return null;
  const row = ROW(0);
  const x = tr(t, 1980, [[4.68, row[0] + 390, 1.35, 0.85]]);
  const y = tr(t, 1120, [[4.76, row[1] + 14, 1.35, 0.85]]);
  return <Pointer x={x} y={y} name="You" color={HUE.blue} size={1.9} press={[OPEN]} show={1 - smooth(t, OPEN + 0.12, OPEN + 0.4)} />;
}

export function Everything() {
  return (
    <>
      <Arrivals /><Evening /><Elsewhere /><Report /><Island /><Strip /><Slide /><Work /><Calendar /><Wall /><Name />
    </>
  );
}
export { Says, You, OPEN, ASK, SENT, IN, CLAUDE, WORD, STRIP, TURNS, GROWS, STAGES, WORK, TUCK, NEAR, WEEK, FIN, WALL, NAME, SLAM, PULL };
void [CreditCard, Search, DISPLAY];
