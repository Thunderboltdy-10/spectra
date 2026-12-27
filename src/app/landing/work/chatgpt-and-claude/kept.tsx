"use client";

import { useCallback, useRef, useState } from "react";
import { ShelfNotes } from "@/features/spectra/organization/shelf-notes";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { Icon } from "@/components/icons";
import { arrival, glide, settle, snapshot } from "../../kit/filing";
import { InlineStudio } from "../../kit/inline-studio";
import { useWorld } from "../../kit/world-context";
import { likeness } from "../../spectra/hands";
import { flash } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled, Window } from "../../spectra/window";
import { STORY } from "../../world/story";
import { WORKS } from "../../world/works";
import { LAB_METHOD } from "../how-it-works/how-works";
import type { HowWorld } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { Chrome } from "../outside/chrome";
import { Opened } from "./cards";
import { APPS, AppMark, Chat, type AppId } from "./chat";
import { useRoom } from "./room";

/*
 * What is made in a chat goes to the Library: each thing leaves the
 * conversation it was made in and stands with the rest of its class.
 */

const THERE = [WORKS.ia._id, WORKS.essay._id, LAB_METHOD._id];
const MADE: { app: AppId; work: SpectraArtifact; ask: string; say: string }[] = [
  { app: "chatgpt", work: WORKS.cards, ask: "Turn my notes into flashcards", say: "Made. They're in Biology SL." },
  { app: "claude", work: WORKS.sheet, ask: "Put my yeast results in a table", say: "Here it is, with a chart of it too." },
  { app: "chatgpt", work: WORKS.deck, ask: "Now slides for the presentation", say: "Your five slides are ready." },
  { app: "claude", work: WORKS.quiz, ask: "And a quiz to check myself", say: "Five questions, all from your notes." },
];
const noop = () => undefined;

/** The line in the chat lets go of the card it stands for, which travels whole to its place on the shelf. */
async function carry(line: HTMLElement, card: HTMLElement, layer: HTMLElement, ms: number) {
  // It leaves once it shows what is in it.
  for (let tries = 0; tries < 24 && card.querySelector("[data-life-ghost]"); tries += 1) await new Promise((done) => setTimeout(done, 50));
  const stage = layer.getBoundingClientRect();
  const from = line.getBoundingClientRect();
  const to = card.getBoundingClientRect();
  const full = to.width / card.offsetWidth;
  const copy = likeness(card);
  copy.style.width = `${card.offsetWidth}px`;
  copy.style.height = `${card.offsetHeight}px`;
  copy.style.transformOrigin = "0 0";
  copy.dataset.known = "";
  const shelf = document.createElement("div");
  shelf.className = "library-notes ca-kept-carried";
  shelf.append(copy);
  layer.append(shelf);
  const at = (x: number, y: number, scale: number) => `translate3d(${x - stage.left}px, ${y - stage.top}px, 0) scale(${scale})`;
  const small = full * 0.62;
  const start = [from.left + from.width / 2 - (card.offsetWidth * small) / 2, from.top + from.height / 2 - (card.offsetHeight * small) / 2] as const;
  const motion = copy.animate(
    [
      { transform: at(...start, small), opacity: 0 },
      { transform: at(start[0], start[1] - 10, small * 1.06), opacity: 1, offset: 0.22, easing: "cubic-bezier(0.5, 0, 0.15, 1)" },
      { transform: at(to.left, to.top, full), opacity: 1 },
    ],
    { duration: ms, easing: "ease-out", fill: "both" },
  );
  await motion.finished.catch(() => undefined);
  card.dataset.known = "";
  await new Promise((done) => setTimeout(done, 420));
  shelf.remove();
}

export function Kept() {
  const world = useWorld() as HowWorld;
  const sceneRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const rooms = { chatgpt: useRoom("ca-kept-chatgpt"), claude: useRoom("ca-kept-claude") };
  const theirs = useTheirs();
  const [front, setFront] = useState<AppId>("chatgpt");
  const [kept, setKept] = useState<string[]>([]);
  const [open, setOpen] = useState<SpectraArtifact | null>(null);
  const rows = world.rows();
  const nodes = [...kept].reverse().concat(THERE).flatMap((id) => rows.find((row) => row.sourceId === id) ?? []);
  const go = useCallback((node: TreeNode) => setOpen(world.workOf(node)), [world]);

  const file = async ({ app, work, ask, say }: (typeof MADE)[number], { wait, signal }: Beat) => {
    const { talk } = rooms[app];
    const over = () => signal.aborted || theirs.now();
    setFront(app);
    await wait(500);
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
    const line = [...(stageRef.current?.querySelectorAll<HTMLElement>(`[data-chat="${app}"] .ca-opened`) ?? [])].at(-1);
    if (!shelf || !layer || !line || over()) return;
    void talk.say(say, wait);
    shelf.dataset.filing = "";
    const before = snapshot(shelf, "[data-shelf-item]");
    setKept((was) => [...was, work._id]);
    const card = await arrival(shelf, "[data-shelf-item]:not([data-known])", "", signal);
    glide(before, 700);
    if (card) {
      flash({ el: card, rx: 260, ry: 200, strength: 0.55, hues: app === "chatgpt" ? [2.8, 3.8] : [0.4, 1.4], hold: 600 });
      await carry(line, card, layer, 1100);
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
        for (const app of ["chatgpt", "claude"] as const) rooms[app].talk.start(MADE.filter((each) => each.app === app).flatMap(({ ask, work, say }) => [{ you: ask }, { app: <Opened work={work} onOpen={() => setOpen(work)} /> }, { it: say }]));
      }
      await wait(1100);
    },
    round: async (beat) => {
      for (const each of MADE) {
        if (beat.signal.aborted || theirs.now()) break;
        await file(each, beat);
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
      rooms.chatgpt.reset();
      rooms.claude.reset();
      await beat.wait(120);
      if (shelf) delete shelf.dataset.away;
      await beat.wait(700);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="top" {...tone("#4f9fe6", "#ffab4a")} aria-labelledby="ca-kept">
      <Thought id="ca-kept" text="What you make there is kept.">
        A chat is hard to find a week later. Your notes, slides and flashcards go to your Library, with the rest of your class, whichever one you made them in.
      </Thought>
      <div ref={stageRef} className="hw-stage ca-kept" {...theirs.on}>
        {(["chatgpt", "claude"] as const).map((app) => (
          <div key={app} className="ca-kept-chat" data-chat={app} data-front={app === front || undefined} onPointerDownCapture={() => setFront(app)}>
            <Scaled width={440} height={430} least={0.7}>
              <Chrome tab={APPS[app].name} mark={<AppMark app={app} size={16} />} host={APPS[app].host} path="">
                <Chat app={app} title="Biology" lines={rooms[app].lines} draft={rooms[app].draft} onDraft={rooms[app].setDraft} onSend={(text) => void rooms[app].ask(text)} onTake={rooms[app].take} />
              </Chrome>
            </Scaled>
          </div>
        ))}
        <Window at="library" width={860} height={660} shortest={520} label="The Library in Spectra" className="ca-kept-library">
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
        <div ref={layerRef} className="ca-kept-layer" aria-hidden />
      </div>
    </section>
  );
}
