import { useLayoutEffect, useRef, useState } from "react";
import { AbsoluteFill, Audio, continueRender, delayRender, staticFile, useCurrentFrame } from "remotion";
import { mix, seg } from "@/app/landing/work/film/engine";
import { drawField } from "./field";
import { World } from "./places";
import { compose } from "./play";
import { BEAT, GATHER, RING, WEEK_IN } from "./time";
import { Titles } from "./titles";

const SOUND = true;

export function Opening() {
  const frame = useCurrentFrame();
  const t = frame / BEAT;
  const stage = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLCanvasElement>(null);
  const play = useRef<ReturnType<typeof compose> | null>(null);
  const [ready, setReady] = useState(false);
  const [held] = useState(() => delayRender("The letters and pictures"));

  useLayoutEffect(() => {
    const faces = ["500 90px Newsreader", "400 20px Newsreader", "500 20px Figtree", "600 20px Figtree", "400 20px Carlito", "700 20px Carlito", "400 14px 'Noto Sans'", "400 14px Inter"];
    void Promise.all([...faces.map((face) => document.fonts.load(face)), ...[...document.images].map((image) => image.decode().catch(() => undefined))]).then(() => {
      setReady(true);
    });
  }, []);
  useLayoutEffect(() => {
    if (!ready || !stage.current) return;
    play.current ??= compose(stage.current);
    const moment = play.current(t);
    const on = field.current!.getContext("2d")!;
    drawField(on, field.current!.width / 1920, moment);
    const { ring, cx, cy } = moment;
    const mask = ring <= 0 ? "linear-gradient(transparent, transparent)" : ring >= 1550 ? "none" : `radial-gradient(circle at ${cx}px ${cy}px, #000 ${Math.max(0, ring - 34)}px, transparent ${ring + 2}px)`;
    paper.current!.style.maskImage = mask;
    continueRender(held);
  }, [ready, t, frame, held]);

  const paperNow = seg(t, WEEK_IN + 0.3, WEEK_IN + 2.3);
  return (
    <AbsoluteFill className="fl-root wk-root">
      {SOUND ? <Audio src={staticFile("opening.wav")} /> : null}
      <div className="fl-dark" />
      <div ref={paper} className="fl-paper"><i style={{ opacity: 1 - paperNow }} /></div>
      <canvas ref={field} className="fl-field" width={3840} height={2160} />
      <div ref={stage} className="fl-stage wk-root"><World /></div>
      <Titles t={t} />
      <div className="fl-vignette" style={{ opacity: mix(1, 0, seg(t, RING, GATHER)) }} />
      <div className="fl-grain" style={{ backgroundImage: `url(${staticFile("grain.png")})`, backgroundSize: "384px 384px", backgroundPosition: `${(Math.floor(frame / 2) * 197) % 384}px ${(Math.floor(frame / 2) * 311) % 384}px` }} />
    </AbsoluteFill>
  );
}
