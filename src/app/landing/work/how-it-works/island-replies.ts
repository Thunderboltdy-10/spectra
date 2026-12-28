import { DEADLINES, schoolDay } from "../../world/school";
import { dayAt, dayName } from "../../world/story";
import { LAB_REPLY, MAKE_REPLY, PLAN_REPLY, WEEK_REPLY, type Reply } from "../../world/replies";
import { WORKS } from "../../world/works";
import { LAB_DUE, LAB_REPORT } from "./how-works";

/*
 * What the island answers on this page: the things its suggestions ask for,
 * and for anything else, what it is and what to press.
 */

const day = (at: number) => dayName(at).replace(/^./, (letter) => letter.toUpperCase());
const test = DEADLINES.biologyTest.startAt!;
const lab = dayAt(LAB_DUE, 8);

const WEEK: Reply = {
  key: "how-week",
  matches: WEEK_REPLY.matches,
  title: "What's due this week",
  steps: [{ label: "Read your ManageBac tasks" }, { label: "Read Cell respiration notes", work: WORKS.notes._id }],
  text: [
    `- **${day(test)}: Biology test.** Your notes are thinnest on the electron transport chain, so start there.`,
    `- **${day(DEADLINES.problemSet.startAt!)}: Maths problem set 4.** Questions 1 to 14.`,
    `- **${day(lab)}: Yeast lab report.** Only the conclusion is left.`,
  ].join("\n"),
};

const CARDS: Reply = {
  key: "how-cards",
  matches: MAKE_REPLY.matches,
  title: "Respiration cards",
  steps: [{ label: "Read Cell respiration notes", work: WORKS.notes._id }, { label: "Made eight flashcards", work: WORKS.cards._id }],
  text: "Eight cards, made from your notes and saved in Biology SL.",
  touched: [{ id: WORKS.cards._id, type: "flashcard_deck", title: WORKS.cards.title, action: "created" }],
};

/** The hour it finds for the lab report. */
export const LAB_TIME = dayAt(schoolDay(2), 16, 30);

const TIME: Reply = {
  key: "how-time",
  matches: (text) => LAB_REPLY.matches(text) || PLAN_REPLY.matches(text),
  title: "Time for the lab report",
  steps: [{ label: "Read Yeast lab report", work: LAB_REPORT._id }, { label: "Looked at your week" }],
  text: `${day(LAB_TIME)}, 16:30 to 17:45, after your last lesson. It is in your calendar, and you can move it.`,
};

const BETTER: Reply = {
  key: "how-better",
  matches: (text) => /do better|next time/i.test(text),
  title: "What to do better",
  steps: [{ label: "Read Yeast lab report", work: LAB_REPORT._id }],
  text: "It is at the end of your lab report.",
  touched: [{ id: LAB_REPORT._id, type: "document", title: LAB_REPORT.title, action: "edited" }],
};

const ELSE: Reply = {
  key: "how-else",
  matches: () => true,
  title: "This page",
  steps: [{ label: "Read this page" }],
  text: "On this page I only know one student's example work. Ask what is due, ask for flashcards, or ask for time to write the lab report. In your own Spectra I answer from your classes and your files.",
};

export const islandReply = (text: string) => [BETTER, CARDS, TIME, WEEK, ELSE].find((reply) => reply.matches(text))!;
