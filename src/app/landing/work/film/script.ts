/*
 * When everything happens, and what the page says while it does. The words are
 * few on purpose: each caption is one plain sentence about what is on screen.
 * The story runs from 0 to BEATS, in beats of scroll.
 */

export const BEATS = 28;
/** How much scroll a beat takes, in window heights. */
export const BEAT = 0.62;

/** Where each part of the story begins and ends. */
export const AT = {
  managebac: [0.3, 2.2],
  work: [2.2, 4.5],
  ask: [4.75, 5.75],
  draft: [5.85, 9.2],
  board: [9.6, 12.9],
  sheet: [13.3, 15.6],
  word: [15.8, 18.1],
  calendar: [18.2, 20.2],
  shelf: [20.4, 21.7],
  reader: [21.8, 23.5],
  make: [23.6, 25.4],
  made: [25.4, 26.4],
  end: [26.5, BEATS],
} as const satisfies Record<string, readonly [number, number]>;

export type Line = {
  id: string;
  /** Written word by word between the first two, and gone between the last two. */
  at: [from: number, to: number, out: number, gone: number];
  words: string;
};

export const LINES: Line[] = [
  { id: "managebac", at: [1.0, 1.4, 2.15, 2.35], words: "Your task is on ManageBac." },
  { id: "work", at: [2.65, 3.05, 4.4, 4.6], words: "In Spectra, everything for it is in one place." },
  { id: "draft", at: [4.75, 5.15, 9.15, 9.35], words: "Ask for help, and it writes with you." },
  { id: "board", at: [9.65, 10.05, 12.85, 13.05], words: "Friends can work on it too, all at the same time." },
  { id: "sheet", at: [13.35, 13.75, 15.55, 15.75], words: "It does the sums in your spreadsheet." },
  { id: "word", at: [16.1, 16.5, 17.75, 17.95], words: "You prefer Word? It is the same document." },
  { id: "week", at: [18.3, 18.7, 20.15, 20.35], words: "It finds time in your week for the rest." },
  { id: "agents", at: [20.45, 20.85, 21.6, 21.8], words: "Agents each know one job." },
  { id: "reader", at: [21.95, 22.3, 23.4, 23.6], words: "This one checks your draft." },
  { id: "make", at: [23.7, 24.1, 26.3, 26.5], words: "You can make your own. Tell it the job." },
  { id: "end", at: [26.6, 27.0, 99, 100], words: "Tomorrow, open it and carry on." },
];

/** Where each part is complete: with less motion asked for, the page goes from one to the next. */
export const RESTS = [0, 1.9, 3.6, 5.75, 8.0, 9.12, 11.4, 12.82, 15.52, 17.5, 20.1, 21.55, 22.5, 23.3, 25.2, 26.2, BEATS];
