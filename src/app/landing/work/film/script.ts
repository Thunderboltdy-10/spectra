import type { Subject } from "./subjects";

/*
 * When everything happens, and what the page says while it does. The words are
 * few on purpose: each caption is one plain sentence about what is on screen.
 *
 * The story runs from OPENS to CLOSES in beats. At two points it holds still
 * while something small plays inside it, so the scroll's own playhead is
 * longer than the story: `clock` reads one from the other.
 */

export const OPENS = -3;
export const CLOSES = 25;
/** How much scroll a beat takes, in window heights. */
export const BEAT = 0.6;

const HOLDS = [
  { id: "coach", at: 15.3, long: 2.3 },
  { id: "hand", at: 16.3, long: 1.5 },
] as const;
type HoldId = (typeof HOLDS)[number]["id"];
export const BEATS = CLOSES - OPENS + HOLDS.reduce((sum, hold) => sum + hold.long, 0);

export type Moment = { t: number } & Record<HoldId, number>;
/** Where the story is when the playhead is at `p`, and how far into each hold. */
export function clock(p: number): Moment {
  let t = p + OPENS;
  const now: Moment = { t, coach: 0, hand: 0 };
  for (const hold of HOLDS) {
    const into = Math.min(hold.long, Math.max(0, t - hold.at));
    now[hold.id] = into;
    t -= into;
  }
  now.t = t;
  return now;
}
/** The playhead for a moment of the story, or for one inside a hold. */
export const when = (t: number) => t - OPENS + HOLDS.reduce((sum, hold) => sum + (t > hold.at ? hold.long : 0), 0);
export const within = (id: HoldId, into: number) => when(HOLDS.find((hold) => hold.id === id)!.at) + into;

export type Place = "side" | "top";
export type Line = {
  id: string;
  /** Written word by word between the first two (on the playhead), and gone between the last two. */
  at: [from: number, to: number, out: number, gone: number];
  place: Place;
  words: string;
};
const told = (from: number, to: number, out: number, gone: number): Line["at"] => [when(from), when(to), when(out), when(gone)];

export const linesFor = (subject: Subject): Line[] => [
  { id: "set", at: told(-2.45, -1.95, -0.1, 0.12), place: "top", words: "Your teacher sets it on ManageBac. It appears in Spectra." },
  { id: "together", at: told(0.5, 0.95, 2.2, 2.45), place: "top", words: "Everything you need for it stays together." },
  { id: "monday", at: told(2.95, 3.3, 4.65, 4.85), place: "side", words: "On Monday, it shows you what to do next." },
  { id: "ask", at: told(4.95, 5.3, 7.0, 7.2), place: "side", words: "You have a question. It finds the answer in your files." },
  { id: "week", at: told(7.4, 7.7, 8.95, 9.15), place: "side", words: "It finds time in your week for the rest." },
  { id: "word", at: told(9.5, 9.85, 11.3, 11.5), place: "side", words: "On Wednesday you write in Word. It is the same document." },
  { id: "friend", at: told(12.2, 12.5, 14.1, 14.3), place: "side", words: subject.board.friend },
  { id: "coach", at: [within("coach", 0.1), within("coach", 0.5), when(15.36), when(15.5)], place: "side", words: "Your teacher’s agent tells you what to fix first." },
  { id: "friday", at: told(15.75, 16.0, 17.0, 17.2), place: "side", words: "On Friday you hand it in." },
  { id: "class", at: told(17.86, 18.16, 18.85, 19.05), place: "top", words: "Your teacher sees everyone’s work come in." },
  { id: "whose", at: told(19.5, 19.85, 20.65, 20.85), place: "side", words: "They read it, and see what Spectra wrote." },
  { id: "marks", at: told(20.95, 21.25, 22.15, 22.35), place: "side", words: "They give you a mark and a few words." },
  { id: "back", at: told(22.65, 23.0, 23.7, 23.9), place: "side", words: "You get it back with their feedback." },
  { id: "all", at: [when(24.05), when(24.4), 99, 100], place: "top", words: "All your work is kept like this." },
];

/** Where each part is complete: with less motion asked for, the page goes from one to the next. */
export const RESTS = [
  0, when(-0.35), when(1.95), when(3.45), when(6.92), when(8.88), when(10.92), when(14.08), within("coach", 2), when(16.0), within("hand", 1),
  when(16.99), when(18.7), when(20.55), when(22.0), when(23.6), when(CLOSES),
];

/** The five days: when each one's divider turns up. */
export const DAYS = [
  { name: "Monday", short: "Mon", from: 2.4 },
  { name: "Tuesday", short: "Tue", from: 7.05 },
  { name: "Wednesday", short: "Wed", from: 9.05 },
  { name: "Thursday", short: "Thu", from: 11.85 },
  { name: "Friday", short: "Fri", from: 14.35 },
] as const;

/** The week, from four in the afternoon to nine at night. */
export const WEEK = {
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

export const CLASSMATES = [
  "Ana", "Tom", "Yuki", "Sofia", "Omar", "Lucia", "Noah", "Priya", "Hugo", "Emma", "Mateo",
  "Leo", "Zara", "Adam", "Ines", "Sam", "Aiko", "Marco", "Nora", "Eli", "Julia", "Dani", "Mia",
] as const;
/** Who has not handed in yet. */
export const WAITING = [4, 20];
