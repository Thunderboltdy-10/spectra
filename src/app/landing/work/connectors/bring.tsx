"use client";

import { useCallback, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { ShelfNotes } from "@/features/spectra/organization/shelf-notes";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { arrival, glide, settle, snapshot } from "../../kit/filing";
import { InlineStudio } from "../../kit/inline-studio";
import { useWorld } from "../../kit/world-context";
import { useHands } from "../../spectra/hands";
import { flash } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { STORY } from "../../world/story";
import { WORKS } from "../../world/works";
import { file } from "../chatgpt-and-claude/carry";
import { FolderWindow, type OnDisk } from "../desktop/computer";
import { LAB_METHOD } from "../how-it-works/how-works";
import { YOU, type HowWorld } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { useWhich } from "./which";

/*
 * What is only a file: each kind dropped into the Library stands there as the
 * thing it is, an Anki deck as cards and a CSV as a spreadsheet.
 */

const FILES: OnDisk[] = [
  { id: WORKS.cards._id, name: "Respiration cards", kind: "apkg" },
  { id: WORKS.sheet._id, name: "Yeast lab results", kind: "csv" },
  { id: WORKS.notes._id, name: "Cell respiration notes", kind: "md" },
  { id: WORKS.deck._id, name: "Respiration in five slides", kind: "pptx" },
  { id: LAB_METHOD._id, name: "Yeast lab method", kind: "docx" },
];
const noop = () => undefined;

export function Bring() {
  const { of } = useWhich();
  const world = useWorld() as HowWorld;
  const sceneRef = useRef<HTMLElement>(null);
  const folderRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const theirs = useTheirs();
  const { layer, hand } = useHands();
  const [there, setThere] = useState<string[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [open, setOpen] = useState<SpectraArtifact | null>(null);

  const rows = world.rows();
  const nodes = FILES.filter(({ id }) => there.includes(id)).flatMap(({ id, name }) => {
    const row = rows.find((each) => each.sourceId === id);
    return row ? [{ ...row, name, source: { ...row.source!, title: name, nativeFormat: undefined } } as TreeNode] : [];
  });
  const see = useCallback((id?: string | null) => {
    const row = rows.find((each) => each.sourceId === id);
    const work = row && world.workOf(row);
    if (work) setOpen(work);
  }, [rows, world]);

  const go = async ({ id, name }: OnDisk, signal: AbortSignal) => {
    const shelf = shelfRef.current;
    const over = layerRef.current;
    const from = folderRef.current?.querySelector<HTMLElement>(`[data-file="${id}"]`);
    if (!shelf || !over || !from) return;
    const you = hand(YOU, signal);
    await you.show(from, [0.5, 0.4]);
    setChosen(id);
    await you.press();
    void you.hide().then(() => you.remove());
    if (signal.aborted || theirs.now()) return;
    shelf.dataset.filing = "";
    const before = snapshot(shelf, "[data-shelf-item]");
    setThere((was) => [...was, id]);
    const card = await arrival(shelf, "[data-shelf-item]:not([data-known])", name, signal);
    glide(before, 600);
    if (!card) return;
    card.dataset.known = "";
    card.style.opacity = "0";
    await file(from, card, over, 780);
    card.style.opacity = "";
    flash({ el: card, rx: 220, ry: 170, strength: 0.42, hues: [3.6, 4.8], hold: 420 });
  };

  useLoop(sceneRef, {
    threshold: 0.35,
    open: async ({ wait, still }) => {
      if (still) setThere(FILES.map(({ id }) => id));
      await wait(500);
    },
    round: async (beat) => {
      const { wait, signal } = beat;
      for (const each of FILES) {
        if (signal.aborted || theirs.now()) break;
        await go(each, signal);
      }
      setChosen(null);
      const shelf = shelfRef.current;
      if (shelf) {
        delete shelf.dataset.filing;
        settle(shelf);
      }
      await wait(4200);
      await theirs.done(beat);
      if (signal.aborted) return;
      setOpen(null);
      if (shelf) shelf.dataset.away = "";
      await wait(420);
      setThere([]);
      await wait(200);
      if (shelf) delete shelf.dataset.away;
      await wait(400);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="top" {...tone("#ffab4a", "#48c997")} aria-labelledby="cn-bring">
      <Thought id="cn-bring" text="Anything else, drop it in.">
        Word, PowerPoint, Excel, CSV, Markdown, PDFs, pictures and Anki decks. Each one becomes something you can work on.
      </Thought>
      <div className="hw-stage dk-come cn-bring" {...theirs.on}>
        <Scaled width={520} height={of === "microsoft" ? 590 : 510} least={0.86} className="dk-come-folder">
          <div ref={folderRef} className="dk-come-window">
            <FolderWindow os={of === "microsoft" ? "windows" : "mac"} name="Downloads" at="Downloads" files={FILES} chosen={chosen} onOpen={(each) => see(each.id)} />
          </div>
        </Scaled>
        <div ref={shelfRef} className="dk-shelf ca-shelf">
          <ShelfNotes nodes={nodes} now={STORY.evening} whereOf={() => "Library"} onOpen={(node) => see(node.sourceId)} onMenu={noop} onGather={noop} />
        </div>
        {open ? (
          <div className="hw-opened dk-opened">
            <button type="button" className="hw-back" onClick={() => setOpen(null)}><Icon name="chevronLeft" size={15} />Library</button>
            <InlineStudio key={open._id} work={open} instanceKey={`cn-bring-${open._id}`} label="Library" className="sp-studio" onClose={() => setOpen(null)} />
          </div>
        ) : null}
        <div ref={layerRef} className="ca-layer" aria-hidden />
        {layer}
      </div>
    </section>
  );
}
