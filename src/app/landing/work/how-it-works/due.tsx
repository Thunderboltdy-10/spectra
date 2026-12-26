"use client";

import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { ShowcaseTime } from "@/features/spectra/showcase/showcase-time";
import { HomeDay } from "@/features/spectra/today/home-day";
import { arrival, glide, morph, settle, snapshot } from "../../kit/filing";
import { useWorld } from "../../kit/world-context";
import { PEOPLE, useHands } from "../../spectra/hands";
import { flash } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import { DEADLINES, ZONE, schoolDay, type WireItem } from "../../world/school";
import { STORY, dayAt, dayName } from "../../world/story";
import { ManageBacMark } from "../outside/chrome";
import { Thought, tone } from "./thought";

/*
 * What is due, from the three places a student hears it: ManageBac, a message
 * and an email. Spectra takes each one and sets it on its day at Home.
 */

const reminder = (id: string, title: string, day: number, hour: number, minute = 0): WireItem => ({
  id,
  kind: "reminder",
  title,
  startAt: dayAt(day, hour, minute),
  endAt: dayAt(day, hour, minute),
  timezone: ZONE,
  status: "active",
  sourceLocked: false,
  linkedWorkIds: [],
  revision: 1,
});
const ESSAY: WireItem = { ...DEADLINES.labReport, id: "how-lab", startAt: dayAt(schoolDay(4), 8), endAt: dayAt(schoolDay(4), 8) };
const FORM = reminder("how-form", "Museum trip form", 1, 8, 30);
const KIT = reminder("how-kit", "Bring football boots", 2, 7, 45);

type Arrival = { item: WireItem; side: "left" | "right"; top: number; hue: number; card: ReactNode };
const ARRIVALS: Arrival[] = [
  {
    item: ESSAY,
    side: "left",
    top: 66,
    hue: 5.6,
    card: (
      <div className="sp-drift-card hw-managebac">
        <span className="sp-drift-app"><ManageBacMark size={16} />ManageBac<time>16:10</time></span>
        <strong>{ESSAY.title}</strong>
        <p>Biology SL. Due {dayName(ESSAY.startAt!)} at 08:00.</p>
      </div>
    ),
  },
  {
    item: FORM,
    side: "right",
    top: 80,
    hue: 3,
    card: (
      <div className="sp-drift-card sp-drift-message">
        <span className="sp-drift-app"><Icon name="conversations" size={13} />Class group<time>21:32</time></span>
        <strong>Leo</strong>
        <p>the museum trip form is due tomorrow morning btw</p>
      </div>
    ),
  },
  {
    item: KIT,
    side: "left",
    top: 74,
    hue: 1,
    card: (
      <div className="sp-drift-card sp-drift-mail">
        <span className="sp-drift-app"><Icon name="mail" size={13} />Email<time>20:05</time></span>
        <strong>Football on {dayName(KIT.startAt!)}</strong>
        <p>We are on the grass pitch, so please bring boots.</p>
      </div>
    ),
  },
];

/** A page in the window is there to look at: its links stay on this page. */
const stay = (event: MouseEvent) => {
  if ((event.target as HTMLElement).closest("a[href]")) event.preventDefault();
};

export function Due() {
  const world = useWorld();
  const sceneRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const homeRef = useRef<HTMLDivElement>(null);
  const { layer, hand } = useHands();
  const [time, setTime] = useState(STORY.evening);
  const [states, setStates] = useState<Record<string, "away" | "here" | "taken">>({});
  const hurry = useRef<Record<string, () => void>>({});
  const refresh = () => setTime((at) => at + 1);
  const put = (id: string, state: "away" | "here" | "taken") => setStates((was) => ({ ...was, [id]: state }));

  const file = async ({ item, hue }: Arrival, { wait, signal }: Beat) => {
    const home = homeRef.current;
    const stage = stageRef.current;
    const drift = stage?.querySelector<HTMLElement>(`[data-drift="${item.id}"] .sp-drift-card`);
    if (!home || !stage || !drift) return;
    put(item.id, "here");
    await Promise.race([wait(1100), new Promise<void>((resolve) => (hurry.current[item.id] = resolve))]);
    delete hurry.current[item.id];
    if (signal.aborted) return;
    const spectra = hand(PEOPLE.spectra, signal);
    const card = drift.getBoundingClientRect();
    await spectra.show(drift, [24 / card.width, 18 / card.height]);
    await spectra.press({ light: false });
    const copy = spectra.grab(drift);
    put(item.id, "taken");
    // Home is told, and what is new on it waits to be set down.
    home.dataset.filing = "";
    const before = snapshot(home, ".today-day-item");
    world.place(item);
    refresh();
    const target = await arrival(home, ".today-day-item", item.title, signal);
    glide(before);
    if (target) {
      const box = target.getBoundingClientRect();
      const room = stage.getBoundingClientRect();
      await spectra.move([box.left - room.left + 24, box.top - room.top + 18], { ms: 720, overshoot: false });
      flash({ el: target, rx: 120, ry: 80, strength: 0.5, hues: [hue - 0.4, hue + 0.4], hold: 360 });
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
      if (still) {
        for (const { item } of ARRIVALS) world.place(item);
        refresh();
      }
      await wait(900);
    },
    round: async (beat) => {
      for (const each of ARRIVALS) {
        if (beat.signal.aborted) return;
        await file(each, beat);
        await beat.wait(500);
      }
      await beat.wait(5200);
      const home = homeRef.current;
      if (!home) return;
      home.dataset.tidying = "";
      await beat.wait(500);
      world.unplace(...ARRIVALS.map(({ item }) => item.id));
      setStates({});
      refresh();
      await beat.wait(500);
      delete home.dataset.tidying;
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="middle" {...tone("#9176e8", "#ffab4a")} aria-labelledby="hw-due">
      <Thought id="hw-due" text="What do I have to do?">
        Your tasks come in from ManageBac by themselves. Messages and emails can go in too, and everything lands on its day.
      </Thought>
      <div ref={stageRef} className="hw-stage hw-due">
        <div className="hw-window" onClickCapture={stay}>
          <Window at="home" width={1240} height={590} shortest={560} label="Home in Spectra">
            <ShowcaseTime.Provider value={time}>
              <div ref={homeRef} className="sp-home"><HomeDay mockup /></div>
            </ShowcaseTime.Provider>
          </Window>
        </div>
        {ARRIVALS.map(({ item, side, top, card }) => (
          <button
            key={item.id}
            type="button"
            className="sp-drift"
            data-drift={item.id}
            data-side={side}
            data-state={states[item.id] ?? "away"}
            style={{ top: `${top}%` }}
            tabIndex={states[item.id] === "here" ? 0 : -1}
            aria-label={`Put ${item.title} on its day`}
            onClick={() => hurry.current[item.id]?.()}
          >
            <span className="sp-drift-bob">{card}</span>
          </button>
        ))}
        {layer}
      </div>
    </section>
  );
}
