import type { SpectraArtifact } from "@/features/spectra/data/api";
import type { MailSummary } from "@/features/spectra/mail/mail-types";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { treeNode } from "../../world/classes";
import { dayAt } from "../../world/story";
import { schoolDay } from "../../world/school";
import { WORKS } from "../../world/works";
import { HowWorld } from "../how-it-works/how-world";
import { LAB_METHOD, LAB_REPORT } from "../how-it-works/how-works";

/*
 * What the student on this page has in each of their accounts: some of it
 * the shared world's, the rest only here.
 */

const text = (id: string, type: string, words: string, attrs?: Record<string, unknown>) => ({ id, type, text: words, ...(attrs ? { attrs } : {}) });
const doc = (id: string, title: string, blocks: unknown[]): SpectraArtifact => ({ ...LAB_METHOD, _id: id, title, summary: "", content: { blocks }, placements: [], placementStatus: "inbox" }) as SpectraArtifact;
const sheet = (id: string, title: string, rows: (string | number)[][]): SpectraArtifact => {
  const cells = Object.fromEntries(rows.flatMap((row, down) => row.map((value, across) => [`${"ABCD"[across]}${down + 1}`, { value, ...(down ? {} : { format: { bold: true } }) }])));
  return { ...WORKS.sheet, _id: id, title, content: { workbook: { calculationMode: "automatic", locale: "en-GB" }, sheets: [{ id: `${id}-1`, name: "Sheet1", cells, tables: [], charts: [], columnWidths: { A: 140, B: 110, C: 110 } }], activeSheetId: `${id}-1` }, placements: [], placementStatus: "inbox" } as SpectraArtifact;
};

export const BUDGET_ROWS = [["Item", "Cost"], ["Projector", 40], ["Popcorn", 18], ["Posters", 12], ["Drinks", 25]];
export const TIMES_ROWS = [["Acid (mol)", "Time (s)", "Rate"], [0.5, 92, 0.011], [1, 47, 0.021], [1.5, 31, 0.032], [2, 24, 0.042]];

/** Pages in Notion. Each line is one line long in either program, so the two can be laid over each other. */
export const PAGES = [
  doc("cn-books", "Reading list", [
    text("cn-books0", "heading", "Reading list", { level: 1 }),
    text("cn-books1", "paragraph", "One book a month, and two in the summer. A line about each, so I remember it for the exam."),
    text("cn-books2", "list", "Frankenstein, Mary Shelley: who is the monster? For English, by the end of January."),
    text("cn-books3", "list", "Persepolis, Marjane Satrapi: the drawings say what the words leave out. Read it twice."),
    text("cn-books4", "list", "The Handmaid's Tale, Margaret Atwood: she never tells us her name. Ask why in class."),
    text("cn-books5", "list", "A Doll's House, Henrik Ibsen: the door at the end. It is short, so read it in one evening."),
    text("cn-books6", "paragraph", "Any film comes after the book, never before, and I write down what they changed."),
  ]),
  doc("cn-trip", "River field trip", [
    text("cn-trip0", "heading", "River field trip", { level: 1 }),
    text("cn-trip1", "paragraph", "We measure how fast the river moves at three places, and why it is faster at the last one."),
    text("cn-trip2", "list", "Site 1, under the old bridge: shallow, a lot of stones. Measure the width first."),
    text("cn-trip3", "list", "Site 2, behind the school farm: the bank is soft here, so only two people at a time."),
    text("cn-trip4", "list", "Site 3, where the streams meet: deepest of the three. Mr Okafor holds the rope."),
    text("cn-trip5", "list", "To bring: waterproof coat, tape measure, stopwatch, five corks and spare socks."),
    text("cn-trip6", "paragraph", "The bus leaves at 8:15 from the front gate, and lunch is at the second site if it is dry."),
  ]),
  doc("cn-club", "Film club", [
    text("cn-club0", "heading", "Film club", { level: 1 }),
    text("cn-club1", "paragraph", "Wednesdays at 4:30 in room 12. Everyone brings one film and one question about it."),
    text("cn-club2", "list", "Parasite, Bong Joon-ho: where are the stairs, and who is going up them each time?"),
    text("cn-club3", "list", "Spirited Away, Hayao Miyazaki: what does it cost her to forget her own name?"),
    text("cn-club4", "list", "City of God, Fernando Meirelles: who is holding the camera, and what does it get him?"),
    text("cn-club5", "paragraph", "The club pays for the popcorn out of the film night money, so keep the receipt."),
  ]),
  doc("cn-plan", "Revision plan", [
    text("cn-plan0", "heading", "Revision plan", { level: 1 }),
    text("cn-plan1", "paragraph", "Forty minutes each, then stop. The hardest one goes first, while I am still awake."),
    text("cn-plan2", "list", "Monday, respiration: the four stages out loud, then ten cards without looking."),
    text("cn-plan3", "list", "Tuesday, sequences: questions 4 to 9 from the 2022 paper, with the clock running."),
    text("cn-plan4", "list", "Wednesday, Weimar: one page on why the Enabling Act passed, from memory only."),
    text("cn-plan5", "list", "Thursday, unseen poems: two poems, twenty minutes each, and read one to Maya."),
    text("cn-plan6", "paragraph", "Friday is for whatever went wrong that week. If nothing did, it is for football."),
  ]),
  doc("cn-summer", "Summer job", [
    text("cn-summer0", "heading", "Summer job", { level: 1 }),
    text("cn-summer1", "paragraph", "The bookshop answers in March. The pool needs a first aid course done before June."),
    text("cn-summer2", "list", "The bookshop: Saturdays and two evenings. Ask if they need help with the orders."),
    text("cn-summer3", "list", "The pool: better paid, but the course is on the same weekend as the field trip."),
    text("cn-summer4", "list", "The letter: half a page, why this shop, and when I can start. No long words."),
    text("cn-summer5", "paragraph", "Ask Ms Lindqvist for a reference before the holidays, when she still has the time."),
  ]),
];
const RUBRIC = doc("cn-speech", "Speech for the open evening", [text("o1", "heading", "Speech for the open evening", { level: 1 }), text("o2", "paragraph", "Good evening, and thank you for coming. I joined this school three years ago and got lost on the way to my first lesson."), text("o3", "paragraph", "Someone I had never met walked me there. Nobody had asked them to. That is the first thing I would like you to know about this place."), text("o4", "paragraph", "The second is the labs. You can see one tonight, and Mr Okafor will let you set fire to something if you ask nicely."), text("o5", "paragraph", "The third is harder to show you in an evening, so I will tell you about a Tuesday in October instead.")]);
const BUDGET = sheet("cn-budget", "Film night budget", BUDGET_ROWS);
const TIMES = sheet("cn-times", "Rates of reaction", TIMES_ROWS);

export class ConnectedWorld extends HowWorld {
  constructor() {
    super();
    for (const work of [...PAGES, RUBRIC, BUDGET, TIMES]) this.works.set(work._id, work);
  }
}

export type Card = { id: string; node: TreeNode };
/** A work as the Library shows it; with `format`, one that is still an Office file. */
export function card(id: string, name: string, minutes: number, format?: string): Card {
  const at = dayAt(0, 20) - minutes * 60_000;
  const work = [...PAGES, RUBRIC, BUDGET, TIMES, LAB_METHOD, LAB_REPORT, ...Object.values(WORKS)].find((each) => each._id === id)!;
  const row = treeNode({ ...work, title: name, updatedAt: at }, "root");
  return { id, node: { ...row, activityAt: at, source: { ...row.source!, updatedAt: at, summary: undefined, nativeFormat: format } } as TreeNode };
}

const folder = (nodeId: string, name: string, color: string, childCount: number, minutes: number) =>
  ({ nodeId, kind: "folder", name, color, childCount, parentId: "root", activityAt: dayAt(0, 20) - minutes * 60_000 }) as unknown as TreeNode;
/** Folders in Drive. */
export const FOLDERS = [folder("cn-f-history", "History", "blue", 6, 30), folder("cn-f-club", "Film club", "green", 4, 95)];

/* ---- The week ----------------------------------------------------------- */

export const DAYS = [1, 2, 3, 4].reduce<number[]>((days) => [...days, schoolDay((days.at(-1) ?? 0) + 1)], []);
/** One thing on the calendar: the day it is on (of the four shown), when it starts, and for how long. */
export type Happening = { id: string; title: string; on: number; from: number; hours: number };
export const PERSONAL: Happening[] = [
  { id: "guitar", title: "Guitar lesson", on: 0, from: 16, hours: 1 },
  { id: "football", title: "Football training", on: 1, from: 17, hours: 1.5 },
  { id: "dentist", title: "Dentist", on: 2, from: 15.5, hours: 1 },
  { id: "film", title: "Film with Leo", on: 3, from: 17.5, hours: 1.5 },
];
export const NEW_PERSONAL: Happening = { id: "run", title: "Run with Maya", on: 2, from: 17.5, hours: 1 };
export const SCHOOL: Happening[] = [
  { id: "choir", title: "Choir", on: 0, from: 15.5, hours: 1 },
  { id: "lab", title: "Lab group", on: 0, from: 17.5, hours: 1 },
  { id: "council", title: "Council", on: 1, from: 16, hours: 1 },
  { id: "open", title: "Open evening", on: 2, from: 17.5, hours: 1.5 },
];
export const NEW_SCHOOL: Happening = { id: "maths", title: "Maths help", on: 1, from: 17.5, hours: 1 };

/* ---- To do -------------------------------------------------------------- */

export type Todo = { id: string; title: string; due?: string; done?: boolean };
export const GOOGLE_TODO: Todo[] = [
  { id: "yeast", title: "Buy yeast for the lab", due: "Tomorrow" },
  { id: "book", title: "Take the library book back", due: "Tuesday" },
  { id: "strings", title: "New guitar strings", due: "Friday" },
  { id: "photo", title: "Choose a photo for the exhibition" },
];
export const MICROSOFT_TODO: Todo[] = [
  { id: "speech", title: "Practise my speech", due: "Tomorrow" },
  { id: "form", title: "Trip form", due: "Wednesday" },
  { id: "print", title: "Print the sources", due: "Thursday" },
  { id: "locker", title: "Clear out my locker" },
];

/* ---- Mail --------------------------------------------------------------- */

const email = (id: string, who: string, subject: string, snippet: string, minutesAgo: number, more: Partial<MailSummary> = {}): MailSummary => {
  const them = { name: who, address: `${who.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com` };
  const you = { name: "You", address: "you@example.com" };
  return { id, connectionId: "cn", subject, from: them, to: [you], receivedAt: Date.now() - minutesAgo * 60_000, snippet, unread: false, attachments: false, flagged: false, focused: true, ...more };
};
const sent = (id: string, who: string, subject: string, snippet: string, minutesAgo: number, more: Partial<MailSummary> = {}): MailSummary => {
  const it = email(id, who, subject, snippet, minutesAgo, more);
  return { ...it, from: it.to[0]!, to: [it.from!] };
};
export const SENT = () => [
  sent("s1", "Maya", "Notes from Tuesday", "Here are my notes, tell me if I missed something.", 1500),
  sent("s2", "Football club", "Saturday's match", "I can come, and I can bring the spare bibs.", 1560),
];
export const NEW_SENT = () => sent("s0", "Leo", "Yeast lab report", "Hi Leo, here is my lab report. Can you check the graph?", 0, { attachments: true });
export const INBOX = () => [
  email("m1", "Football club", "Training is on pitch 2", "Same time, bring both shirts.", 95, { unread: true }),
  email("m2", "School library", "Your book is due back", "The Weimar Republic is due back this week.", 210),
  email("m3", "Maya", "Notes from Tuesday", "Thank you! The diagram is on the second page.", 372),
];
export const NEW_EMAIL = () => email("m0", "Leo", "Yeast results for the report", "I timed the last tube again and it gave 2.3 cm³.", 0, { unread: true, attachments: true });
