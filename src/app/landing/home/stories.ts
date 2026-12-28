import type { BriefSuggestion } from "@/features/spectra/today/daily-brief";
import type { WorkUnitRead } from "@/features/spectra/work-units/work-unit-model";
import { DAYS, DEADLINES, PLAN_BLOCKS, ZONE, initialCalendar, schoolDay, type WireItem } from "../world/school";
import { dayAt, dayName } from "../world/story";
import { CLASSES, WORKS, type ClassKey } from "../world/works";
import { LAB_CRITERIA, LAB_METHOD, LAB_REPORT, linkOf, unitOf } from "../work/how-it-works/how-works";
import type { HowWorld } from "../work/how-it-works/how-world";

/*
 * Whose Home is shown beside the form: a student's morning to sign in, a
 * teacher's afternoon to sign up, and for an invitation the first day of
 * someone whose classes are just arriving. Each starts with something on it
 * and takes a few small steps.
 */

export type HomeKind = "student" | "teacher" | "joining";
type Story = { start: number; calendar: WireItem[]; brief: BriefSuggestion[]; /** The works in progress. */ units: (theirs: WorkUnitRead[]) => WorkUnitRead[]; steps: ((world: HowWorld) => void)[] };

function item(id: string, key: ClassKey, title: string, kind: "official_event" | "official_deadline", from: number, minutes = 0, location?: string): WireItem {
  return {
    id,
    kind,
    title,
    startAt: from,
    endAt: from + minutes * 60_000,
    timezone: ZONE,
    status: "active",
    sourceLocked: true,
    source: { provider: "managebac", recordId: `${id}-record`, state: { kind: "available" } },
    location,
    classId: CLASSES[key].providerClassId,
    linkedWorkIds: [],
    revision: 1,
  };
}

const suggest = (next: BriefSuggestion) => (world: HowWorld) => world.suggest((was) => [...was.filter((each) => each.title !== next.title), next]);
const finish = (index: number, doneId?: string) => (world: HowWorld) => world.suggest((was) => was.map((each, at) => (at === index ? { ...each, done: true, doneId } : each)));
const place = (...items: WireItem[]) => (world: HowWorld) => items.forEach((each) => world.place(each));

/** The day's lessons, and what is ahead: the lessons of the days after would crowd out what is due on them. */
const today = () => initialCalendar().filter(({ kind, startAt = 0 }) => kind !== "official_event" || startAt < dayAt(1, 0));

const STORIES: Record<HomeKind, () => Story> = {
  student: () => ({
    start: dayAt(0, 7, 20),
    calendar: today(),
    units: (all) => all,
    brief: [
      { kind: "open", title: "Go over the respiration cards", why: `Your Biology test is ${dayName(DEADLINES.biologyTest.startAt!)}. Eight cards, ten minutes.`, targetId: WORKS.cards._id, workType: "flashcard_deck" },
      { kind: "make", title: "Make a quiz from your notes", why: "They are thinnest on the electron transport chain.", prompt: "Make a quiz from my respiration notes", workType: "quiz" },
    ],
    steps: [
      place(DEADLINES.sourceAnalysis),
      suggest({ kind: "open", title: "Read the two sources", why: `Your source analysis is due ${dayName(DEADLINES.sourceAnalysis.startAt!)}.`, targetId: WORKS.ia._id, workType: "document" }),
      finish(1, WORKS.quiz._id),
      place(...PLAN_BLOCKS),
    ],
  }),
  teacher: () => ({
    start: dayAt(0, 14, 40),
    units: () => [
      unitOf("unit-respiration", "Lessons on respiration", schoolDay(2), { cardMessage: "The slides are ready to teach from.", told: true, links: [linkOf(WORKS.deck, "draft"), linkOf(WORKS.quiz, "practice"), linkOf(WORKS.notes, "material")] }),
      unitOf("unit-reports", "Yeast lab reports", DAYS.sourceAnalysis, { cardMessage: "Nine of them are read.", told: true, links: [linkOf(LAB_REPORT, "draft"), linkOf(LAB_CRITERIA, "criteria"), linkOf(LAB_METHOD, "material")] }),
    ],
    calendar: [
      item("teach-0", "biology", "Biology HL", "official_event", dayAt(0, 15, 10), 80, "Lab 3"),
      item("teach-1", "biology", "Biology SL", "official_event", dayAt(schoolDay(1), 10, 10), 80, "Lab 3"),
      item("teach-2", "biology", "Biology HL", "official_event", dayAt(schoolDay(3), 8, 30), 80, "Lab 3"),
      item("teach-lab", "biology", "Yeast lab reports", "official_deadline", dayAt(DAYS.sourceAnalysis, 16, 0)),
    ],
    brief: [
      { kind: "open", title: "Read the last lab reports", why: "Four of them do not use their own numbers yet.", targetId: LAB_REPORT._id, workType: "document" },
      { kind: "make", title: "Slides for the next lesson", why: "Respiration, from your scheme of work.", prompt: "Make slides on respiration", workType: "presentation" },
    ],
    steps: [
      finish(1, WORKS.deck._id),
      place(item("teach-quiz", "biology", "Quiz on respiration", "official_deadline", dayAt(schoolDay(2), 12, 30))),
      suggest({ kind: "open", title: "See who needs another look", why: "Most of the class missed the same three questions.", targetId: WORKS.quiz._id, workType: "quiz" }),
    ],
  }),
  joining: () => ({
    start: dayAt(0, 8, 5),
    calendar: [],
    units: () => [],
    // Nothing is suggested yet: Home shows what it shows on anyone's first day.
    brief: [],
    steps: [
      place(...today().filter(({ kind }) => kind === "official_event")),
      place(DEADLINES.problemSet),
      place(DEADLINES.biologyTest),
      place(DEADLINES.sourceAnalysis, DEADLINES.essay),
    ],
  }),
};

export const storyOf = (kind: HomeKind) => STORIES[kind]();
