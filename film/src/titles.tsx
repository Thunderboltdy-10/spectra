import type { CSSProperties, ReactNode } from "react";
import { Icon } from "@/components/icons";
import { clamp } from "@/app/landing/work/film/engine";
import { ManageBacMark } from "@/app/landing/work/outside/chrome";
import { FileIcon, WordIcon } from "@/app/landing/work/desktop/marks";
import { arrives, GATHER, PER_PLACE, PULL_BACK, PUSH, WEEK_IN } from "./time";

/* What the film says. Plain sentences about what is on screen, one at a time, and each says one thing. */

export const PDF = ({ size }: { size: number }) => <FileIcon kind="pdf" size={size} />;
export const Chat = ({ size }: { size: number }) => (
  <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden>
    <rect width="48" height="48" rx="12" fill="#2fb573" />
    <path d="M24 11.500c-8.300 0-14.500 5.200-14.500 11.800 0 3.900 2.100 7.300 5.500 9.400L13.700 38l6.500-3.300c1.200.3 2.500.4 3.800.4 8.300 0 14.500-5.200 14.500-11.800S32.300 11.500 24 11.500z" fill="#fff" />
  </svg>
);
export const MARKS: ((props: { size: number }) => ReactNode)[] = [
  ({ size }) => <ManageBacMark size={size} />,
  PDF,
  ({ size }) => <WordIcon size={size} />,
  Chat,
  ({ size }) => <Icon name="onenote" size={size} />,
];
export const NAMES = ["ManageBac", "PDF", "Word", "Chat", "OneNote"];

type Title = { from: number; to: number; words: string; mark?: number; tone: "dark" | "light"; place: "middle" | "top" | "side"; amber?: string };
const PLACE = ["Your task is on ManageBac.", "Your article is a PDF.", "Your draft is in Word.", "Your diagram is in a chat.", "Your notes are in OneNote."];
export const TITLES: Title[] = [
  { from: -0.38, to: 3.25, words: "Your Economics IA is due on Friday.", tone: "dark", place: "middle", amber: "Friday." },
  ...PLACE.map((words, index): Title => ({ from: arrives(index) - 0.25, to: arrives(index) + PER_PLACE - 0.75, words, mark: index, tone: "dark", place: "top" })),
  { from: PULL_BACK + 0.1, to: 23.2, words: "Your work is in five different places.", tone: "dark", place: "top" },
  { from: GATHER + 2, to: WEEK_IN - 0.15, words: "Spectra puts it all in one place.", tone: "light", place: "top" },
  { from: WEEK_IN + 1.7, to: PUSH, words: "It finds time in your week to finish it.", tone: "light", place: "side" },
];

const out = (k: number) => 1 - Math.pow(1 - k, 3);
const HUES = ["#4f9fe6", "#9176e8", "#ff8a5c"];

export function Titles({ t }: { t: number }) {
  return TITLES.map((title) => {
    if (t < title.from || t > title.to + 0.5) return null;
    const words = title.words.split(" ");
    const gone = clamp((t - title.to) / 0.42);
    const Mark = title.mark === undefined ? null : MARKS[title.mark]!;
    const ink = title.tone === "dark" ? "#f6f2ea" : "#1d1b21";
    // The mark stands before the program's name.
    const at = words.length - 1;
    return (
      <h1 key={title.words} className="fl-title" data-place={title.place} style={{ opacity: 1 - gone, translate: `0 ${-14 * gone * gone}px`, filter: gone ? `blur(${gone * 8}px)` : undefined } as CSSProperties}>
        {words.map((word, index) => {
          const k = clamp((t - title.from - index * 0.085) / 0.95);
          const e = out(k);
          const colour = clamp((k - 0.28) / 0.6);
          const hue = HUES[Math.min(HUES.length - 1, Math.floor((index / words.length) * HUES.length))];
          const own = word === title.amber ? "#ffb35c" : ink;
          return (
            <span key={index}>
              <span className="fl-word" style={{ opacity: clamp(k * 3), translate: `0 ${(1 - e) * 0.3}em`, filter: k < 1 ? `blur(${(1 - e) * 14}px)` : undefined, color: k < 1 ? `color-mix(in oklab, ${own} ${colour * 100}%, ${hue})` : own }}>
                {Mark && index === at ? <i className="fl-mark" style={{ scale: 0.6 + 0.4 * out(clamp((k - 0.1) / 0.8)) }}><Mark size={66} /></i> : null}
                {word}
              </span>{" "}
            </span>
          );
        })}
      </h1>
    );
  });
}
