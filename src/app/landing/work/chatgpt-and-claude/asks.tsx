"use client";

import { useRef, type ReactNode } from "react";
import { ShelfNotes } from "@/features/spectra/organization/shelf-notes";
import { useWorld } from "../../kit/world-context";
import { flash } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { STORY, dayAt } from "../../world/story";
import { WORKS } from "../../world/works";
import { LAB_DUE, LAB_REPORT } from "../how-it-works/how-works";
import type { HowWorld } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { ManageBacMark } from "../outside/chrome";
import { TaskLine } from "../outside/managebac";
import { ASKS } from "./answers";
import { lend } from "./carry";
import { APPS, type AppId } from "./chat";
import { useChosen } from "./chosen";
import { Room, useRoom } from "./room";

/*
 * What only the student's own things can answer. Those things lie round the
 * conversation, and the one that is needed goes into it. Pressing one asks
 * about it.
 */

type ThingId = "due" | "notes" | "cards" | "lab";
const THINGS: Record<ThingId, { ask: string; like: RegExp }> = {
  lab: { ask: ASKS.lab, like: /yeast|experiment|\blab\b/i },
  cards: { ask: ASKS.cards, like: /quiz|flash|test me|cards/i },
  due: { ask: ASKS.due, like: /due|hand in|deadline|homework|this week|next|managebac/i },
  notes: { ask: ASKS.oxygen, like: /oxygen|notes say|find/i },
};
const ROUNDS: Record<AppId, ThingId[]> = { chatgpt: ["due", "notes", "cards", "lab"], claude: ["notes", "lab", "due", "cards"] };
const noop = () => undefined;
const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

export function Asks() {
  const { app } = useChosen();
  return (
    <section className="hw-scene" data-lay="middle" {...tone("#ffab4a", "#4f9fe6")} aria-labelledby="ca-asks">
      <Thought id="ca-asks" text={`Now ${APPS[app].name} knows your classes.`}>
        What is due on ManageBac, what you wrote in your notes, the cards you keep getting wrong. Ask, and the answer comes from your own things.
      </Thought>
      <Round key={app} app={app} />
    </section>
  );
}

function Round({ app }: { app: AppId }) {
  const world = useWorld() as HowWorld;
  const ref = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const room = useRoom(`ca-asks-${app}`);
  const theirs = useTheirs();
  const rows = world.rows();

  /** Asks it, while the thing it is about goes in. */
  const ask = async (text: string, clock?: Parameters<typeof room.ask>[1]) => {
    const id = (Object.keys(THINGS) as ThingId[]).find((each) => THINGS[each].like.test(text));
    const thing = ref.current?.querySelector<HTMLElement>(`[data-thing="${id}"]`);
    const asked = room.ask(text, clock);
    if (thing && layerRef.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      await new Promise((done) => setTimeout(done, 120));
      const waiting = ref.current?.querySelector(".ca-wait");
      const card = thing.querySelector<HTMLElement>("[data-shelf-item], .ca-task");
      if (waiting && card) {
        const log = waiting.parentElement!.getBoundingClientRect();
        thing.dataset.lent = "";
        flash({ el: card, rx: 220, ry: 170, strength: 0.6, hues: app === "chatgpt" ? [2.8, 3.8] : [0.4, 1.4], hold: 500 });
        void lend(card, new DOMRect(log.left + 24, waiting.getBoundingClientRect().top, log.width - 48, 40), layerRef.current, 820).then(() => setTimeout(() => delete thing.dataset.lent, 500));
      }
    }
    return asked;
  };
  const press = (id: ThingId) => {
    room.reset();
    void ask(THINGS[id].ask);
  };

  useLoop(ref, {
    threshold: 0.2,
    open: async ({ wait, still, signal }) => {
      if (still) await room.ask(THINGS[ROUNDS[app][0]!].ask, { wait: () => Promise.resolve(), signal });
      else await wait(150);
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      await theirs.done(beat);
      if (signal.aborted) return;
      const id = ROUNDS[app][round % 4]!;
      room.reset();
      const whole = await room.play(async (clock) => {
        await clock.wait(round ? 350 : 80);
        await room.talk.type(THINGS[id].ask, clock.wait);
        await clock.wait(180);
      }, beat);
      if (!whole || !(await ask(THINGS[id].ask, beat))) return;
      if (id === "cards") {
        await wait(900);
        if (!theirs.now()) ref.current?.querySelector<HTMLElement>(".work-embed-flashcard")?.click();
      }
      await wait(3800);
    },
  });

  const work = (id: ThingId, artifactId: string) => (
    <Thing id={id}>
      <ShelfNotes nodes={rows.filter((row) => row.sourceId === artifactId)} now={STORY.evening} whereOf={(node) => node.parentPath?.[0]} onOpen={() => press(id)} onMenu={noop} onGather={noop} />
    </Thing>
  );
  return (
      <div ref={ref} className="hw-stage ca-round" {...theirs.on}>
        <Thing id="due">
          <button type="button" className="ca-task" onClick={() => press("due")}>
            <span><ManageBacMark size={18} />ManageBac</span>
            <span><TaskLine task={{ title: "Yeast lab report", when: `${when.format(dayAt(LAB_DUE, 8))}, 8:30 AM`, of: "IB DP Biology SL", tags: ["Summative"], hue: "red" }} /></span>
          </button>
        </Thing>
        {work("notes", WORKS.notes._id)}
        <div className="ca-sheet">
          <Scaled width={640} height={690} least={0.72} shortest={600}>
            <Room app={app} title="Biology" bare="sheet" room={room} onSend={(text) => void ask(text)} />
          </Scaled>
        </div>
        {work("cards", WORKS.cards._id)}
        {work("lab", LAB_REPORT._id)}
        <div ref={layerRef} className="ca-layer" aria-hidden />
      </div>
  );
}

const Thing = ({ id, children }: { id: ThingId; children: ReactNode }) => <div className="ca-thing" data-thing={id}>{children}</div>;
