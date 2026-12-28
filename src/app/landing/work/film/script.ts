import type { Subject } from "./subjects";

/*
 * When everything happens, and what the page says while it does. The words are
 * few on purpose: each caption is one plain sentence or two about what is on
 * screen. The story runs from OPENS to CLOSES in beats, a part at a time
 * (director.ts): the scroll chooses the part and the part plays itself.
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

/** One part of the story: it plays from `from` to `to`, rests, then goes back to `again` and shows it once more. */
export type Chapter = { id: string; name: string; from: number; to: number; again?: number; /** Seconds it stays on what it came to. */ rest?: number; pace?: number };
export const CHAPTERS: Chapter[] = [
  { id: "hero", name: "Your work", from: OPENS, to: OPENS },
  { id: "set", name: "From ManageBac", from: -2.7, to: -0.35, again: -1.66, rest: 2.2 },
  { id: "together", name: "Everything for it", from: 0, to: 2.08, again: 1.12, rest: 0.9, pace: 0.8 },
  { id: "next", name: "What to do next", from: 2.6, to: 4.94, again: 2.96, rest: 1.6 },
  { id: "ask", name: "Ask your files", from: 4.95, to: 6.84, again: 5.04, rest: 2.8 },
  { id: "week", name: "Time to do it", from: 7.15, to: 8.88, again: 7.94, rest: 2.4 },
  { id: "word", name: "Word too", from: 9.25, to: 11.36, again: 9.86, rest: 1.2, pace: 0.85 },
  { id: "friend", name: "With a friend", from: 11.75, to: 14.1, again: 12.55, rest: 2.4, pace: 0.8 },
  { id: "reader", name: "Agents check it", from: 14.5, to: 17.24, again: 15.02, rest: 2.6 },
  { id: "others", name: "More agents", from: 17.55, to: 19.42, again: 18.16, rest: 2.6 },
  { id: "make", name: "Make your own", from: 19.8, to: 22.38, again: 20.22, rest: 2.4 },
  { id: "done", name: "Finished", from: 22.5, to: CLOSES },
];

export type Place = "side" | "top";
export type Line = {
  id: string;
  /** Written word by word between the first two, and gone between the last two. */
  at: [from: number, to: number, out: number, gone: number];
  place: Place;
  words: string;
};

export const linesFor = (subject: Subject, last = false): Line[] => [
  { id: "set", at: [-2.6, -2.2, -0.1, 0.12], place: "top", words: "Your task is on ManageBac. Now it is in Spectra too." },
  { id: "together", at: [0.5, 0.95, 2.2, 2.45], place: "top", words: "Everything you need for it stays together." },
  { id: "next", at: [2.95, 3.3, 4.96, 5.06], place: "side", words: "It shows you what to do next." },
  { id: "ask", at: [5.04, 5.4, 7.0, 7.2], place: "side", words: "You have a question. It finds the answer in your files." },
  { id: "week", at: [7.4, 7.7, 8.95, 9.15], place: "side", words: "It finds time in your week for the rest." },
  { id: "word", at: [9.5, 9.85, 11.42, 11.6], place: "side", words: "Write in Word if you like. It is the same document." },
  { id: "friend", at: [12.2, 12.5, 14.1, 14.3], place: "side", words: subject.board.friend },
  { id: "reader", at: [15.0, 15.4, 17.3, 17.5], place: "side", words: "Agents each do one job. This one checks your draft." },
  { id: "others", at: [17.85, 18.25, 19.45, 19.65], place: "top", words: "Other agents test you, plan your revision or mark your answers." },
  { id: "make", at: [20.0, 20.4, 22.41, 22.55], place: "side", words: "You can make your own agent. Say what it should do and give it your files." },
  { id: "done", at: [22.6, 22.95, 24.6, 24.8], place: "top", words: "When you finish, it all stays together." },
  { id: "all", at: [24.95, 25.3, 99, 100], place: "top", words: last ? "All three are done. Open one again?" : "That one is done. What do you want to do next?" },
];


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
