"use client";

import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { ShowcaseTime } from "@/features/spectra/showcase/showcase-time";
import type { BriefSuggestion } from "@/features/spectra/today/daily-brief";
import { HomeDay } from "@/features/spectra/today/home-day";
import { arrival, glide, morph, settle, snapshot } from "../../kit/filing";
import { InlineStudio } from "../../kit/inline-studio";
import { useWorld } from "../../kit/world-context";
import { PEOPLE, useHands } from "../../spectra/hands";
import { flash } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import { DAYS } from "../../world/school";
import { STORY, dayAt, dayName } from "../../world/story";
import { WORKS } from "../../world/works";
import { ManageBacMark } from "../outside/chrome";
import { LAB_DUE, LAB_REPORT } from "./how-works";
import { YOU, type HowWorld } from "./how-world";
import { useTheirs, usePresses } from "./theirs";
import { Thought, tone } from "./thought";

/*
 * Home: what to do next on the left, the days on the right. What ManageBac
 * and an email say turns into something to do, and one press does it.
 */

const dayKey = (days: number) => {
  const date = new Date(dayAt(days, 12));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const BASE: BriefSuggestion[] = [
  { kind: "open", title: "Finish the conclusion of your lab report", why: `Your results are written. It is due ${dayName(dayAt(LAB_DUE, 8))}.`, targetId: LAB_REPORT._id },
  { kind: "open", title: "Go over the three cards you missed", why: "They are all on the electron transport chain.", targetId: WORKS.cards._id, workType: "flashcard_deck" },
];
const QUIZ: BriefSuggestion = { kind: "make", title: "Make a quiz for the biology test", why: `It is ${dayName(dayAt(DAYS.biologyTest, 9))} and covers your respiration notes.`, prompt: "Make a quiz from my respiration notes", workType: "quiz" };
const FORM: BriefSuggestion = { kind: "add", title: "Hand in the museum trip form", why: "The email asks for it before the first lesson.", task: { title: "Museum trip form", dueDay: dayKey(1), dueTime: "08:30" } };
const ADDED = `how-added-${FORM.task!.title}`;

type Arrival = { id: string; into: BriefSuggestion; side: "left" | "right"; top: number; hue: number; card: ReactNode };
const ARRIVALS: Arrival[] = [
  {
    id: "test",
    into: QUIZ,
    side: "left",
    top: 70,
    hue: 5.6,
    card: (
      <div className="sp-drift-card hw-managebac">
        <span className="sp-drift-app"><ManageBacMark size={16} />ManageBac<time>16:10</time></span>
        <strong>Unit test: cell respiration</strong>
        <p>Biology SL. {dayName(dayAt(DAYS.biologyTest, 9)).replace(/^./, (letter) => letter.toUpperCase())}, first lesson.</p>
      </div>
    ),
  },
  {
    id: "form",
    into: FORM,
    side: "right",
    top: 76,
    hue: 1,
    card: (
      <div className="sp-drift-card sp-drift-mail">
        <span className="sp-drift-app"><Icon name="mail" size={13} />Email<time>20:05</time></span>
        <strong>Museum trip</strong>
        <p>Please hand in the signed form tomorrow before the first lesson.</p>
      </div>
    ),
  },
];

/** A page in the window is there to look at: its links stay on this page. */
const stay = (event: MouseEvent) => {
  if ((event.target as HTMLElement).closest("a[href]")) event.preventDefault();
};
type State = "away" | "here" | "taken";

export function Due() {
  const world = useWorld() as HowWorld;
  const sceneRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const homeRef = useRef<HTMLDivElement>(null);
  const { layer, hand } = useHands();
  const theirs = useTheirs();
  const [time, setTime] = useState(STORY.evening);
  const [states, setStates] = useState<Record<string, State>>({});
  const [beside, setBeside] = useState<SpectraArtifact | null>(null);
  const hurry = useRef<Record<string, () => void>>({});
  const refresh = () => setTime((at) => at + 1);
  const put = (id: string, state: State) => setStates((was) => ({ ...was, [id]: state }));
  const rowOf = (title: string) => [...(homeRef.current?.querySelectorAll<HTMLElement>(".suggestion-row") ?? [])].find((row) => row.textContent?.includes(title));
  const lightTask = async () => {
    refresh();
    const item = await arrival(homeRef.current!, ".today-day-item", FORM.task!.title);
    if (item) flash({ el: item, rx: 150, ry: 100, strength: 0.65, hues: [0.6, 1.4], hold: 700 });
  };

  usePresses(homeRef, {
    onOpen: (id) => {
      const work = world.works.get(id);
      if (work) setBeside(work);
      else void lightTask();
    },
    // It is made while you go on, and then it is there to open.
    onAsk: () =>
      void window.setTimeout(() => {
        world.suggest((was) => was.map((each) => (each.title === QUIZ.title ? { ...each, done: true, doneId: WORKS.quiz._id } : each)));
        const row = rowOf(QUIZ.title);
        if (row) flash({ el: row, rx: 260, ry: 90, strength: 0.6, hues: [5.2, 6.2], hold: 600 });
      }, 1900),
  });

  const file = async ({ id, into, hue }: Arrival, { wait, signal }: Beat) => {
    const home = homeRef.current;
    const stage = stageRef.current;
    const drift = stage?.querySelector<HTMLElement>(`[data-drift="${id}"] .sp-drift-card`);
    if (!home || !stage || !drift) return;
    put(id, "here");
    await Promise.race([wait(1500), new Promise<void>((resolve) => (hurry.current[id] = resolve))]);
    delete hurry.current[id];
    if (signal.aborted) return;
    const spectra = hand(PEOPLE.spectra, signal);
    const card = drift.getBoundingClientRect();
    await spectra.show(drift, [24 / card.width, 18 / card.height]);
    await spectra.press({ light: false });
    const copy = spectra.grab(drift);
    put(id, "taken");
    // Home is told, and what is new on it waits to be set down.
    home.dataset.filing = "";
    const before = snapshot(home, ".suggestion-row, .today-day-item");
    world.suggest((was) => [...was, into]);
    const target = await arrival(home, ".suggestion-row", into.title, signal);
    glide(before);
    if (target) {
      const box = target.getBoundingClientRect();
      const room = stage.getBoundingClientRect();
      await spectra.move([box.left - room.left + 24, box.top - room.top + 18], { ms: 760, overshoot: false });
      flash({ el: target, rx: 260, ry: 90, strength: 0.5, hues: [hue - 0.4, hue + 0.4], hold: 420 });
      await morph(copy, target, stage.querySelector(".sp-hands") as HTMLElement);
      target.dataset.filed = "";
    } else copy.remove();
    await spectra.drop();
    delete home.dataset.filing;
    settle(home);
    await spectra.hide();
    spectra.remove();
  };

  useLoop(sceneRef, {
    threshold: 0.3,
    open: async ({ wait, still }) => {
      world.suggest(() => (still ? [...BASE, QUIZ, FORM] : BASE));
      await wait(1300);
    },
    round: async (beat) => {
      const { wait, signal } = beat;
      const over = () => signal.aborted || theirs.now();
      for (const each of ARRIVALS) {
        if (over()) break;
        await file(each, beat);
        await wait(700);
      }
      const you = hand(YOU, signal);
      const press = async (title: string) => {
        const button = rowOf(title)?.querySelector<HTMLElement>(".suggestion-row-action");
        if (!button || over()) return;
        await you.move(button, { aim: [0.5, 0.6] });
        if (over()) return;
        await you.press();
        button.click();
      };
      await press(QUIZ.title);
      await wait(1100);
      await press(FORM.title);
      await wait(2600);
      await press(QUIZ.title);
      await you.hide();
      you.remove();
      await wait(4600);
      await theirs.done(beat);
      const home = homeRef.current;
      if (!home || signal.aborted) return;
      setBeside(null);
      home.dataset.tidying = "";
      await wait(500);
      world.suggest(() => BASE);
      world.unplace(ADDED);
      setStates({});
      refresh();
      await wait(500);
      delete home.dataset.tidying;
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="middle" {...tone("#9176e8", "#ffab4a")} aria-labelledby="hw-due">
      <Thought id="hw-due" text="Home tells you what to do next.">
        Spectra looks at ManageBac, your email and your own work, and suggests what is worth doing now. One press starts it.
      </Thought>
      <div ref={stageRef} className="hw-stage hw-due">
        <div className="hw-window" onClickCapture={stay} {...theirs.on}>
          <Window at="home" width={1120} height={560} shortest={620} label="Home in Spectra">
            <ShowcaseTime.Provider value={time}>
              <div ref={homeRef} className="sp-home"><HomeDay mockup /></div>
            </ShowcaseTime.Provider>
            <div className="hw-beside" data-open={beside ? "" : undefined} inert={!beside}>
              {beside ? <InlineStudio key={beside._id} work={beside} instanceKey={`how-home-${beside._id}`} label="Home" className="sp-studio" onClose={shut(setBeside)} /> : null}
            </div>
          </Window>
        </div>
        {ARRIVALS.map(({ id, into, side, top, card }) => (
          <button
            key={id}
            type="button"
            className="sp-drift"
            data-drift={id}
            data-side={side}
            data-state={states[id] ?? "away"}
            style={{ top: `${top}%` }}
            tabIndex={states[id] === "here" ? 0 : -1}
            aria-label={`Put it at Home: ${into.title}`}
            onClick={() => hurry.current[id]?.()}
          >
            <span className="sp-drift-bob">{card}</span>
          </button>
        ))}
        {layer}
      </div>
    </section>
  );
}

const shut = (set: (work: null) => void) => () => set(null);
