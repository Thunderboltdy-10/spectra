"use client";

import { useRef, useState } from "react";
import { SpectraMark } from "@/components/spectra-mark";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { ShelfNotes } from "@/features/spectra/organization/shelf-notes";
import { arrival, glide, settle, snapshot } from "../../kit/filing";
import { useWorld } from "../../kit/world-context";
import { flash } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { STORY } from "../../world/story";
import { WORKS } from "../../world/works";
import { told, type HowWorld } from "../how-it-works/how-world";
import type { Clock } from "../how-it-works/written";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { Opened, Part } from "./cards";
import { file, lend } from "./carry";
import { APPS, type AppId } from "./chat";
import { ORDER } from "./chosen";
import { Room, useRoom } from "./room";

/*
 * ChatGPT and Claude side by side, with the one Library between them. What is
 * made in either goes there, and the other one takes it up from there.
 */

type Step = { in: AppId; ask: string; say: string; work: SpectraArtifact } & ({ does: "make" } | { does: "use"; press?: string });
const CARDS = told(WORKS.cards);
const SHEET = told(WORKS.sheet);
const STEPS: Step[] = [
  { in: "chatgpt", does: "make", work: WORKS.cards, ask: "Turn my notes into flashcards", say: "Eight cards, in Biology SL." },
  { in: "claude", does: "use", work: CARDS, ask: "Quiz me on those flashcards", say: "You made these in ChatGPT a moment ago. Press the card to turn it over.", press: ".work-embed-flashcard" },
  { in: "claude", does: "make", work: WORKS.sheet, ask: "Put my yeast results in a table", say: "Here it is, with a chart of it too." },
  { in: "chatgpt", does: "use", work: SHEET, ask: "What does my results table say?", say: "This is the table from Claude. Your yeast worked best at 35 °C." },
];
const THERE = [WORKS.notes._id];
const noop = () => undefined;

export function Both() {
  const world = useWorld() as HowWorld;
  const sceneRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const rooms = { chatgpt: useRoom("ca-both-chatgpt"), claude: useRoom("ca-both-claude") };
  const theirs = useTheirs();
  const [kept, setKept] = useState<string[]>([]);
  const rows = world.rows();
  const nodes = [...kept].reverse().concat(THERE).flatMap((id) => rows.find((row) => row.sourceId === id) ?? []);
  const hues = (app: AppId): [number, number] => (app === "chatgpt" ? [2.8, 3.8] : [0.4, 1.4]);
  const chat = (app: AppId) => sceneRef.current?.querySelector<HTMLElement>(`[data-side="${app}"]`);

  const toShelf = async ({ in: app, work }: Step, signal: AbortSignal) => {
    const shelf = shelfRef.current;
    const layer = layerRef.current;
    const line = [...(chat(app)?.querySelectorAll<HTMLElement>(".ca-opened") ?? [])].at(-1);
    if (!shelf || !layer || !line) return;
    shelf.dataset.filing = "";
    const before = snapshot(shelf, "[data-shelf-item]");
    setKept((was) => [...was, work._id]);
    const card = await arrival(shelf, "[data-shelf-item]:not([data-known])", "", signal);
    glide(before, 520);
    if (card) {
      flash({ el: card, rx: 260, ry: 200, strength: 0.55, hues: hues(app), hold: 500 });
      await file(line, card, layer, 820);
    }
    delete shelf.dataset.filing;
    settle(shelf);
  };
  const fromShelf = async ({ in: app, work }: Step) => {
    const waiting = chat(app)?.querySelector(".ca-wait");
    const card = [...(shelfRef.current?.querySelectorAll<HTMLElement>("[data-shelf-item]") ?? [])].find((each) => each.textContent?.includes(work.title));
    if (!waiting || !card || !layerRef.current) return;
    const log = waiting.parentElement!.getBoundingClientRect();
    flash({ el: card, rx: 220, ry: 170, strength: 0.6, hues: hues(app), hold: 400 });
    await lend(card, new DOMRect(log.left + 24, waiting.getBoundingClientRect().top, log.width - 48, 40), layerRef.current, 820);
  };

  const step = (each: Step) => async (clock: Clock) => {
    const { talk } = rooms[each.in];
    await talk.type(each.ask, clock.wait);
    await clock.wait(160);
    talk.send(each.ask);
    await clock.wait(380);
    if (each.does === "make") {
      talk.put(<Opened work={each.work} />);
      await clock.wait(220);
      const saying = talk.say(each.say, clock.wait);
      await Promise.all([saying, toShelf(each, clock.signal)]);
      await clock.wait(450);
      return;
    }
    await fromShelf(each);
    await clock.wait(0);
    talk.put(<Part work={each.work} />);
    await clock.wait(260);
    await talk.say(each.say, clock.wait);
    if (each.press) {
      await clock.wait(500);
      chat(each.in)?.querySelector<HTMLElement>(each.press)?.click();
    }
    await clock.wait(1500);
  };

  useLoop(sceneRef, {
    threshold: 0.3,
    open: ({ still }) => {
      if (!still) return;
      setKept([WORKS.cards._id, WORKS.sheet._id]);
      for (const app of ORDER) rooms[app].talk.start(STEPS.filter((each) => each.in === app).flatMap((each) => [{ you: each.ask }, { app: each.does === "make" ? <Opened work={each.work} /> : <Part work={each.work} /> }, { it: each.say }]));
    },
    round: async (beat: Beat) => {
      for (const each of STEPS) {
        if (beat.signal.aborted || theirs.now()) break;
        await rooms[each.in].play(step(each), beat);
      }
      await beat.wait(2600);
      await theirs.done(beat);
      if (beat.signal.aborted) return;
      const shelf = shelfRef.current;
      if (shelf) shelf.dataset.away = "";
      await beat.wait(360);
      setKept([]);
      for (const app of ORDER) rooms[app].reset();
      await beat.wait(100);
      if (shelf) delete shelf.dataset.away;
      await beat.wait(350);
    },
  });

  const side = (app: AppId) => (
    <div className="ca-both-chat" data-side={app}>
      <Scaled width={460} height={640} least={0.86} shortest={470}>
        <Room app={app} title="Biology" bare="sheet" room={rooms[app]} />
      </Scaled>
    </div>
  );
  return (
    <section className="hw-scene" data-lay="middle" {...tone("#48b08c", "#e58a5c")} aria-labelledby="ca-both">
      <Thought id="ca-both" text="What about both?">
        Use whichever you like today. {APPS.chatgpt.name} and {APPS.claude.name} share one Library, so what you make in one is there in the other.
      </Thought>
      <div ref={sceneRef} className="hw-stage ca-both" {...theirs.on}>
        {side("chatgpt")}
        <div className="ca-both-shelf">
          <p><SpectraMark size={30} /><span>Your Library</span></p>
          <div ref={shelfRef} className="ca-shelf">
            <ShelfNotes nodes={nodes} now={STORY.evening} whereOf={(node) => node.parentPath?.[0]} onOpen={noop} onMenu={noop} onGather={noop} />
          </div>
        </div>
        {side("claude")}
        <div ref={layerRef} className="ca-layer" aria-hidden />
      </div>
    </section>
  );
}
