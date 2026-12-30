import type { Subject } from "./subjects";

/*
 * When everything happens, and what the page says while it does. The words are
 * few on purpose: each is one plain sentence or two about what is on screen.
 * The story runs from OPENS to CLOSES in beats and is told a scene at a time:
 * each has its own place on the page and plays its own stretch (director.ts).
 */

export const OPENS = -3;
/** The end: the first is finished, and all three wait side by side. */
export const FINISHED = 25.4;
export const CLOSES = 26;
/** Where the story slows down so that the writing can be watched: from, to, and the beats it takes. */
const SLOW: [from: number, to: number, beats: number][] = [[4.5, 4.94, 1.1], [6.52, 6.82, 2.6], [15.3, 17.4, 4.4], [18.1, 19.4, 2.2], [20.2, 21.7, 2.4], [22.5, 23.62, 4.4], [23.62, 24.7, 2.4]];

/** The story's own time after so many beats of playing. */
export function storyAt(scrolled: number) {
  let t = scrolled + OPENS;
  for (const [from, to, beats] of SLOW) {
    if (t <= from) break;
    t = t < from + beats ? from + ((t - from) / beats) * (to - from) : t - beats + (to - from);
  }
  return t;
}
/** And back: how many beats of playing it takes to get there. */
export function scrollTo(time: number) {
  let more = 0;
  for (const [from, to, beats] of SLOW) if (time > from) more += Math.min(1, (time - from) / (to - from)) * (beats - (to - from));
  return time - OPENS + more;
}

/** What a scene has on its stage; the score goes on without the rest. */
export type Part = "sleeve" | "glow" | "managebac" | "task" | "labels" | "week" | "editor" | "island" | "word" | "agents" | "maker" | "you" | "leo" | "spectra";

/**
 * One scene of the page: it waits at `from`, plays to `to` once it is in view, rests, then goes back to `again` and
 * shows it once more. One without `again` comes to something that stays, so it plays once.
 */
export type Chapter = {
  id: string;
  from: number;
  to: number;
  again?: number;
  /** Seconds it stays on what it came to. */
  rest?: number;
  pace?: number;
  parts: Part[];
  /** The paper behind it has its second light. */
  second?: boolean;
  /** Its sleeve is held up, and turns a little toward the pointer. */
  held?: boolean;
};
export const HERO: Chapter = { id: "hero", from: OPENS, to: OPENS, parts: ["sleeve", "glow"], held: true };
export const CHAPTERS: Chapter[] = [
  { id: "set", from: -1.72, to: -0.35, again: -1.66, rest: 2.6, parts: ["managebac", "task"], second: true },
  { id: "together", from: 0, to: 2.08, again: 1.12, rest: 0.9, pace: 0.8, parts: ["sleeve", "task", "labels"], second: true },
  { id: "next", from: 3.03, to: 4.94, again: 3.03, rest: 2, parts: ["sleeve", "you"], held: true },
  { id: "ask", from: 5.04, to: 6.84, again: 5.04, rest: 2.8, parts: ["sleeve", "editor", "island", "spectra"] },
  { id: "week", from: 7.94, to: 8.88, again: 7.94, rest: 2.6, parts: ["sleeve", "week"], second: true },
  { id: "word", from: 9.86, to: 11.36, again: 9.86, rest: 1.4, pace: 0.85, parts: ["sleeve", "word"] },
  { id: "friend", from: 12.55, to: 14.13, again: 12.55, rest: 2.4, pace: 0.8, parts: ["sleeve", "you", "leo"] },
  { id: "reader", from: 15.12, to: 17.24, again: 15.12, rest: 2.6, parts: ["sleeve", "editor", "agents"] },
  { id: "others", from: 18.18, to: 19.42, again: 18.18, rest: 2.8, parts: ["agents"], second: true },
  { id: "make", from: 20.3, to: 22.38, again: 20.3, rest: 2.4, parts: ["sleeve", "maker", "you"] },
  { id: "done", from: 22.46, to: CLOSES, parts: ["sleeve", "glow"], second: true, held: true },
];

/** What the page says beside a scene, and where: next to what is shown, or over it. */
export type Line = { place: "side" | "top"; words: string; /** Said instead once it has come to its end. */ then?: string };

export const lineFor = (id: string, subject: Subject, last = false): Line => ({
  set: { place: "top", words: "Your task is on ManageBac. Now it is in Spectra too." },
  together: { place: "top", words: "Everything you need for it stays together." },
  next: { place: "side", words: "It shows you what to do next." },
  ask: { place: "side", words: "You have a question. It finds the answer in your files." },
  week: { place: "side", words: "It finds time in your week for the rest." },
  word: { place: "side", words: "Write in Word if you like. It is the same document." },
  friend: { place: "side", words: subject.board.friend },
  reader: { place: "side", words: "Agents each do one job. This one checks your draft." },
  others: { place: "top", words: "Other agents test you, plan your revision or mark your answers." },
  make: { place: "side", words: "You can make your own agent. Say what it should do and give it your files." },
  done: { place: "top", words: "When you finish, it all stays together.", then: last ? "All three are done. Open one again?" : "That one is done. What do you want to do next?" },
} satisfies Record<string, Line> as Record<string, Line>)[id]!;

/** The week, from four in the afternoon to nine at night. */
export const WEEK = {
  days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
  from: 16,
  to: 21,
  busy: [
    { day: 0, at: 16, for: 1.5, name: "Football", ink: "#7a746b" },
    { day: 0, at: 19, for: 1, name: "Dinner", ink: "#7a746b" },
    { day: 1, at: 16.25, for: 1, name: "Maths homework", ink: "#6a55e0" },
    { day: 1, at: 19, for: 1, name: "Dinner", ink: "#7a746b" },
    { day: 2, at: 17.5, for: 1.5, name: "Football", ink: "#7a746b" },
    { day: 2, at: 19.5, for: 1, name: "Dinner", ink: "#7a746b" },
    { day: 3, at: 16, for: 1.5, name: "Spanish vocabulary", ink: "#c43c55" },
    { day: 3, at: 19, for: 1, name: "Dinner", ink: "#7a746b" },
    { day: 4, at: 17, for: 3, name: "Birthday party", ink: "#7a746b" },
  ],
  work: [
    { day: 1, at: 17.5, for: 1.25 },
    { day: 2, at: 16, for: 1.25 },
    { day: 3, at: 17.75, for: 1 },
  ],
} as const;
