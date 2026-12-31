import type { CSSProperties, ReactNode } from "react";
import { Icon } from "@/components/icons";
import { bump, clamp, display, HUE, INK, line, mix, Pop, SANS, smooth, SOFT, spring, TIGHT, useT } from "./kit";

/* What the report turns into. Each is drawn 920 by 580 and does its one thing while it is in the middle. */

export const TW = 920;
export const TH = 580;
const page: CSSProperties = { position: "absolute", inset: 0, overflow: "hidden", borderRadius: 30, background: "#fff" };
const Head = ({ icon, name, color }: { icon: "flashcards" | "quiz" | "sheet" | "whiteboard" | "document"; name: string; color: string }) => (
  <div style={{ position: "absolute", left: 34, top: 26, display: "flex", alignItems: "center", gap: 14, color, font: `600 24px/1 ${SANS}` }}><Icon name={icon} size={34} /><span style={{ color: INK }}>{name}</span></div>
);

const CARDS = [["What is respiration for?", "Releasing energy from glucose, in every living cell."], ["Where does glycolysis happen?", "In the cytoplasm."]] as const;
export function Cards({ at }: { at: number }) {
  const t = useT();
  const turn = spring(t - at - 0.28, 1.7, 0.75);
  const next = spring(t - at - 0.78, 1.9, 0.8);
  const face = (text: string, back: boolean): ReactNode => (
    <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: "0 70px", borderRadius: 28, background: back ? "#efeafd" : "#fff", boxShadow: "0 0 0 1.5px rgb(90 70 160 / 0.14), 0 26px 50px -22px rgb(70 50 140 / 0.45)", backfaceVisibility: "hidden", transform: back ? "rotateX(180deg)" : undefined, font: display(50), lineHeight: 1.15, letterSpacing: `${TIGHT}em`, textAlign: "center", color: back ? "#4d33b0" : INK }}>{text}</div>
  );
  return (
    <div style={{ ...page, background: "transparent", overflow: "visible" }}>
      {[2, 1].map((i) => <div key={i} style={{ position: "absolute", inset: 0, borderRadius: 28, background: "#fff", boxShadow: "0 0 0 1.5px rgb(90 70 160 / 0.12), 0 20px 40px -24px rgb(70 50 140 / 0.4)", transform: `translate(${(i - next) * 16}px, ${(i - next) * 20}px) rotate(${(i - next) * 2.6}deg)` }}>{i === 1 ? <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: "0 70px", font: display(50), lineHeight: 1.15, letterSpacing: `${TIGHT}em`, textAlign: "center", color: INK, opacity: clamp(next * 2) }}>{CARDS[1][0]}</div> : null}</div>)}
      <div style={{ position: "absolute", inset: 0, transformStyle: "preserve-3d", transform: `perspective(1800px) translate(${next * -900}px, ${next * -160}px) rotate(${next * -24}deg) translateZ(${bump(turn) * 160}px) rotateX(${turn * 180}deg)`, opacity: 1 - clamp((next - 0.7) * 4) }}>
        {face(CARDS[0][0], false)}{face(CARDS[0][1], true)}
      </div>
    </div>
  );
}

const ANSWERS = ["The nucleus", "The cytoplasm", "The cell wall"];
export function Quiz({ at }: { at: number }) {
  const t = useT();
  const right = spring(t - at - 0.42, 2.6, 0.55);
  return (
    <div style={page}>
      <Head icon="quiz" name="Check yourself" color={HUE.pink} />
      <p style={{ position: "absolute", left: 60, top: 104, margin: 0, font: display(54), letterSpacing: `${TIGHT}em` }}>Where does glycolysis happen?</p>
      {ANSWERS.map((answer, i) => {
        const come = spring(t - at + 0.25 - i * 0.06, 2.2, 0.65);
        const on = i === 1 ? clamp(right) : 0;
        return (
          <div key={answer} style={{ position: "absolute", left: 60, top: 206 + i * 112, width: 800, height: 92, display: "flex", alignItems: "center", gap: 24, padding: "0 28px", boxSizing: "border-box", borderRadius: 22, background: `color-mix(in oklab, #1c9f6e ${on * 15}%, #fff)`, boxShadow: `inset 0 0 0 ${2 + on * 2}px color-mix(in oklab, #1c9f6e ${on * 100}%, #e4e1db)`, font: `500 32px/1 ${SANS}`, transform: `translateX(${(1 - come) * 260}px) scale(${1 + bump((t - at - 0.36) / 0.3) * (i === 1 ? -0.04 : 0)})` }}>
            <span style={{ display: "grid", width: 44, height: 44, placeItems: "center", borderRadius: 22, background: `color-mix(in oklab, #1c9f6e ${on * 100}%, #e9e6e0)`, color: on > 0.5 ? "#fff" : SOFT, font: `600 22px/1 ${SANS}` }}>{on > 0.5 ? <Tick k={right} size={28} /> : "ABC"[i]}</span>
            {answer}
          </div>
        );
      })}
      <Pop x={110} y={364} at={at + 0.44} color={HUE.green} size={54} />
    </div>
  );
}
export const Tick = ({ k, size = 24, color = "#fff" }: { k: number; size?: number; color?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.500l4.500 4.500L19 7.500" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - clamp(k)} /></svg>
);

const ROWS = [["15 °C", "4.2"], ["25 °C", "9.8"], ["35 °C", "17.5"], ["45 °C", "12.1"], ["55 °C", "2.3"]] as const;
export function Sheet({ at }: { at: number }) {
  const t = useT();
  return (
    <div style={page}>
      <Head icon="sheet" name="Yeast lab results" color={HUE.green} />
      <div style={{ position: "absolute", left: 40, top: 92, width: 380, borderRadius: 14, overflow: "hidden", boxShadow: "0 0 0 1.5px #dfe5e1" }}>
        {[["Water", "Gas (cm³)"], ...ROWS].map((row, i) => {
          const k = spring(t - at + 0.3 - i * 0.045, 2.6, 0.7);
          return <div key={i} style={{ display: "flex", height: 74, alignItems: "center", background: i ? "#fff" : "#e6f4ec", borderTop: i ? "1.5px solid #e4e9e6" : undefined, font: `${i ? 500 : 650} 26px/1 ${SANS}`, color: i ? INK : "#187a55" }}>{row.map((cell, j) => <span key={j} style={{ width: 190, paddingLeft: 24, boxSizing: "border-box", transform: `translateY(${(1 - k) * 34}px)`, opacity: clamp(k) }}>{cell}</span>)}</div>;
        })}
      </div>
      <svg style={{ position: "absolute", left: 460, top: 92 }} width="430" height="450" viewBox="0 0 430 450">
        {[0, 1, 2, 3].map((i) => <path key={i} d={`M0 ${30 + i * 120}H420`} stroke="#e8ece9" strokeWidth="2" />)}
        {ROWS.map(([, v], i) => {
          const h = Number(v) * 19.5 * spring(t - at + 0.05 - i * 0.06, 2, 0.58);
          return <rect key={i} x={18 + i * 80} y={390 - Math.max(0, h)} width="56" height={Math.max(0, h)} rx="10" fill={i === 2 ? HUE.green : "#8fd3b6"} />;
        })}
      </svg>
    </div>
  );
}

const NODES: [string, number, number, string, string][] = [["Glucose", 70, 150, "#fde9b8", "#7a5200"], ["Oxygen", 70, 370, "#d6e9fb", "#1d5a96"], ["Cell", 365, 260, "#ffd9df", "#a32045"], ["Energy", 660, 110, "#e4dcfb", "#4d33b0"], ["Water", 660, 260, "#d6e9fb", "#1d5a96"], ["CO₂", 660, 410, "#dff3e8", "#187a55"]];
const ARROWS = ["M260 200C320 210 330 260 362 280", "M260 420C320 410 330 350 362 330", "M556 290C610 270 600 170 656 162", "M556 305H656", "M556 322C610 340 600 440 656 460"];
export function Diagram({ at }: { at: number }) {
  const t = useT();
  return (
    <div style={{ ...page, background: "#fffdf7 radial-gradient(#e6dfcf 2px, transparent 2px) 0 0 / 34px 34px" }}>
      <Head icon="whiteboard" name="How respiration works" color="#b88a00" />
      <svg style={{ position: "absolute", inset: 0 }} width="920" height="580" fill="none" stroke="#8d8579" strokeWidth="6" strokeLinecap="round">
        {ARROWS.map((d, i) => <path key={d} d={d} pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - smooth(t, at - 0.2 + i * 0.07, at + 0.08 + i * 0.07)} />)}
      </svg>
      {NODES.map(([name, x, y, bg, ink], i) => {
        const k = spring(t - at + 0.36 - i * 0.07, 2.5, 0.52);
        return <div key={name} style={{ position: "absolute", left: x, top: y, width: 190, height: 96, display: "grid", placeItems: "center", borderRadius: 26, background: bg, color: ink, font: `650 32px/1 ${SANS}`, transform: `scale(${k}) rotate(${(1 - k) * 20}deg)` }}>{name}</div>;
      })}
    </div>
  );
}

/** The report as a sheet of paper, for the sleeve. */
export function Paper({ name = "Yeast lab report", text = "How does temperature change how fast yeast respires?", color = HUE.blue }: { name?: string; text?: string; color?: string }) {
  return (
    <div style={page}>
      <Head icon="document" name={name} color={color} />
      <p style={{ position: "absolute", left: 60, top: 100, margin: 0, width: 800, font: display(50), lineHeight: 1.08, letterSpacing: `${TIGHT}em` }}>{text}</p>
      {[0, 1, 2, 3, 4].map((i) => <i key={i} style={{ position: "absolute", left: 60, top: 250 + i * 44, width: i === 4 ? 480 : 800, height: 14, borderRadius: 7, background: "#e6e4e0" }} />)}
    </div>
  );
}

export function Deck({ k = 0 }: { k?: number }) {
  return (
    <div style={{ ...page, background: "#46162a" }}>
      <i style={{ position: "absolute", left: 480 + k * 20, top: -60, width: 520, height: 520, borderRadius: 260, background: "#c0325c" }} />
      <i style={{ position: "absolute", left: 690, top: 340 - k * 20, width: 230, height: 230, borderRadius: 115, background: "#ff8fa6" }} />
      <p style={{ position: "absolute", left: 60, top: 180, margin: 0, width: 640, color: "#fff", font: `700 78px/1.02 ${SANS}`, letterSpacing: "-0.03em" }}>Cell respiration</p>
      <p style={{ position: "absolute", left: 62, top: 380, margin: 0, color: "#ffc4d0", font: `500 28px/1 ${SANS}` }}>Biology group presentation</p>
    </div>
  );
}
export { line, mix };
