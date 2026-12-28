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
import { pause, useLoop, type Beat } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import { showOverview } from "@/features/spectra/work-units/open-work";
import { DAYS } from "../../world/school";
import { STORY, dayAt, dayName } from "../../world/story";
import { WORKS } from "../../world/works";
import { ManageBacMark } from "../outside/chrome";
import { LAB_CRITERIA, LAB_DUE, LAB_REPORT } from "./how-works";
import { YOU, type HowWorld } from "./how-world";
import { useTheirs, usePresses } from "./theirs";
import { Thought, tone } from "./thought";
import { WorkRoom } from "./work-room";

/*
 * Home: what to do next on the left, the days on the right. What ManageBac or
 * an email says turns into something to do, and one press on a suggestion
 * opens the work it belongs to, where the draft is checked against what it is
 * judged by.
 */

const UNIT = "unit-lab";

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

/** The line in an open editor that says this, once it is drawn. */
async function lineWith(room: HTMLElement, words: string, signal?: AbortSignal) {
  for (let tries = 0; tries < 80 && !signal?.aborted; tries += 1) {
    const line = [...room.querySelectorAll<HTMLElement>(".hw-work-file[data-open] .ProseMirror :is(p, li)")].filter((each) => each.textContent?.includes(words)).pop();
    if (line) return line;
    await pause(70);
  }
  return null;
}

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
  /** The work a suggestion opened: once it has been, it stays ready behind Home. */
  const [unit, setUnit] = useState<"never" | "open" | "behind">("never");
  const unitRef = useRef<HTMLDivElement>(null);
  const hurry = useRef<Record<string, () => void>>({});
  const refresh = () => setTime((at) => at + 1);
  const put = (id: string, state: State) => setStates((was) => ({ ...was, [id]: state }));
  const rowOf = (title: string) => [...(homeRef.current?.querySelectorAll<HTMLElement>(".suggestion-row") ?? [])].find((row) => row.textContent?.includes(title));
  const lightTask = async () => {
    refresh();
    const item = await arrival(homeRef.current!, ".today-day-item", FORM.task!.title);
    if (item) flash({ el: item, rx: 150, ry: 100, strength: 0.65, hues: [0.6, 1.4], hold: 700 });
  };

  const openUnit = () => {
    const row = rowOf(BASE[0]!.title)?.getBoundingClientRect();
    const room = homeRef.current?.getBoundingClientRect();
    // It opens out of the suggestion that was pressed.
    if (row && room && unitRef.current) {
      const across = (value: number) => `${Math.max(0, (value / room.width) * 100).toFixed(1)}%`;
      const down = (value: number) => `${Math.max(0, (value / room.height) * 100).toFixed(1)}%`;
      unitRef.current.style.setProperty("--from", `${down(row.top - room.top)} ${across(room.right - row.right)} ${down(room.bottom - row.bottom)} ${across(row.left - room.left)}`);
    }
    showOverview(UNIT, true);
    setUnit("open");
  };

  /** Asked to check the draft: it stands beside what it is judged by, and Spectra points at what is missing. */
  const check = async (lay: (left: string, right: string) => void) => {
    lay(LAB_REPORT._id, LAB_CRITERIA._id);
    const says = await lineWith(unitRef.current!, "uses your numbers");
    const lacks = await lineWith(unitRef.current!, "Yeast respires faster");
    if (!says || !lacks) return;
    const spectra = hand(PEOPLE.spectra);
    for (const [line, note] of [[says, "asks for your numbers"], [lacks, "they are not in it yet"]] as const) {
      await spectra.move(line, { aim: [0.3, 0.6], ms: 460 });
      spectra.say(note);
      flash({ el: line, rx: 240, ry: 70, strength: 0.5, hues: [4.6, 5.6], hold: 900 });
      await pause(1250);
    }
    await pause(700);
    await spectra.hide();
    spectra.remove();
  };

  usePresses(homeRef, {
    onOpen: (id) => {
      if (id === LAB_REPORT._id) return openUnit();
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
    await Promise.race([wait(650), new Promise<void>((resolve) => (hurry.current[id] = resolve))]);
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
      await spectra.move([box.left - room.left + 24, box.top - room.top + 18], { ms: 480, overshoot: false });
      flash({ el: target, rx: 260, ry: 90, strength: 0.5, hues: [hue - 0.4, hue + 0.4], hold: 420 });
      await morph(copy, target, stage.querySelector(".sp-hands") as HTMLElement, 280);
      target.dataset.filed = "";
    } else copy.remove();
    await spectra.drop();
    delete home.dataset.filing;
    settle(home);
    await spectra.hide();
    spectra.remove();
  };

  useLoop(sceneRef, {
    threshold: 0.2,
    open: ({ still }) => world.suggest(() => (still ? [...BASE, QUIZ, FORM] : BASE)),
    round: async (beat) => {
      const { wait, signal, round } = beat;
      const over = () => signal.aborted || theirs.now();
      // Something new to do arrives, from ManageBac one time and an email the next.
      await file(ARRIVALS[round % ARRIVALS.length]!, beat);
      const you = hand(YOU, signal);
      const press = async (target: HTMLElement | null | undefined) => {
        if (!target || over()) return false;
        await you.move(target, { aim: [0.5, 0.6], ms: 480 });
        if (over()) return false;
        await you.press();
        target.click();
        return true;
      };
      if (await press(rowOf(BASE[0]!.title)?.querySelector<HTMLElement>(".suggestion-row-action"))) {
        await wait(1100);
        await press([...(unitRef.current?.querySelectorAll<HTMLElement>(".suggestion-row") ?? [])].find((row) => row.textContent?.includes("Check the draft"))?.querySelector<HTMLElement>(".suggestion-row-action"));
      }
      await you.hide();
      you.remove();
      await wait(6200);
      await theirs.done(beat);
      const home = homeRef.current;
      if (!home || signal.aborted) return;
      setBeside(null);
      setUnit((was) => (was === "open" ? "behind" : was));
      home.dataset.tidying = "";
      await wait(450);
      world.suggest(() => BASE);
      world.unplace(ADDED);
      setStates({});
      refresh();
      await wait(350);
      delete home.dataset.tidying;
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="middle" {...tone("#9176e8", "#ffab4a")} aria-labelledby="hw-due">
      <Thought id="hw-due" text="Home tells you what to do next.">
        Spectra looks at ManageBac, your email and your own work, and suggests what is worth doing now. One press opens the work, with everything it needs next to each other.
      </Thought>
      <div ref={stageRef} className="hw-stage hw-due">
        <div className="hw-window" onClickCapture={stay} {...theirs.on}>
          <Window at="home" width={1180} height={670} shortest={620} label="Home in Spectra">
            <ShowcaseTime.Provider value={time}>
              <div ref={homeRef} className="sp-home"><HomeDay mockup /></div>
            </ShowcaseTime.Provider>
            <div className="hw-beside" data-open={beside ? "" : undefined} inert={!beside}>
              {beside ? <InlineStudio key={beside._id} work={beside} instanceKey={`how-home-${beside._id}`} label="Home" className="sp-studio" onClose={shut(setBeside)} /> : null}
            </div>
            <div ref={unitRef} className="hw-due-unit" data-open={unit === "open" || undefined} inert={unit !== "open"}>
              <button type="button" className="hw-back" onClick={() => setUnit("behind")}>
                <Icon name="chevronLeft" size={15} />
                Home
              </button>
              {unit === "never" ? null : <WorkRoom unitId={UNIT} at="home" onAsk={(_, lay) => void check(lay)} />}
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
