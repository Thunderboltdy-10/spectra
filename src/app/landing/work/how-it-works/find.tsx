"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/icons";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { ClassShelf, classWorkspaceIdentity } from "@/features/spectra/organization/class-shelf";
import { LibraryShelf } from "@/features/spectra/organization/library-shelf";
import { SurfaceSearch } from "@/features/spectra/organization/surface-chrome";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { ViewShelf } from "@/features/spectra/organization/view-shelf";
import { useClassBook } from "@/features/spectra/school/use-class-book";
import { InlineStudio } from "../../kit/inline-studio";
import { useWorld } from "../../kit/world-context";
import { useHands } from "../../spectra/hands";
import { useLoop } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import { classOfFolder } from "../../world/classes";
import { CLASSES } from "../../world/works";
import { STORY } from "../../world/story";
import { HowWorld, YOU } from "./how-world";
import { Thought, tone } from "./thought";

/*
 * The Library, to be used: search it, go into a class, open what is found.
 * Until the visitor touches it, somebody looks for the yeast lab.
 */

const TERM = "yeast";
const TRY = ["yeast", "Enabling Act", "vocabulario"];
const noop = () => undefined;

export function Find() {
  const world = useWorld() as HowWorld;
  const book = useClassBook();
  const sceneRef = useRef<HTMLElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const { layer, hand } = useHands();
  const [term, setTerm] = useState("");
  const [place, setPlace] = useState<TreeNode | null>(null);
  const [open, setOpen] = useState<SpectraArtifact | null>(null);
  const mine = useRef(false);
  const theirs = () => {
    mine.current = true;
  };

  const go = (node: TreeNode) => {
    if (node.kind === "workspace") {
      setTerm("");
      setPlace(node);
    } else setOpen(world.workOf(node));
  };
  const search = (next: string) => {
    setOpen(null);
    setTerm(next);
  };
  const searching = term.trim().length > 1;
  const found = searching ? world.find(term) : [];
  const key = place ? classOfFolder(place.nodeId) : null;

  useLoop(sceneRef, {
    round: async ({ wait, signal }) => {
      const stop = () => mine.current || signal.aborted;
      await wait(900);
      const field = windowRef.current?.querySelector<HTMLElement>("input");
      if (stop() || !field) return wait(60_000);
      const you = hand(YOU, signal);
      await you.show(field, [0.3, 0.6]);
      await you.press({ light: false });
      for (let length = 1; length <= TERM.length && !stop(); length += 1) {
        search(TERM.slice(0, length));
        await wait(110);
      }
      await wait(1300);
      const card = [...(windowRef.current?.querySelectorAll<HTMLElement>(".hw-library-page :is(button, a)") ?? [])].find((node) => node.textContent?.includes("Yeast lab results"));
      if (!stop() && card) {
        await you.click(card, { ms: 700, aim: [0.4, 0.4] });
        const work = world.find("yeast lab results")[0];
        if (work && !stop()) setOpen(world.workOf(work));
      }
      await you.hide();
      you.remove();
      await wait(5200);
      if (!stop()) search("");
      await wait(1600);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="left" {...tone("#48c997", "#4f9fe6")} aria-labelledby="hw-find">
      <div className="hw-copy">
        <Thought id="hw-find" text="Where did I put that?">
          Your notes, the files from your laptop and what your teachers share are all in one place. Search once and open it.
        </Thought>
        <div className="hw-try" role="group" aria-label="Things to search for">
          {TRY.map((each) => (
            <button key={each} type="button" aria-pressed={term === each} onClick={() => { theirs(); setPlace(null); search(each); }}>
              <Icon name="search" size={14} />
              {each}
            </button>
          ))}
        </div>
      </div>
      <div className="hw-stage hw-find" onPointerDownCapture={theirs} onKeyDownCapture={theirs}>
        <div ref={windowRef} className="hw-window">
          <Window at="library" width={1080} height={690} shortest={540} label="The Library in Spectra">
            <div className="hw-library">
              <header>
                {place && !searching ? (
                  <button type="button" className="hw-back" onClick={() => setPlace(null)}><Icon name="chevronLeft" size={15} />Library</button>
                ) : null}
                <h3>{searching ? "Library" : (place?.name ?? "Library")}</h3>
                <SurfaceSearch value={term} onChange={(next) => { theirs(); search(next); }} scopeLabel="your Library" />
              </header>
              <div className="hw-library-page" onClickCapture={(event) => (event.target as HTMLElement).closest("a[href]") && event.preventDefault()}>
                {searching ? (
                  <ViewShelf nodes={found} dated={false} status="Exhausted" loadMore={noop} now={STORY.evening} onOpen={go} onMenu={noop} label={`${found.length} found`} empty={<p className="hw-none">Nothing here with those words. Try yeast.</p>} />
                ) : place && key ? (
                  <ClassShelf folderId={place.nodeId} workspaceId={CLASSES[key].workspaceId} name={place.name} identity={classWorkspaceIdentity(place, book)} providerClassId={CLASSES[key].providerClassId} now={STORY.evening} onOpen={go} onMenu={noop} />
                ) : (
                  <LibraryShelf nodes={world.places} now={STORY.evening} onOpen={go} onMenu={noop} />
                )}
              </div>
              {open ? (
                <div className="hw-opened">
                  <button type="button" className="hw-back" onClick={() => setOpen(null)}><Icon name="chevronLeft" size={15} />{searching ? "Results" : (place?.name ?? "Library")}</button>
                  <InlineStudio key={open._id} work={open} instanceKey={`how-find-${open._id}`} label="Library" className="sp-studio" />
                </div>
              ) : null}
            </div>
          </Window>
        </div>
        {layer}
      </div>
    </section>
  );
}
