"use client";

import { useCallback, useRef, useState } from "react";
import { ShelfNotes } from "@/features/spectra/organization/shelf-notes";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { Icon } from "@/components/icons";
import { arrival, glide, settle, snapshot } from "../../kit/filing";
import { InlineStudio } from "../../kit/inline-studio";
import { useWorld } from "../../kit/world-context";
import { flash } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled, Window } from "../../spectra/window";
import { STORY } from "../../world/story";
import { WORKS } from "../../world/works";
import { LAB_METHOD } from "../how-it-works/how-works";
import type { HowWorld } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { Opened } from "./cards";
import { file } from "./carry";
import { useChosen } from "./chosen";
import { Room, useRoom } from "./room";

/*
 * What is made in a chat goes to the Library: each thing leaves the
 * conversation it was made in and stands with the rest of its class. Here the
 * conversation is only what is said, with nothing round it.
 */

const THERE = [WORKS.ia._id, WORKS.essay._id, LAB_METHOD._id];
const MADE: { work: SpectraArtifact; ask: string; say: string }[] = [
  { work: WORKS.cards, ask: "Turn my notes into flashcards", say: "Made. They're in Biology SL." },
  { work: WORKS.sheet, ask: "Put my yeast results in a table", say: "Here it is, with a chart of it too." },
  { work: WORKS.deck, ask: "Now slides for the presentation", say: "Your five slides are ready." },
  { work: WORKS.quiz, ask: "And a quiz to check myself", say: "Five questions, all from your notes." },
];
const noop = () => undefined;

export function Kept() {
  const world = useWorld() as HowWorld;
  const sceneRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const { app } = useChosen();
  const room = useRoom(`ca-kept-${app}`);
  const theirs = useTheirs();
  const [kept, setKept] = useState<string[]>([]);
  const [open, setOpen] = useState<SpectraArtifact | null>(null);
  const rows = world.rows();
  const nodes = [...kept].reverse().concat(THERE).flatMap((id) => rows.find((row) => row.sourceId === id) ?? []);
  const go = useCallback((node: TreeNode) => setOpen(world.workOf(node)), [world]);

  const make = async ({ work, ask, say }: (typeof MADE)[number], { wait, signal }: Beat) => {
    const { talk } = room;
    const over = () => signal.aborted || theirs.now();
    await wait(400);
    if (over()) return;
    await talk.type(ask, wait);
    await wait(260);
    if (over()) return;
    talk.send(ask);
    await wait(800);
    if (over()) return;
    talk.put(<Opened work={work} onOpen={() => setOpen(work)} />);
    await wait(420);
    const shelf = shelfRef.current;
    const layer = layerRef.current;
    const line = [...(stageRef.current?.querySelectorAll<HTMLElement>(".ca-opened") ?? [])].at(-1);
    if (!shelf || !layer || !line || over()) return;
    void talk.say(say, wait);
    shelf.dataset.filing = "";
    const before = snapshot(shelf, "[data-shelf-item]");
    setKept((was) => [...was, work._id]);
    const card = await arrival(shelf, "[data-shelf-item]:not([data-known])", "", signal);
    glide(before, 700);
    if (card) {
      flash({ el: card, rx: 260, ry: 200, strength: 0.55, hues: app === "chatgpt" ? [2.8, 3.8] : [0.4, 1.4], hold: 600 });
      await file(line, card, layer, 1100);
    }
    delete shelf.dataset.filing;
    settle(shelf);
    await wait(1100);
  };

  useLoop(sceneRef, {
    threshold: 0.35,
    open: async ({ wait, still }) => {
      if (still) {
        setKept(MADE.map(({ work }) => work._id));
        room.talk.start(MADE.flatMap(({ ask, work, say }) => [{ you: ask }, { app: <Opened work={work} onOpen={() => setOpen(work)} /> }, { it: say }]));
      }
      await wait(1100);
    },
    round: async (beat) => {
      for (const each of MADE) {
        if (beat.signal.aborted || theirs.now()) break;
        await make(each, beat);
      }
      await beat.wait(3600);
      await theirs.done(beat);
      if (beat.signal.aborted) return;
      setOpen(null);
      const shelf = shelfRef.current;
      // The shelf goes out and comes back as it was, rather than sliding everything home.
      if (shelf) shelf.dataset.away = "";
      await beat.wait(420);
      setKept([]);
      room.reset();
      await beat.wait(120);
      if (shelf) delete shelf.dataset.away;
      await beat.wait(700);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="top" {...tone("#4f9fe6", "#ffab4a")} aria-labelledby="ca-kept">
      <Thought id="ca-kept" text="What you make there is kept.">
        A chat is hard to find a week later. Your notes, slides and flashcards go to your Library, with the rest of your class, ready when you need them again.
      </Thought>
      <div ref={stageRef} className="hw-stage ca-kept" {...theirs.on}>
        <Scaled width={430} height={700} least={0.9} shortest={430} className="ca-kept-chat">
          <Room app={app} title="Biology" bare="loose" room={room} />
        </Scaled>
        <Window at="library" width={860} height={700} shortest={520} label="The Library in Spectra" className="ca-kept-library">
          <div className="hw-library">
            <header><h3>Library</h3></header>
            <div ref={shelfRef} className="hw-library-page ca-shelf">
              <ShelfNotes nodes={nodes} now={STORY.evening} whereOf={(node) => node.parentPath?.[0]} onOpen={go} onMenu={noop} onGather={noop} />
            </div>
            {open ? (
              <div className="hw-opened">
                <button type="button" className="hw-back" onClick={() => setOpen(null)}>
                  <Icon name="chevronLeft" size={15} />
                  Library
                </button>
                <InlineStudio key={open._id} work={open} instanceKey={`ca-kept-${open._id}`} label="Library" className="sp-studio" onClose={() => setOpen(null)} />
              </div>
            ) : null}
          </div>
        </Window>
        <div ref={layerRef} className="ca-layer" aria-hidden />
      </div>
    </section>
  );
}
