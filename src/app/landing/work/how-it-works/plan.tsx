"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, type CSSProperties } from "react";
import { ArtifactEmbed } from "@/features/spectra/components/artifact-embed";
import type { SpectraArtifactEmbed } from "@/features/spectra/data/api";
import { morph } from "../../kit/filing";
import { useWorld } from "../../kit/world-context";
import { PEOPLE, useHands } from "../../spectra/hands";
import { flash } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import { REVISION_BLOCKS, type WireItem } from "../../world/school";
import { TODAY, dayAt } from "../../world/story";
import { Thought, tone } from "./thought";

/*
 * Three things to do and no time for them. Spectra carries each to a free
 * hour of the real calendar; from there the visitor can move them.
 */

const CalendarApplication = dynamic(() => import("@/features/spectra/calendar/ui/calendar-application").then((module) => module.CalendarApplication), {
  ssr: false,
  loading: () => <div className="sp-calendar-ghost" />,
});
const HOUR = 60;

const timed = (item: WireItem, id: string, title: string, day: number, hour: number, minutes: number, minute = 0): WireItem => {
  const startAt = dayAt(day, hour, minute);
  return { ...item, id, title, startAt, endAt: startAt + minutes * 60_000 };
};
const TASKS = [
  { item: timed(REVISION_BLOCKS[0]!, "how-plan-1", "Learn the flashcards", 1, 16, 45), hue: 5.2 },
  { item: timed(REVISION_BLOCKS[1]!, "how-plan-2", "Write up the yeast lab", 2, 16, 75, 30), hue: 3 },
  { item: timed(REVISION_BLOCKS[2]!, "how-plan-3", "Do a past paper", 3, 17, 60), hue: 1 },
];
const EMBEDS = TASKS.map(({ item }): SpectraArtifactEmbed => ({
  embedId: `how-${item.id}`,
  containerType: "thread",
  containerId: "how-plan",
  containerRegionId: "reply:how-plan",
  sourceArtifactId: `task-${item.id}`,
  mode: "expanded",
  interaction: "interact",
  versionPolicy: "live",
  contextPolicy: "none",
  state: "ready",
  source: {
    artifactId: `task-${item.id}`,
    title: item.title,
    blueprintKey: "planner_task",
    updatedAt: TODAY,
    snapshot: { title: item.title, content: { taskTitle: item.title, dueAt: dayAt(5, 9), status: "todo", priority: "high", estimateMinutes: Math.round((item.endAt! - item.startAt!) / 60_000) } },
  },
}));

const blockIn = (root: HTMLElement | null, title: string) => [...(root?.querySelectorAll<HTMLElement>("button[title]") ?? [])].find((button) => button.title.includes(title)) ?? null;

export function Plan() {
  const world = useWorld();
  const sceneRef = useRef<HTMLElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const comingRef = useRef<HTMLStyleElement>(null);
  const coming = useRef(new Set<string>());
  const { layer, hand } = useHands();
  /** The visitor is moving things in it: it stays as they leave it for a while. */
  const mine = useRef(false);

  /** Keeps what is on its way from showing before it is set down. */
  const hold = (title: string, hidden: boolean) => {
    if (hidden) coming.current.add(title);
    else coming.current.delete(title);
    if (comingRef.current) comingRef.current.textContent = [...coming.current].map((each) => `.hw-plan [title*=${JSON.stringify(each)}]{visibility:hidden}`).join("");
  };
  useEffect(() => () => world.unplace(...TASKS.map(({ item }) => item.id)), [world]);

  const find = async (title: string) => {
    for (let tries = 0; tries < 70; tries += 1) {
      const found = blockIn(calendarRef.current, title);
      if (found?.getBoundingClientRect().width) return found;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    return null;
  };

  const plan = async (signal?: AbortSignal) => {
    for (const { item } of TASKS) hold(item.title, true);
    for (const { item } of TASKS) world.place(item);
    const stage = sceneRef.current!;
    await Promise.all(
      TASKS.map(async ({ item, hue }, index) => {
        await new Promise((resolve) => setTimeout(resolve, index * 260));
        const card = cardRefs.current[index];
        const target = await find(item.title);
        if (!card || signal?.aborted) return hold(item.title, false);
        const spectra = hand(PEOPLE.spectra, signal);
        const box = card.getBoundingClientRect();
        await spectra.show(card, [30 / box.width, 22 / box.height]);
        await spectra.press({ light: false });
        const copy = spectra.grab(card);
        card.dataset.taken = "";
        if (target) {
          const to = target.getBoundingClientRect();
          const room = stage.getBoundingClientRect();
          await spectra.move([to.left - room.left + 24, to.top - room.top + 18], { ms: 900, overshoot: false });
          flash({ el: target, rx: 150, ry: 80, strength: 0.5, hues: [hue - 0.5, hue + 0.5], hold: 400 });
          await morph(copy, target, stage.querySelector(".sp-hands") as HTMLElement, 380);
        }
        hold(item.title, false);
        await spectra.drop();
        await spectra.hide();
        spectra.remove();
      }),
    );
  };
  /** The blocks fade out of the week, and the tasks are to do again. */
  const back = async (wait: (ms: number) => Promise<void>) => {
    const blocks = TASKS.map(({ item }) => blockIn(calendarRef.current, item.title));
    await Promise.all(blocks.map((block) => block?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, fill: "forwards" }).finished.catch(() => undefined)));
    for (const card of cardRefs.current) delete card?.dataset.taken;
    world.unplace(...TASKS.map(({ item }) => item.id));
    await wait(900);
  };

  useLoop(sceneRef, {
    open: async ({ wait, signal, still }) => {
      for (let tries = 0; !calendarRef.current?.querySelector(".spectra-calendar-block") && tries < 60 && !signal.aborted; tries += 1) await wait(80);
      calendarRef.current?.querySelector(".spectra-calendar-scroll")?.scrollTo({ top: 12.6 * HOUR });
      if (still) {
        for (const { item } of TASKS) world.place(item);
        for (const card of cardRefs.current) if (card) card.dataset.taken = "";
        return;
      }
      await wait(1000);
    },
    round: async ({ wait, signal }) => {
      await plan(signal);
      await wait(5200);
      while (mine.current && !signal.aborted) {
        mine.current = false;
        await wait(12_000);
      }
      if (!signal.aborted) await back(wait);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="right" {...tone("#4f9fe6", "#48c997")} aria-labelledby="hw-plan">
      <style ref={comingRef} />
      <div className="hw-copy">
        <Thought id="hw-plan" text="It finds the time for you.">
          Your lessons are already in the calendar. Spectra puts your work in the free time around them, and you can drag it anywhere else.
        </Thought>
        <div className="hw-tasks" aria-hidden>
          {TASKS.map(({ item }, index) => (
            <div key={item.id} ref={(node) => { cardRefs.current[index] = node; }} className="hw-task spectra-artifact-studio" style={{ "--i": index } as CSSProperties}>
              <ArtifactEmbed embed={EMBEDS[index]!} />
            </div>
          ))}
        </div>
      </div>
      <div className="hw-stage hw-plan" onPointerDownCapture={(event) => { if (event.isTrusted) mine.current = true; }}>
        <div ref={calendarRef} className="hw-window">
          <Window at="calendar" width={1160} height={680} shortest={500} label="The calendar in Spectra">
            <div className="sp-calendar"><CalendarApplication startAt={TODAY} still /></div>
          </Window>
        </div>
      </div>
      {layer}
    </section>
  );
}
