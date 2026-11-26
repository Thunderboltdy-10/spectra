"use client";

import { useState, type ComponentType } from "react";

/* What Setup's page offers to embed: small, real pieces that answer when touched. */

export type EmbedDemoKind = "code" | "flashcard_deck" | "whiteboard";
type Part = { name: string; Face: ComponentType };

const WIDE = 520;
const TALL = 130;

function wavePath(wavelength: number, amplitude: number) {
  const points: string[] = [];
  for (let x = 0; x <= WIDE; x += 4) points.push(`${x},${(TALL / 2 - amplitude * Math.sin((x / wavelength) * Math.PI * 2)).toFixed(1)}`);
  return `M${points.join("L")}`;
}

function Wavelength() {
  const [length, setLength] = useState(150);
  return (
    <>
      <svg viewBox={`0 0 ${WIDE} ${TALL}`} role="img" aria-label={`A wave with a wavelength of ${length}`}>
        <path d={`M0 ${TALL / 2}H${WIDE}`} stroke="var(--border-default)" strokeDasharray="4 5" fill="none" />
        <path d={wavePath(length, 42)} stroke="var(--hue-blue)" strokeWidth={3} strokeLinecap="round" fill="none" />
        <path d={`M${length / 4} 12H${(length * 5) / 4}`} stroke="var(--text-secondary)" strokeWidth={1.5} fill="none" />
        <path d={`M${length / 4} 7v10M${(length * 5) / 4} 7v10`} stroke="var(--text-secondary)" strokeWidth={1.5} fill="none" />
      </svg>
      <label className="setup-embed-slider">
        Wavelength
        <input type="range" min={90} max={320} value={length} onChange={(event) => setLength(Number(event.target.value))} />
      </label>
    </>
  );
}

function Amplitude() {
  const [height, setHeight] = useState(36);
  return (
    <>
      <svg viewBox={`0 0 ${WIDE} ${TALL}`} role="img" aria-label={`A wave with an amplitude of ${height}`}>
        <path d={`M0 ${TALL / 2}H${WIDE}`} stroke="var(--border-default)" strokeDasharray="4 5" fill="none" />
        <path d={wavePath(180, height)} stroke="var(--hue-violet)" strokeWidth={3} strokeLinecap="round" fill="none" />
        <path d={`M45 ${TALL / 2}V${TALL / 2 - height}`} stroke="var(--text-secondary)" strokeWidth={1.5} fill="none" />
      </svg>
      <label className="setup-embed-slider">
        Amplitude
        <input type="range" min={8} max={58} value={height} onChange={(event) => setHeight(Number(event.target.value))} />
      </label>
    </>
  );
}

function card(front: string, back: string): ComponentType {
  return function Card() {
    const [turned, setTurned] = useState(false);
    return (
      <button type="button" className="setup-embed-card" onClick={() => setTurned((value) => !value)} aria-live="polite">
        <strong>{turned ? back : front}</strong>
        <small>{turned ? "Press to see the front" : "Press to turn it over"}</small>
      </button>
    );
  };
}

const INK = "var(--text-primary)";

function PartsBoard() {
  return (
    <svg viewBox={`0 0 ${WIDE} 150`} role="img" aria-label="A labelled wave, drawn by hand">
      <path d="M30 92C62 20 92 20 124 90S186 160 218 88 282 22 314 90 378 156 408 88" stroke="var(--hue-blue)" strokeWidth={3.2} strokeLinecap="round" fill="none" />
      <path d="M78 30C96 10 118 12 136 18M131 11l6 8-10 4" stroke={INK} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <text x={148} y={24} fontSize={16} fill={INK} fontStyle="italic">
        crest
      </text>
      <path d="M170 124C158 138 140 140 126 137M132 143l-7-6 8-5" stroke={INK} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <text x={70} y={142} fontSize={16} fill={INK} fontStyle="italic">
        trough
      </text>
    </svg>
  );
}

function KindsBoard() {
  return (
    <svg viewBox={`0 0 ${WIDE} 150`} role="img" aria-label="Transverse and longitudinal waves, drawn by hand">
      <path d="M20 46q18-34 36 0t36 0 36 0 36 0 36 0" stroke="var(--hue-violet)" strokeWidth={3} strokeLinecap="round" fill="none" />
      <text x={260} y={50} fontSize={16} fill={INK} fontStyle="italic">
        transverse
      </text>
      {[20, 28, 34, 40, 48, 64, 82, 98, 106, 112, 118, 126, 142, 160, 176, 184, 190, 196, 204].map((x) => (
        <path key={x} d={`M${x} 92v34`} stroke="var(--hue-green)" strokeWidth={2.6} strokeLinecap="round" />
      ))}
      <text x={260} y={114} fontSize={16} fill={INK} fontStyle="italic">
        longitudinal
      </text>
    </svg>
  );
}

export const WORK_SHOWN: Record<EmbedDemoKind, { title: string; noun: string; parts: readonly Part[] }> = {
  code: {
    title: "Change the wave",
    noun: "page",
    parts: [
      { name: "Wavelength", Face: Wavelength },
      { name: "Amplitude", Face: Amplitude },
    ],
  },
  flashcard_deck: {
    title: "Wave words",
    noun: "card",
    parts: [
      { name: "Crest", Face: card("Crest", "The highest point of a wave") },
      { name: "Frequency", Face: card("Frequency", "How many waves pass each second") },
    ],
  },
  whiteboard: {
    title: "Lesson board",
    noun: "page",
    parts: [
      { name: "Parts of a wave", Face: PartsBoard },
      { name: "Two kinds", Face: KindsBoard },
    ],
  },
};
