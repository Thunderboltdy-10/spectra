import type { SpectraArtifact } from "@/features/spectra/data/api";
import type { MailSummary } from "@/features/spectra/mail/mail-types";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { treeNode } from "../../world/classes";
import { dayAt } from "../../world/story";
import { schoolDay } from "../../world/school";
import { WORKS } from "../../world/works";
import { HowWorld } from "../how-it-works/how-world";
import { LAB_METHOD } from "../how-it-works/how-works";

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

/** Pages in Notion. */
export const PAGES = [
  doc("cn-books", "Reading list", [text("b1", "heading", "Reading list", { level: 1 }), text("b2a", "list", "Frankenstein"), text("b2b", "list", "Persepolis"), text("b2c", "list", "The Handmaid's Tale"), text("b2d", "list", "A Doll's House"), text("b3", "paragraph", "One a month, two in summer.")]),
  doc("cn-trip", "River field trip", [text("t1", "heading", "River field trip", { level: 1 }), text("t2", "paragraph", "We measure how fast the river moves at three places."), text("t3a", "list", "Waterproof coat"), text("t3b", "list", "Tape measure"), text("t3c", "list", "Stopwatch"), text("t3d", "list", "Spare socks")]),
  doc("cn-club", "Film club", [text("f1", "heading", "Film club", { level: 1 }), text("f2", "paragraph", "Wednesdays at 4:30 in room 12. Everyone brings one film and one question about it."), text("f3a", "list", "Parasite"), text("f3b", "list", "Spirited Away"), text("f3c", "list", "City of God")]),
  doc("cn-plan", "Revision plan", [text("p1", "heading", "Revision plan", { level: 1 }), text("p2a", "list", "Monday: respiration"), text("p2b", "list", "Tuesday: sequences"), text("p2c", "list", "Wednesday: Weimar"), text("p2d", "list", "Thursday: unseen poems"), text("p3", "paragraph", "Forty minutes each, then stop.")]),
  doc("cn-summer", "Summer job", [text("s1", "heading", "Summer job", { level: 1 }), text("s2", "paragraph", "The bookshop answers in March. The pool needs a first aid course before June."), text("s3a", "list", "Write the letter"), text("s3b", "list", "Ask for a reference")]),
];
const RUBRIC = doc("cn-speech", "Speech for the open evening", [text("o1", "heading", "Speech for the open evening", { level: 1 }), text("o2", "paragraph", "Good evening, and thank you for coming. I joined this school three years ago and got lost on the way to my first lesson.")]);
const BUDGET = sheet("cn-budget", "Film night budget", [["Item", "Cost"], ["Projector", 40], ["Popcorn", 18], ["Posters", 12], ["Drinks", 25]]);
const TIMES = sheet("cn-times", "Rates of reaction", [["Acid (mol)", "Time (s)", "Rate"], [0.5, 92, 0.011], [1, 47, 0.021], [1.5, 31, 0.032], [2, 24, 0.042]]);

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
  const work = [...PAGES, RUBRIC, BUDGET, TIMES, LAB_METHOD, ...Object.values(WORKS)].find((each) => each._id === id)!;
  const row = treeNode({ ...work, title: name, updatedAt: at }, "root");
  return { id, node: { ...row, activityAt: at, source: { ...row.source!, updatedAt: at, summary: undefined, nativeFormat: format } } as TreeNode };
}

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
  sent("s1", "Maya", "Notes from Tuesday", "Here are my notes, tell me if I missed something.", 1620),
  sent("s2", "Football club", "Saturday's match", "I can come, and I can bring the spare bibs.", 3100, { attachments: false }),
];
export const NEW_SENT = () => sent("s0", "Leo", "Yeast lab report", "Hi Leo, here is my lab report. Can you check the graph?", 0, { attachments: true });
export const INBOX = () => [
  email("m1", "Football club", "Training is on pitch 2", "Same time, bring both shirts.", 95, { unread: true }),
  email("m2", "School library", "Your book is due back", "The Weimar Republic is due back this week.", 210),
];
export const NEW_EMAIL = () => email("m0", "Leo", "Yeast results for the report", "I timed the last tube again and it gave 2.3 cm³.", 0, { unread: true, attachments: true });
