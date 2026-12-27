"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { useHands } from "../../spectra/hands";
import { flash, shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled, Window } from "../../spectra/window";
import { dayAt } from "../../world/story";
import { YOU } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { Connected } from "./beside-world";
import { Outside, TASKS } from "./outside";
import { GoogleTasks, ToDo } from "./task-apps";
import { useWhich } from "./which";

const TasksApplication = dynamic(() => import("@/features/spectra/calendar/ui/tasks-application").then((module) => module.TasksApplication), { ssr: false, loading: () => <div className="sp-calendar-ghost" /> });

/* One list of things to do, in their app and in Spectra under what the school has set. Ticked or written in one, it is in both. */
export function Tasks() {
  const { of } = useWhich();
  return (
    <section className="hw-scene" data-lay="left" {...tone("#4f9fe6", "#48c997")} aria-labelledby="cn-tasks">
      <div className="hw-copy">
        <Thought id="cn-tasks" text="Tick it once.">
          {of === "google" ? "Google Tasks and what your school sets, in one list. A tick counts in both." : "Microsoft To Do and what your school sets, in one list. A tick counts in both."}
        </Thought>
      </div>
      <Both key={of} google={of === "google"} />
    </section>
  );
}

const NEW = "Pack the lab coat";

function Both({ google }: { google: boolean }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [outside] = useState(() => new Outside(google ? "google" : "microsoft"));
  const tasks = useSyncExternalStore((told) => outside.on(told), () => outside.tasks, () => outside.tasks);
  const theirs = useTheirs();
  const { layer, hand } = useHands();
  const App = google ? GoogleTasks : ToDo;
  const draft = tasks.find(({ id }) => id === "draft")?.title ?? "";

  useEffect(() => {
    if (stageRef.current) shine("cn-tasks", { el: stageRef.current, at: [0.5, 0.5], rx: 620, ry: 380, strength: 0.4, hues: [3.2, 4.4], flow: 0.4, ease: 1200 });
  }, []);

  /** Spectra has it from the first letter. */
  const write = (title: string) => {
    const others = outside.tasks.filter(({ id }) => id !== "draft");
    outside.setTasks(title ? [{ id: "draft", title, dueAt: dayAt(1, 0), done: false }, ...others] : others);
  };
  const add = () => outside.setTasks(outside.tasks.map((task) => (task.id === "draft" ? { ...task, id: `new-${Date.now()}` } : task)));
  const inApp = (id: string) => stageRef.current?.querySelector<HTMLElement>(`[data-task="${id}"] button`);
  const inSpectra = (title: string) => [...(stageRef.current?.querySelectorAll<HTMLElement>(".cn-tasks-spectra [data-task-row]") ?? [])].find((row) => row.textContent?.includes(title));
  const light = (el?: Element | null) => el && flash({ el, rx: 230, ry: 70, strength: 0.7, hues: [2.8, 3.8], hold: 600 });

  const tick = async (from: Element | null | undefined, id: string, other: () => Element | null | undefined, beat: Beat) => {
    if (!from || theirs.now() || beat.signal.aborted) return;
    const you = hand(YOU, beat.signal);
    await you.show(from, [0.6, 0.6]);
    await you.press();
    light(other());
    outside.tick(id, true);
    void you.hide().then(() => you.remove());
  };

  useLoop(stageRef, {
    threshold: 0.4,
    open: async ({ still, wait }) => {
      for (let tries = 0; tries < 60 && !inSpectra(TASKS[0]!.title); tries += 1) await wait(60);
      if (still) outside.tick("yeast", true);
    },
    round: async (beat) => {
      await theirs.done(beat);
      outside.setTasks(TASKS);
      await beat.wait(800);
      const { title } = TASKS[1]!;
      await tick(inApp("book"), "book", () => inSpectra(title), beat);
      await beat.wait(1300);
      await tick(inSpectra("Buy yeast")?.querySelector("button"), "yeast", () => inApp("yeast")?.parentElement, beat);
      await beat.wait(1300);
      const field = stageRef.current?.querySelector("[data-task-new]");
      if (field && !theirs.now()) {
        const you = hand(YOU, beat.signal);
        await you.show(field, [0.4, 0.6]);
        await you.press();
        for (let to = 1; to <= NEW.length && !beat.signal.aborted && !theirs.now(); to += 1) {
          write(NEW.slice(0, to));
          await beat.wait(60);
        }
        if (!theirs.now()) add();
        void you.hide().then(() => you.remove());
      }
      await beat.wait(3000);
    },
  });

  return (
    <div ref={stageRef} className="hw-stage cn-tasks" {...theirs.on} onClickCapture={(event) => (event.target as HTMLElement).closest("a[href]") && event.preventDefault()}>
      <div className="cn-tasks-spectra">
        <Connected outside={outside}><Window at="calendar" width={820} height={620} shortest={500} label="Spectra"><TasksApplication /></Window></Connected>
      </div>
      <div className="cn-pair-app cn-tasks-app">
        <Scaled width={410} height={430} shortest={400} least={0.8}><App tasks={tasks.filter(({ id }) => id !== "draft")} draft={draft} onDraft={write} onAdd={add} onTick={(id, done) => outside.tick(id, done)} /></Scaled>
      </div>
      {layer}
    </div>
  );
}
