"use client";

import { useCallback, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { FolderCards } from "@/features/spectra/organization/folder-cards";
import { ShelfNotes } from "@/features/spectra/organization/shelf-notes";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { glide, snapshot } from "../../kit/filing";
import { InlineStudio } from "../../kit/inline-studio";
import { useWorld } from "../../kit/world-context";
import { flash } from "../../spectra/light/light";
import { likeness, PEOPLE, useHands, type Hand } from "../../spectra/hands";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled, Window } from "../../spectra/window";
import { STORY } from "../../world/story";
import { WORKS } from "../../world/works";
import { LAB_REPORT } from "../how-it-works/how-works";
import type { HowWorld } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { FolderWindow, type OnDisk } from "./computer";
import { PRACTICALS, insidePracticals } from "./practicals";
import { useWhich } from "./which";

/*
 * What is on the computer, dragged into Spectra: a folder and the files beside
 * it, all at once. They are picked up as they look in the folder window, and
 * where they are let go a line of light goes over each from left to right:
 * behind it is what it is in Spectra.
 */

const GRABS: OnDisk[][] = [
  [
    { id: PRACTICALS, name: "Practicals", kind: "folder" },
    { id: LAB_REPORT._id, name: "Yeast lab report", kind: "docx" },
    { id: WORKS.sheet._id, name: "Yeast lab results", kind: "xlsx" },
  ],
  [
    { id: WORKS.notes._id, name: "Respiration notes", kind: "docx" },
    { id: WORKS.deck._id, name: "Respiration slides", kind: "pptx" },
  ],
];
const FILES = GRABS.flat();
/** What the class has before anything is dragged in. */
const BEFORE = [WORKS.cards._id];
const noop = () => undefined;
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const frame = () => new Promise<unknown>((resolve) => requestAnimationFrame(resolve));

export function Folder() {
  const { os } = useWhich();
  const world = useWorld() as HowWorld;
  const sceneRef = useRef<HTMLElement>(null);
  const folderRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const { layer, hand } = useHands();
  const theirs = useTheirs();
  const [chosen, setChosen] = useState<string[]>([]);
  const [there, setThere] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState<SpectraArtifact | null>(null);
  const [inside, setInside] = useState(false);

  const rows = world.rows();
  const rowOf = (id: string) => {
    const row = rows.find((each) => each.sourceId === id);
    const file = FILES.find((each) => each.id === id);
    if (!row || !file) return row;
    const title = `${file.name}.${file.kind}`;
    return { ...row, name: title, source: { ...row.source!, title, nativeFormat: file.kind } } as TreeNode;
  };
  const folders = there.includes(PRACTICALS) ? [practicalsNode()] : [];
  const notes = [...there.filter((id) => id !== PRACTICALS), ...BEFORE].flatMap((id) => rowOf(id) ?? []);
  const see = useCallback((node: TreeNode) => {
    if (node.nodeId === PRACTICALS) return setInside(true);
    const work = world.workOf(node);
    if (work) setOpen({ ...work, title: node.name });
  }, [world]);

  const fileOf = (id: string) => folderRef.current?.querySelector<HTMLElement>(`[data-file="${id}"]`) ?? null;
  const cardOf = (id: string) => {
    const shelf = shelfRef.current;
    if (id === PRACTICALS) return shelf?.querySelector<HTMLElement>(".folder-card") ?? null;
    const node = rows.find((row) => row.sourceId === id);
    return shelf?.querySelector<HTMLElement>(`[data-shelf-item="${node?.nodeId}"]`) ?? null;
  };

  /** The hand draws a box round them, as anyone picks up several things. */
  const pickUp = async (who: Hand, picked: OnDisk[], signal: AbortSignal) => {
    const page = layerRef.current;
    const first = fileOf(picked[0]!.id)?.getBoundingClientRect();
    const last = fileOf(picked.at(-1)!.id)?.getBoundingClientRect();
    if (!page || !first || !last) return;
    const stage = page.getBoundingClientRect();
    const from: [number, number] = [first.left - stage.left - 8, first.top - stage.top - 8];
    await who.move(from, { ms: 420 });
    const box = document.createElement("div");
    box.className = "dk-lasso";
    box.dataset.os = os;
    page.append(box);
    let drawing = true;
    const draw = () => {
      if (!drawing) return;
      const tip = who.node.getBoundingClientRect();
      const [right, bottom] = [tip.left - stage.left, tip.top - stage.top];
      box.style.cssText = `left:${from[0]}px;top:${from[1]}px;width:${Math.max(0, right - from[0])}px;height:${Math.max(0, bottom - from[1])}px`;
      const under = picked.filter(({ id }) => (fileOf(id)?.getBoundingClientRect().left ?? Infinity) + 24 < tip.left).map(({ id }) => id);
      setChosen((was) => (was.length === under.length ? was : under));
      requestAnimationFrame(draw);
    };
    draw();
    await who.move([last.right - stage.left - 6, last.bottom - stage.top - 4], { ms: 460, overshoot: false });
    drawing = false;
    box.remove();
    setChosen(picked.map(({ id }) => id));
    if (signal.aborted) return;
    const held = fileOf(picked[Math.min(1, picked.length - 1)]!.id);
    await who.move(held, { ms: 260, aim: [0.45, 0.35], overshoot: false });
    // All of them, one on another, with how many there are.
    const look = document.createElement("div");
    look.className = "dk-held";
    look.dataset.os = os;
    [...picked].reverse().forEach(({ id }, index) => {
      const icon = fileOf(id)?.querySelector<SVGElement>("button > svg");
      if (!icon) return;
      const copy = icon.cloneNode(true) as SVGElement;
      copy.style.setProperty("--n", String(picked.length - 1 - index));
      look.append(copy);
    });
    const count = document.createElement("b");
    count.textContent = String(picked.length);
    look.append(count);
    if (held) who.grab(held, look);
  };

  /** Where they were let go each goes to its place, and the line of light turns it into what it is in Spectra. */
  const turn = async (who: Hand | null, picked: OnDisk[], signal: AbortSignal) => {
    const page = layerRef.current;
    const shelf = shelfRef.current;
    if (!page || !shelf) return;
    const tip = who?.node.getBoundingClientRect();
    const looks = picked.map(({ id }) => fileOf(id)?.querySelector<HTMLElement>("button"));
    const copies = looks.map((look) => look && likeness(look));
    const before = snapshot(shelf, "[data-shelf-item], .folder-card");
    shelf.dataset.turning = "";
    setThere((was) => [...picked.map(({ id }) => id), ...was]);
    const until = performance.now() + 1500;
    while (!signal.aborted && performance.now() < until && !picked.every(({ id }) => cardOf(id))) await frame();
    glide(before, 460);
    void who?.drop({ settle: true });
    setOver(false);
    setChosen([]);
    const stage = page.getBoundingClientRect();
    await Promise.all(
      picked.map(async ({ id }, index) => {
        const card = cardOf(id);
        const look = looks[index];
        const copy = copies[index];
        if (!card || !look || !copy || !tip) return void (card && (card.dataset.known = ""));
        const box = card.getBoundingClientRect();
        const file = document.createElement("div");
        file.className = "dk-turning";
        file.dataset.os = os;
        file.style.cssText = `left:${box.left - stage.left}px;top:${box.top - stage.top}px;width:${box.width}px;height:${box.height}px`;
        const scale = look.getBoundingClientRect().width / look.offsetWidth;
        copy.style.width = `${look.offsetWidth}px`;
        copy.style.inset = "50% auto auto 50%";
        copy.style.transform = `translate(-50%, -50%) scale(${scale})`;
        file.append(copy);
        const line = document.createElement("i");
        line.className = "dk-turning-line";
        line.style.cssText = `${file.style.cssText};opacity:0`;
        page.append(file, line);
        const x = tip.left - box.left - box.width / 2;
        const y = tip.top - box.top - box.height / 2;
        const wait = index * 85;
        await file
          .animate([{ transform: `translate(${x}px, ${y}px) scale(0.32)`, opacity: 0.6 }, { transform: "none", opacity: 1 }], { duration: 430, delay: wait, easing: "cubic-bezier(0.2, 0.9, 0.25, 1.04)", fill: "both" })
          .finished.catch(() => undefined);
        card.dataset.known = "";
        const way = { duration: 560, easing: "cubic-bezier(0.55, 0.1, 0.3, 1)", fill: "both" } as const;
        const shown = card.animate([{ clipPath: "inset(-40px 100% -40px -40px)" }, { clipPath: "inset(-40px -40px -40px -40px)" }], way);
        file.animate([{ clipPath: "inset(-2px -2px -2px 0%)" }, { clipPath: "inset(-2px -2px -2px 100%)" }], way);
        await line.animate([{ transform: "translateX(0)", opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.86 }, { transform: `translateX(${box.width}px)`, opacity: 0 }], way).finished.catch(() => undefined);
        flash({ el: card, rx: 200, ry: 150, strength: 0.4, hues: [3.4 + index * 0.6, 4.6 + index * 0.6], hold: 300 });
        shown.cancel();
        file.remove();
        line.remove();
      }),
    );
    delete shelf.dataset.turning;
  };

  const bring = async (picked: OnDisk[], { wait, signal }: Beat) => {
    const who = hand(PEOPLE.spectra, signal);
    const gone = () => signal.aborted || theirs.now();
    try {
      await who.show(fileOf(picked[0]!.id), [0.1, 0.1]);
      if (gone()) return;
      await pickUp(who, picked, signal);
      if (gone()) return;
      who.say(`${picked.length} items`);
      window.setTimeout(() => setOver(true), 340);
      await who.move(shelfRef.current, { ms: 720, aim: [0.36, 0.4], overshoot: false });
      if (gone()) return;
      await wait(70);
      who.say(null);
      const turned = turn(who, picked, signal);
      await wait(260);
      void who.hide();
      await turned;
    } finally {
      setOver(false);
      setChosen([]);
      who.remove();
    }
  };

  useLoop(sceneRef, {
    threshold: 0.28,
    open: ({ still }) => {
      if (still) setThere(FILES.map(({ id }) => id));
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      if (round) {
        const shelf = shelfRef.current;
        if (shelf) shelf.dataset.away = "";
        await wait(300);
        setOpen(null);
        setInside(false);
        setThere([]);
        await wait(80);
        if (shelf) delete shelf.dataset.away;
        await wait(260);
      }
      for (const picked of GRABS) {
        if (signal.aborted || theirs.now()) break;
        if (calm()) setThere((was) => [...picked.map(({ id }) => id), ...was]);
        else await bring(picked, beat);
        await wait(800);
      }
      await wait(2600);
      await theirs.done(beat);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="top" {...tone("#4f9fe6", "#ffab4a")} aria-labelledby="dk-folder">
      <Thought id="dk-folder" text="Drag in anything.">
        A whole folder, a few files, or all of it at once. Each becomes a real document, spreadsheet or presentation in your Library.
      </Thought>
      <div className="hw-stage dk-come" {...theirs.on}>
        <Scaled width={480} height={560} least={0.86} className="dk-come-folder">
          <div ref={folderRef} className="dk-come-window">
            <FolderWindow os={os} name="Biology" files={FILES} chosen={chosen} onOpen={({ id }) => (id === PRACTICALS ? undefined : see(rowOf(id)!))} />
          </div>
        </Scaled>
        <Window at="library" width={800} height={660} shortest={560} label="Your Library in Spectra" className="dk-come-library">
          <div className="hw-library" data-over={over || undefined}>
            <header>
              {inside ? (
                <button type="button" className="hw-back" onClick={() => setInside(false)}>
                  <Icon name="chevronLeft" size={15} />
                  Biology SL
                </button>
              ) : null}
              <h3>{inside ? "Practicals" : "Biology SL"}</h3>
            </header>
            <div ref={shelfRef} className="hw-library-page dk-shelf">
              {inside ? null : <FolderCards folders={folders} now={STORY.evening} onOpen={see} onMenu={noop} />}
              <ShelfNotes nodes={inside ? insidePracticals(rows) : notes} now={STORY.evening} onOpen={see} onMenu={noop} onGather={noop} />
            </div>
            {open ? (
              <div className="hw-opened">
                <button type="button" className="hw-back" onClick={() => setOpen(null)}>
                  <Icon name="chevronLeft" size={15} />
                  Biology SL
                </button>
                <InlineStudio key={open._id} work={open} instanceKey={`dk-folder-${open._id}`} label="Biology SL" className="sp-studio" onClose={() => setOpen(null)} />
              </div>
            ) : null}
          </div>
        </Window>
        <div ref={layerRef} className="ca-layer" aria-hidden />
        {layer}
      </div>
    </section>
  );
}

const practicalsNode = (): TreeNode => ({
  nodeId: PRACTICALS,
  parentId: null,
  kind: "folder",
  name: "Practicals",
  orderKey: "a",
  pinned: false,
  isContainer: true,
  childCount: 2,
  createdAt: STORY.evening - 60_000,
  updatedAt: STORY.evening - 60_000,
  activityAt: STORY.evening - 60_000,
}) as TreeNode;
