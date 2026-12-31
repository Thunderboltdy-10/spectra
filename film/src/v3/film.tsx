import { useLayoutEffect, useState } from "react";
import { AbsoluteFill, continueRender, delayRender } from "remotion";
import { clamp, kick, smooth, tr, useT } from "./kit";
import { ASK, CLAUDE, Everything, GROWS, IN, FIN, NAME, NEAR, OPEN, PULL, Says, SENT, SLAM, STAGES, STRIP, stripX, TUCK, TURNS, WALL, WEEK, WORD, WORK, You } from "./story";

const LIGHT: [at: number, a: string, b: string][] = [
  [0, "#ff9a6b", "#f7c65a"], [3, "#a48bf0", "#ffb45e"], [OPEN, "#6fb2f0", "#a48bf0"], [SENT, "#5fd0a2", "#6fb2f0"], [IN, "#6fcf9f", "#7db4f2"], [CLAUDE, "#f29a72", "#f5cf86"], [WORD, "#6fa6f0", "#9ecbf5"],
  [STRIP, "#a48bf0", "#6fb2f0"], [TURNS[1]!, "#ff8298", "#a48bf0"], [TURNS[2]!, "#5fd0a2", "#ff8298"], [TURNS[3]!, "#f3cf55", "#5fd0a2"], [TURNS[4]!, "#ff7f98", "#f3b255"],
  [WORK, "#7db4f2", "#7fd6b0"], [NEAR, "#b79bf4", "#ffc47a"], [WEEK, "#7db4f2", "#ffb27a"], [FIN, "#7db4f2", "#ffb592"], [WALL, "#a48bf0", "#ff9d86"], [NAME, "#8fb8f6", "#ffb08a"],
];
/** One light over all of it. It changes colour as the story goes on and leans the way things go. */
function Light() {
  const t = useT();
  let a = LIGHT[0]![1];
  let b = LIGHT[0]![2];
  for (const [at, x, y] of LIGHT.slice(1)) {
    const k = smooth(t, at - 0.35, at + 0.65) * 100;
    if (k <= 0) break;
    a = `color-mix(in oklab, ${x} ${k.toFixed(1)}%, ${a})`;
    b = `color-mix(in oklab, ${y} ${k.toFixed(1)}%, ${b})`;
  }
  const lean = Math.sin(stripX(t) / 760) * 16;
  const ax = 20 + Math.sin(t * 0.8) * 15 - lean;
  const ay = 28 + Math.cos(t * 0.66) * 22;
  const bx = 82 + Math.cos(t * 0.73) * 14 - lean;
  const by = 76 + Math.sin(t * 0.9) * 20;
  return <AbsoluteFill style={{ background: `radial-gradient(56% 84% at ${ax}% ${ay}%, color-mix(in oklab, ${a} 74%, transparent), transparent), radial-gradient(54% 80% at ${bx}% ${by}%, color-mix(in oklab, ${b} 72%, transparent), transparent), #fbf8f3` }} />;
}

export function Film() {
  const t = useT();
  const [held] = useState(() => delayRender("The letters"));
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const faces = ["500 90px Newsreader", "400 20px Newsreader", "450 20px Figtree", "500 20px Figtree", "600 20px Figtree", "650 20px Figtree", "700 20px Figtree", "400 20px Carlito", "700 20px Carlito", "400 14px 'Noto Sans'", "400 14px Inter"];
    void Promise.all(faces.map((face) => document.fonts.load(face))).then(() => { setReady(true); continueRender(held); });
  }, [held]);
  if (!ready) return <AbsoluteFill style={{ background: "#fbf8f3" }} />;
  const hits = [...SLAM.map((at) => at + 0.1), OPEN, SENT, IN + 0.25, CLAUDE + 0.2, WORD + 0.25, GROWS + 0.1, WORK + 0.2, WEEK + 0.1, FIN + 1.74];
  const punch = hits.reduce((sum, at) => sum + kick(t - at, 1.7, 5.5), 0);
  const ry = tr(t, 5, [[0.1, -5, 0.4, 1], [PULL(0), -8, 0.85, 1], [PULL(0) + 0.9, -3, 0.4, 1], [OPEN, 5, 0.85, 1], [OPEN + 0.6, -5, 0.45, 1], [ASK, 4, 1, 0.9], [SENT, -8, 1, 0.9], [SENT + 0.7, 1, 0.33, 1], [IN, 7, 0.85, 1], [IN + 0.35, -3, 0.45, 1], [CLAUDE, -8, 0.85, 1], [CLAUDE + 0.35, 3, 0.45, 1], [WORD, 6, 0.85, 1], [WORD + 0.3, -3, 0.5, 1], [STRIP, 0, 0.85, 1], [STAGES, 5, 1, 1], [STAGES + 0.9, -4, 0.35, 1], [WORK, 5, 0.85, 1], [WORK + 0.6, -4, 0.35, 1], [TUCK, 4, 0.5, 1], [NEAR, -5, 0.8, 1], [NEAR + 0.6, 3, 0.35, 1], [WEEK, 6, 0.85, 1], [WEEK + 0.9, -5, 0.35, 1], [WALL, 0, 0.6, 1]]);
  const rx = tr(t, 0, [[PULL(0), 3, 0.85, 1], [OPEN, -3, 0.85, 1], [ASK, 2, 0.85, 1], [IN, 0, 0.85, 1], [WEEK, 5, 0.85, 1], [WEEK + 1.4, 1, 0.6, 1], [WALL, 0, 0.6, 1]]);
  const zoom = tr(t, 1.05, [[2.2, 1, 1, 1], [3.1, 1.03, 0.35, 1], [OPEN, 1, 0.85, 1], [OPEN + 0.55, 1.26, 0.75, 1], [ASK - 0.05, 1.02, 1.3, 0.85], [ASK + 0.2, 1.09, 0.5, 1], [SENT, 1, 0.85, 1], [SENT + 0.35, 1.13, 0.4, 1], [IN, 1, 0.85, 1], [IN + 0.35, 1.08, 0.4, 1], [CLAUDE, 1, 0.85, 1], [CLAUDE + 0.3, 1.08, 0.45, 1], [WORD, 1, 0.85, 1], [WORD + 0.25, 1.1, 0.5, 1], [STRIP, 1, 0.85, 1], [STAGES, 1.05, 0.35, 1], [WORK, 1, 0.85, 1], [WEEK, 1, 0.85, 1], [WEEK + 0.7, 1.05, 0.35, 1], [WALL, 1, 0.7, 1]]);
  // Where it closes in: the caret, the sentence, the page.
  const ox = tr(t, 960, [[OPEN + 0.2, 420, 1, 1], [6.5, 1280, 0.75, 1], [ASK, 960, 0.85, 1], [SENT, 770, 0.85, 1], [IN, 1225, 0.85, 1], [WORD, 960, 0.85, 1]]);
  const oy = tr(t, 540, [[OPEN + 0.2, 600, 1, 1], [SENT, 420, 0.85, 1], [IN, 214, 1.4, 1], [STRIP, 540, 0.85, 1]]);
  const drift = 1 - smooth(t, NAME, NAME + 1) * 0.5;
  const from = `${ox}px ${oy}px`;
  const view = (much: number) => `perspective(2400px) translate(${Math.sin(t * 0.9) * 6 * drift}px, ${Math.cos(t * 1.1) * 5 * drift}px) rotateX(${(rx + Math.sin(t * 1.05) * 0.7 * drift) * much}deg) rotateY(${(ry + Math.sin(t * 0.8) * 1.1 * drift) * much}deg) scale(${1 + (zoom - 1) * much + punch * 0.009 * much})`;
  return (
    <AbsoluteFill className="fl-root fl-launch fl-v3 wk-root" style={{ background: "#fbf8f3" }}>
      <Light />
      <div style={{ position: "absolute", inset: 0, transformOrigin: from, transform: view(1) }}><Everything /></div>
      <div style={{ position: "absolute", inset: 0, transform: view(0.35) }}><Says /></div>
      <div style={{ position: "absolute", inset: 0, transformOrigin: from, transform: view(1) }}><You /></div>
    </AbsoluteFill>
  );
}
