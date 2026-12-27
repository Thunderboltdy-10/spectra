"use client";

import { useCallback, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { ShelfNotes } from "@/features/spectra/organization/shelf-notes";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { arrival, glide, settle, snapshot } from "../../kit/filing";
import { InlineStudio } from "../../kit/inline-studio";
import { useWorld } from "../../kit/world-context";
import { flash } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { STORY } from "../../world/story";
import { WORKS } from "../../world/works";
import { file } from "../chatgpt-and-claude/carry";
import { LAB_CRITERIA, LAB_METHOD, LAB_REPORT } from "../how-it-works/how-works";
import type { HowWorld } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { FolderWindow, type OnDisk } from "./computer";
import { useWhich } from "./which";

/*
 * A folder on the computer, and what is in it going to the Library: each file
 * leaves its place in the folder and stands there as what it is. One saved
 * into the folder later goes by itself.
 */

const FILES: OnDisk[] = [
  { id: LAB_REPORT._id, name: "Yeast lab report", kind: "docx" },
  { id: WORKS.sheet._id, name: "Yeast lab results", kind: "xlsx" },
  { id: WORKS.deck._id, name: "Respiration slides", kind: "pptx" },
  { id: LAB_METHOD._id, name: "Yeast lab method", kind: "docx" },
  { id: WORKS.notes._id, name: "Respiration notes", kind: "docx" },
];
const LATER: OnDisk = { id: LAB_CRITERIA._id, name: "Lab report criteria", kind: "docx", fresh: true };
const ALL = [...FILES, LATER];
const noop = () => undefined;

export function Folder() {
  const { os } = useWhich();
  const world = useWorld() as HowWorld;
  const sceneRef = useRef<HTMLElement>(null);
  const folderRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const theirs = useTheirs();
  const [files, setFiles] = useState(FILES);
  const [there, setThere] = useState<string[]>([]);
  const [open, setOpen] = useState<SpectraArtifact | null>(null);

  const rows = world.rows();
  const nodes = ALL.filter(({ id }) => there.includes(id)).flatMap(({ id, name, kind }) => {
    const row = rows.find((each) => each.sourceId === id);
    return row ? [{ ...row, name: `${name}.${kind}`, source: { ...row.source!, title: `${name}.${kind}`, nativeFormat: kind } } as TreeNode] : [];
  });
  const see = useCallback((id?: string | null) => {
    const work = rows.find((each) => each.sourceId === id);
    const named = ALL.find((each) => each.id === id);
    const found = work && world.workOf(work);
    if (found && named) setOpen({ ...found, title: `${named.name}.${named.kind}` });
  }, [rows, world]);

  const go = async ({ id, name }: OnDisk, signal: AbortSignal) => {
    const shelf = shelfRef.current;
    const layer = layerRef.current;
    const from = folderRef.current?.querySelector<HTMLElement>(`[data-file="${id}"]`);
    if (!shelf || !layer || !from) return;
    shelf.dataset.filing = "";
    const before = snapshot(shelf, "[data-shelf-item]");
    setThere((was) => [...was, id]);
    const card = await arrival(shelf, "[data-shelf-item]:not([data-known])", name, signal);
    glide(before, 700);
    if (card) {
      from.animate([{ scale: 1 }, { scale: 0.92 }, { scale: 1 }], { duration: 420, easing: "ease" });
      card.dataset.known = "";
      card.style.opacity = "0";
      await file(from, card, layer, 900);
      card.style.opacity = "";
      flash({ el: card, rx: 220, ry: 170, strength: 0.42, hues: [3.6, 4.8], hold: 420 });
    }
  };

  useLoop(sceneRef, {
    threshold: 0.35,
    open: async ({ wait, still }) => {
      if (still) {
        setFiles(ALL);
        setThere(ALL.map(({ id }) => id));
      }
      await wait(1200);
    },
    round: async (beat) => {
      const { wait, signal } = beat;
      const over = () => signal.aborted || theirs.now();
      for (const each of FILES) {
        if (over()) break;
        await go(each, signal);
        await wait(90);
      }
      await wait(1500);
      if (!over()) {
        setFiles(ALL);
        await wait(900);
        await go(LATER, signal);
      }
      const shelf = shelfRef.current;
      if (shelf) {
        delete shelf.dataset.filing;
        settle(shelf);
      }
      await wait(5200);
      await theirs.done(beat);
      if (signal.aborted) return;
      setOpen(null);
      if (shelf) shelf.dataset.away = "";
      await wait(420);
      setThere([]);
      setFiles(FILES);
      await wait(200);
      if (shelf) delete shelf.dataset.away;
      await wait(700);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="top" {...tone("#4f9fe6", "#ffab4a")} aria-labelledby="dk-folder">
      <Thought id="dk-folder" text="Choose a folder once.">
        Everything in it comes to your Library as a real document, spreadsheet or presentation. A file you save there later comes by itself.
      </Thought>
      <div className="hw-stage dk-come" {...theirs.on}>
        <Scaled width={520} height={os === "windows" ? 590 : 510} least={0.86} className="dk-come-folder">
          <div ref={folderRef} className="dk-come-window">
            <FolderWindow os={os} name="Biology" files={files} onOpen={(each) => see(each.id)} />
          </div>
        </Scaled>
        <div ref={shelfRef} className="dk-shelf ca-shelf">
          <ShelfNotes nodes={nodes} now={STORY.evening} whereOf={() => "Biology"} onOpen={(node) => see(node.sourceId)} onMenu={noop} onGather={noop} />
        </div>
        {open ? (
          <div className="hw-opened dk-opened">
            <button type="button" className="hw-back" onClick={() => setOpen(null)}>
              <Icon name="chevronLeft" size={15} />
              Biology
            </button>
            <InlineStudio key={open._id} work={open} instanceKey={`dk-folder-${open._id}`} label="Biology" className="sp-studio" onClose={() => setOpen(null)} />
          </div>
        ) : null}
        <div ref={layerRef} className="ca-layer" aria-hidden />
      </div>
    </section>
  );
}
