/*
 * What the page says and what is on its paper. The words are few on purpose:
 * each caption is one plain sentence about what is on screen while it shows.
 */

/** How long the shot is, and how much scroll a beat takes (in window heights). */
export const BEATS = 25;
export const BEAT = 0.66;

export type Place = "side" | "top" | "low";
export type Line = {
  id: string;
  /** Written word by word between these two beats, and gone between the next two. */
  at: [from: number, to: number, out: number, gone: number];
  place: Place;
  words: string;
};

export const LINES: Line[] = [
  { id: "together", at: [0.75, 1.2, 2.2, 2.5], place: "top", words: "Your draft, the article, your teacher's instructions. They stay together." },
  { id: "monday", at: [2.75, 3.15, 4.65, 4.85], place: "side", words: "On Monday, it shows you what to do next." },
  { id: "ask", at: [4.95, 5.3, 7.0, 7.2], place: "side", words: "You have a question. It finds the answer in your files." },
  { id: "week", at: [7.25, 7.6, 8.95, 9.15], place: "side", words: "It finds time in your week for the rest." },
  { id: "word", at: [9.45, 9.8, 11.35, 11.55], place: "side", words: "On Wednesday you write in Word. It is the same document." },
  { id: "friend", at: [12.0, 12.35, 14.1, 14.3], place: "side", words: "On Thursday a friend helps you with the diagram." },
  { id: "friday", at: [14.9, 15.2, 17.0, 17.2], place: "side", words: "On Friday you hand it in." },
  { id: "class", at: [17.86, 18.16, 18.85, 19.05], place: "top", words: "Your teacher sees everyone's work come in." },
  { id: "whose", at: [19.4, 19.75, 20.6, 20.8], place: "side", words: "They can see which words are yours, and which are Spectra's." },
  { id: "agent", at: [20.9, 21.25, 22.2, 22.4], place: "side", words: "Their agent reads it first. They decide the mark." },
  { id: "back", at: [22.65, 23.0, 23.7, 23.9], place: "side", words: "You get it back with their feedback." },
  { id: "all", at: [24.05, 24.4, 99, 100], place: "top", words: "All your work is kept like this." },
];

/** Where each part is complete: with less motion asked for, the page goes from one to the next. */
export const RESTS = [0, 1.95, 3.45, 6.92, 8.88, 10.92, 14.08, 15.95, 16.99, 18.7, 20.55, 22.25, 23.6, 25];

/** The five days the story runs through, and the beat each begins at. */
export const DAYS = [
  { name: "Monday", short: "Mon", from: 2.7 },
  { name: "Tuesday", short: "Tue", from: 7.2 },
  { name: "Wednesday", short: "Wed", from: 9.2 },
  { name: "Thursday", short: "Thu", from: 11.5 },
  { name: "Friday", short: "Fri", from: 14.6 },
] as const;
export const WEEK_ENDS = 17.1;

export const DRAFT = {
  heading: "Who pays the sugar tax?",
  opening:
    "In January the town put a tax of 20 cents on every litre of sugary drink. This commentary looks at who really pays it.",
  before:
    "When the price goes up, most people keep buying. They are used to these drinks and few others taste the same. Demand is inelastic,",
  typed: " so in the short run the buyers pay most of the tax. ",
  found: "In the first year sales fell by only 2%, while prices rose by 9%.",
  word: "Over time this can change. Shops begin to sell more drinks without sugar, and people get used to them.",
} as const;

export const QUESTION = "Does the article have a number for this?";

export const ARTICLE = {
  title: "One year of the sugar tax",
  before: "Shops expected people to stop buying. Most of them did not.",
  key: "Sales fell by only 2% in the first year, while prices rose by 9%.",
  after:
    "Shop owners say customers complained in the first weeks and then went back to what they always bought. A few smaller brands changed their recipes to avoid the tax.",
  more: "The town says it will use the money for sports grounds and will look at the tax again in two years.",
} as const;

/** The week, from four in the afternoon to nine at night. */
export const WEEK = {
  from: 16,
  to: 21,
  busy: [
    { day: 0, at: 16, for: 1.5, name: "Football" },
    { day: 0, at: 19, for: 1, name: "Dinner" },
    { day: 1, at: 16.5, for: 1, name: "Maths homework" },
    { day: 1, at: 19, for: 1, name: "Dinner" },
    { day: 2, at: 17.5, for: 1.5, name: "Football" },
    { day: 2, at: 19.5, for: 1, name: "Dinner" },
    { day: 3, at: 16, for: 1.5, name: "Biology revision" },
    { day: 3, at: 19, for: 1, name: "Dinner" },
    { day: 4, at: 17, for: 3, name: "Birthday party" },
  ],
  work: [
    { day: 1, at: 17.75, for: 1, name: "Find evidence" },
    { day: 2, at: 16, for: 1.25, name: "Write the last part" },
    { day: 3, at: 17.75, for: 1, name: "Finish the diagram" },
  ],
} as const;

export const CLASSMATES = [
  "Ana", "Tom", "Yuki", "Sofia", "Omar", "Lucia", "Noah", "Priya", "Hugo", "Emma", "Mateo",
  "Leo", "Zara", "Adam", "Ines", "Sam", "Aiko", "Marco", "Nora", "Eli", "Julia", "Dani", "Mia",
] as const;
/** Who has not handed in yet. */
export const WAITING = [4, 20];

export const REVIEW = [
  { criterion: "Diagram", mark: "3 of 3", said: "Clear, and it shows who pays each part of the tax." },
  { criterion: "Evaluation", mark: "2 of 3", said: "Say more about what happens in the long run." },
] as const;
export const MARK = { score: 12, of: 14 } as const;
export const FEEDBACK = "Good use of the article. Next time, say more about the long run.";
