import type { WorkCard } from "@/features/spectra/assistants/contract";
import type { ActorIdentity } from "@/features/spectra/collaboration/interaction-model";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { dayAt, dayName } from "../../world/story";
import { DAYS } from "../../world/school";
import { NOTES_CONTENT, WORKS } from "../../world/works";
import { LAB_DUE, LAB_REPORT } from "../how-it-works/how-works";
import { PRESENTATION, told } from "../how-it-works/how-world";
import { Opened, Part, Works } from "./cards";
import type { Talk, Wait } from "./talk";

/*
 * What ChatGPT and Claude do on this page when they are asked: the few things
 * it shows, each with Spectra's own part in it.
 */

type Deck = { slides: Array<{ id: string; objects: Array<{ id: string }> }> };
type Clock = { wait: Wait; signal: AbortSignal };
export type Answering = {
  talk: Talk;
  /** Opens an artifact beside the conversation. */
  bring: (work: SpectraArtifact) => void;
  open: () => void;
  write: (on: SpectraArtifact, from: unknown, to: unknown, clock: Clock, actor?: ActorIdentity) => Promise<void>;
  /** The same for slides, one thing on them after another. */
  build: (on: SpectraArtifact, to: Deck, clock: Clock) => Promise<void>;
};
type Answer = (room: Answering, clock: Clock) => Promise<void>;

export const ASKS = {
  notes: "Make me notes on cell respiration for my biology test",
  slides: "Make slides on the four stages of respiration",
  due: "What do I have to hand in this week?",
  oxygen: "What did my notes say about oxygen?",
  cards: "Quiz me on respiration",
  lab: "What did my yeast experiment show?",
} as const;

const NOTES = { ...WORKS.notes, content: { blocks: NOTES_CONTENT.blocks.slice(0, 1) } } as SpectraArtifact;
const NOTES_DONE = { blocks: NOTES_CONTENT.blocks.slice(0, 7) };

const DECK = PRESENTATION.content as Deck;
const STAGES = DECK.slides.find((slide) => slide.id === "s3")!;
const SLIDES_DONE: Deck = { ...DECK, slides: [STAGES, ...DECK.slides.filter((slide) => slide !== STAGES)] };
const SLIDES_START: Deck = { ...DECK, slides: [{ ...STAGES, objects: STAGES.objects.slice(0, 1) }] };
const SLIDES = { ...PRESENTATION, title: "The four stages", content: SLIDES_START } as SpectraArtifact;

const dayKey = (days: number) => {
  const date = new Date(dayAt(days, 12));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const DUE: WorkCard[] = [
  { workUnitId: "unit-lab", title: "Yeast lab report", message: "The results are written.", dueDay: dayKey(LAB_DUE), next: "Finish the conclusion", status: "active", canOpen: true },
  { workUnitId: "unit-test", title: "Biology test", message: "You know 5 of the 8 cards.", dueDay: dayKey(DAYS.biologyTest), next: "Go over the three you missed", status: "active", canOpen: true },
].sort((a, b) => a.dueDay.localeCompare(b.dueDay)) as WorkCard[];
const soonest = DUE[0]!;
const dayOf = (days: number) => dayName(dayAt(days, 9)).replace(/^./, (letter) => letter.toUpperCase());

const make = (start: SpectraArtifact, words: string, write: (room: Answering, clock: Clock) => Promise<void>): Answer => async (room, clock) => {
  await clock.wait(420);
  room.talk.put(<Opened work={start} onOpen={room.open} />);
  room.bring(start);
  await clock.wait(650);
  const saying = room.talk.say(words, clock.wait);
  await Promise.all([saying, write(room, clock)]);
};
const show = (work: SpectraArtifact, words: string, region?: string): Answer => async (room, clock) => {
  await clock.wait(700);
  room.talk.put(<Part work={work} region={region} onOpen={() => room.bring(work)} />);
  await clock.wait(320);
  await room.talk.say(words, clock.wait);
};

const ANSWERS: Array<{ like: RegExp; answer: Answer }> = [
  { like: /slide|present|powerpoint/i, answer: make(SLIDES, "Your slides are open next to this chat. I used your own notes, and you can change anything on them.", (room, clock) => room.build(SLIDES, SLIDES_DONE, clock)) },
  { like: /quiz|flash|test me|cards/i, answer: show(told(WORKS.cards), "Press the card to turn it over. These are your own flashcards, so the ones you miss come back.") },
  {
    like: /due|hand in|deadline|homework|this week|next|managebac/i,
    answer: async (room, clock) => {
      await clock.wait(700);
      const open = (card: WorkCard) => room.bring(card.workUnitId === "unit-lab" ? LAB_REPORT : told(WORKS.cards));
      room.talk.put(<Works cards={DUE} onContinue={open} />);
      await clock.wait(320);
      await room.talk.say(`Start with the ${soonest.title === "Biology test" ? "biology test" : "lab report"}. ManageBac says ${dayOf(soonest.workUnitId === "unit-lab" ? LAB_DUE : DAYS.biologyTest)}, and there is one step left in it.`, clock.wait);
    },
  },
  { like: /yeast|experiment|\blab\b/i, answer: show(LAB_REPORT, "It worked best at 35 °C. Above that it made less and less gas, and at 55 °C there was almost none.", "r-a1") },
  { like: /oxygen|what did|my notes say|find/i, answer: show(WORKS.notes, "You wrote that without oxygen only glycolysis runs, so there is far less ATP.", "n-anaerobic-text") },
  { like: /note|document|write|essay|report|revis|study|summar/i, answer: make(NOTES, "Your notes are open next to this chat, and saved in Biology SL. Write in them whenever you like.", (room, clock) => room.write(NOTES, NOTES.content, NOTES_DONE, clock)) },
];

/** What is done about someone's words. */
export function answerTo(text: string): Answer {
  return (
    ANSWERS.find(({ like }) => like.test(text))?.answer ??
    (async (room, clock) => {
      await clock.wait(500);
      await room.talk.say("This one only knows a few things. Ask it for notes, slides or flashcards on respiration, or what is due this week.", clock.wait);
    })
  );
}
