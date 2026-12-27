"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useHands } from "../../spectra/hands";
import { flash, shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled, Window } from "../../spectra/window";
import { TODAY, dayAt } from "../../world/story";
import { schoolDay } from "../../world/school";
import { CalendarApplication, blocksIn } from "../how-it-works/calendar";
import { YOU } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { Connected } from "./beside-world";
import { GoogleCalendar, OutlookCalendar, type Draft } from "./calendar-apps";
import { EVENTS, Outside, type Event } from "./outside";
import { useWhich } from "./which";

/*
 * Their own calendar in front of Spectra's week. Dragged to another day in
 * theirs, it moves among the lessons in the same moment; something new is
 * there as it is written.
 */
export function Calendars() {
  const { of } = useWhich();
  return (
    <section className="hw-scene cn-calendars" data-lay="top" {...tone("#4f86e6", "#8f7be8")} aria-labelledby="cn-calendars">
      <div className="hw-copy">
        <Thought id="cn-calendars" text="Your plans beside your lessons.">
          {of === "google" ? "Your Google Calendar is in your Spectra week. Move something there and it moves here." : "Your Outlook calendar is in your Spectra week. Move something there and it moves here."}
        </Thought>
      </div>
      <Both key={of} google={of === "google"} />
    </section>
  );
}

const NEW = "Film club";
const FREE = [1, 2, 3, 4, 5].reduce<number[]>((days) => [...days, schoolDay((days.at(-1) ?? 0) + 1)], [])[4]!;

function Both({ google }: { google: boolean }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [outside] = useState(() => new Outside(google ? "google" : "microsoft"));
  const events = useSyncExternalStore((told) => outside.on(told), () => outside.events, () => outside.events);
  const [draft, setDraftState] = useState<Draft>(null);
  const theirs = useTheirs();
  const { layer, hand } = useHands();
  const App = google ? GoogleCalendar : OutlookCalendar;

  useEffect(() => {
    if (stageRef.current) shine("cn-calendars", { el: stageRef.current, at: [0.6, 0.5], rx: 760, ry: 400, strength: 0.42, hues: [3.8, 5.2], flow: 0.4, ease: 1200 });
  }, []);

  /** What is being written is already in the calendar, so Spectra has it letter by letter. */
  const setDraft = (next: Draft) => {
    setDraftState(next);
    const others = outside.events.filter(({ id }) => id !== "draft");
    outside.setEvents(next?.title ? [...others, { id: "draft", title: next.title, startAt: next.startAt, endAt: next.startAt + 3_600_000 }] : others);
  };
  const save = () => {
    const id = `new-${Date.now()}`;
    setDraftState(null);
    outside.setEvents(outside.events.flatMap((each) => (each.id !== "draft" ? [each] : each.title.trim() ? [{ ...each, id }] : [])));
  };
  const part = (selector: string) => stageRef.current?.querySelector<HTMLElement>(selector) ?? null;
  const inSpectra = (title: string) => blocksIn(part(".cn-cal-spectra"), title)[0];

  const drag = async (event: Event, to: number, beat: Beat) => {
    const block = part(`[data-event="${event.id}"]`);
    const room = part(".cn-hours-room");
    if (!block || !room || theirs.now()) return;
    const you = hand(YOU, beat.signal);
    await you.show(block, [0.6, 0.45]);
    await you.press();
    block.dataset.held = "";
    const from = block.getBoundingClientRect();
    const box = room.getBoundingClientRect();
    const tall = (box.width / room.offsetWidth) * 48;
    const days = (dayAt(FREE, 0) - dayAt(0, 0)) / 86_400_000;
    const day = Math.round((from.left - box.left) / (box.width / 7));
    const stage = layerBox();
    const start: [number, number] = [from.left + from.width * 0.6 - stage.left, from.top + from.height * 0.45 - stage.top];
    const across = (days - day) * (box.width / 7);
    const down = ((to - dayAt(FREE, 0) - (event.startAt - dayAt(day, 0))) / 3_600_000) * tall;
    const [begun, lasts] = [performance.now(), 1100];
    // The hand and the event go together, and the event is told of every quarter of an hour it passes.
    await new Promise<void>((resolve) => {
      const step = (now: number) => {
        if (beat.signal.aborted || theirs.now()) return resolve();
        const part = Math.min(1, (now - begun) / lasts);
        const eased = part < 0.5 ? 2 * part * part : 1 - (-2 * part + 2) ** 2 / 2;
        you.node.style.transform = `translate3d(${start[0] + across * eased}px, ${start[1] + down * eased}px, 0)`;
        const passing = Math.round(day + (days - day) * eased);
        const hours = (event.startAt - dayAt(day, 0)) / 3_600_000 + (down / tall) * eased;
        const next = dayAt(passing, 0) + Math.round(hours * 4) * 900_000;
        if (outside.events.find(({ id }) => id === event.id)?.startAt !== next) outside.move(event.id, next);
        if (part < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    delete block.dataset.held;
    const landed = inSpectra(event.title);
    if (landed) flash({ el: landed, rx: 170, ry: 110, strength: 0.7, hues: [3.6, 4.6], hold: 700 });
    void you.hide().then(() => you.remove());
  };
  const layerBox = () => stageRef.current!.getBoundingClientRect();

  const add = async (beat: Beat) => {
    if (theirs.now()) return;
    const room = part(".cn-hours-room");
    if (!room) return;
    const box = room.getBoundingClientRect();
    const day = dayOf(2);
    const you = hand(YOU, beat.signal);
    const startAt = dayAt(day, 17, 30);
    await you.show([box.left - layerBox().left + (box.width * (day + 0.5)) / 7, box.top - layerBox().top + (box.width / room.offsetWidth) * 48 * 5] as [number, number]);
    await you.press();
    setDraft({ startAt, title: "" });
    await beat.wait(420);
    for (let to = 1; to <= NEW.length && !beat.signal.aborted && !theirs.now(); to += 1) {
      setDraft({ startAt, title: NEW.slice(0, to) });
      await beat.wait(75);
    }
    await beat.wait(260);
    const button = part(".cn-quick button");
    if (button && !theirs.now()) await you.click(button);
    if (!theirs.now()) save();
    void you.hide().then(() => you.remove());
    const landed = inSpectra(NEW);
    if (landed) flash({ el: landed, rx: 170, ry: 110, strength: 0.7, hues: [3.6, 4.6], hold: 700 });
  };

  useLoop(stageRef, {
    threshold: 0.35,
    open: async ({ still, wait }) => {
      for (let tries = 0; tries < 60 && !part(".spectra-calendar-block"); tries += 1) await wait(60);
      part(".cn-cal-spectra .spectra-calendar-scroll")?.scrollTo({ top: 60 * 11.9 });
      if (still) outside.move("study", dayAt(FREE, 16, 30));
    },
    round: async (beat) => {
      await theirs.done(beat);
      setDraftState(null);
      outside.setEvents(EVENTS);
      await beat.wait(700);
      await drag(EVENTS.find(({ id }) => id === "study")!, dayAt(FREE, 16, 30), beat);
      await beat.wait(1200);
      await add(beat);
      await beat.wait(3000);
    },
  });

  return (
    <div ref={stageRef} className="hw-stage cn-cal" {...theirs.on}>
      <div className="cn-cal-spectra">
        <Connected outside={outside}>
          <Window at="calendar" width={1040} height={700} shortest={520} label="Spectra"><div className="sp-calendar"><CalendarApplication startAt={TODAY} still /></div></Window>
        </Connected>
      </div>
      <div className="cn-pair-app cn-cal-app" data-of={google ? "google" : "microsoft"}>
        <Scaled width={760} height={560} shortest={420} least={0.6}><App events={events.filter(({ id }) => id !== "draft")} draft={draft} onMove={(id, startAt) => outside.move(id, startAt)} onDraft={setDraft} onSave={save} /></Scaled>
      </div>
      {layer}
    </div>
  );
}
const dayOf = (nth: number) => [1, 2, 3].reduce<number[]>((days) => [...days, schoolDay((days.at(-1) ?? 0) + 1)], [])[nth]!;
