"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { Icon } from "@/components/icons";
import { LayoutGrid, Rows3 } from "@/components/icons/glyph-icons";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { ClassShelf, classWorkspaceIdentity } from "@/features/spectra/organization/class-shelf";
import { LibraryShelf } from "@/features/spectra/organization/library-shelf";
import { SurfaceViewSwitch } from "@/features/spectra/organization/surface-chrome";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { useClassBook } from "@/features/spectra/school/use-class-book";
import { useOpenWork, workOpened } from "@/features/spectra/work-units/open-work";
import { InlineStudio } from "../../kit/inline-studio";
import { useWorld } from "../../kit/world-context";
import { useHands } from "../../spectra/hands";
import { useLoop, type Beat } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import { classOfFolder } from "../../world/classes";
import { CLASSES, WORKS } from "../../world/works";
import { STORY } from "../../world/story";
import { YOU, type HowWorld } from "./how-world";
import { LibraryList } from "./library-list";
import { Steps, type Step } from "./steps";
import { useTheirs } from "./theirs";
import { Thought, tone } from "./thought";
import { WorkRoom } from "./work-room";

/*
 * The Library, part by part: what is in progress, the workspaces, what is
 * due, then into a class and into one of its artifacts, and the same things
 * as a list. A hand shows the way round and round; from the visitor's first
 * press in it, it is theirs.
 */

const STEPS: Step[] = [
  { name: "In progress", ink: "#9176e8", text: "The work you haven't finished, and what comes next in each." },
  { name: "Workspaces", ink: "#3cbd8a", text: "One for every class." },
  { name: "Due soon", ink: "#ff9d3c", text: "The next things from ManageBac." },
  { name: "Inside a class", ink: "#4f9fe6", text: "Its tasks, its work and everything you have made for it." },
  { name: "Open an artifact", ink: "#ff647f", text: "Press it and it opens in its own editor, ready to change." },
  { name: "Cards or a list", ink: "#2f6fb0", text: "The same things, whichever way you like to look." },
];
type View = "shelf" | "list";
const VIEWS = [{ key: "shelf", label: "Cards", icon: LayoutGrid }, { key: "list", label: "List", icon: Rows3 }] as const;
const SECTIONS = ["In progress", "Workspaces", "Due soon"];
const BIOLOGY = CLASSES.biology;
const NOTES = WORKS.notes.title;
const noop = () => undefined;

export function Library() {
  const world = useWorld() as HowWorld;
  const book = useClassBook();
  const sceneRef = useRef<HTMLElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const { layer, hand } = useHands();
  const [at, setAt] = useState(0);
  const [place, setPlace] = useState<TreeNode | null>(null);
  const [open, setOpen] = useState<SpectraArtifact | null>(null);
  /** A piece of work opened from here. */
  const [unit, setUnit] = useState<string | null>(null);
  const [view, setView] = useState<View>("shelf");
  const theirs = useTheirs();
  const next = useRef<number | null>(null);
  const skip = useRef<(() => void) | null>(null);
  const key = place ? classOfFolder(place.nodeId) : null;
  const biology = world.places.find((node) => node.name === BIOLOGY.title)!;

  const go = useCallback(
    (node: TreeNode) => {
      if (node.kind === "workspace") return setPlace(node);
      const work = world.workOf(node);
      if (work) setOpen(work);
    },
    [world],
  );
  // A work pressed on the shelf or in the list opens over it, as a tab does in the app.
  const asked = useOpenWork((state) => state.asked);
  useEffect(() => {
    if (!asked) return;
    setUnit(asked.id);
    workOpened();
  }, [asked]);
  const shut = () => {
    setOpen(null);
    setUnit(null);
  };
  const headOf = (name: string) => [...(pageRef.current?.querySelectorAll<HTMLElement>("h2, h3") ?? [])].find((head) => head.textContent?.trim().startsWith(name)) ?? null;
  /** Brings something in the page to its top, moving only that page. */
  const bring = (node: HTMLElement, above = 40) => {
    const page = pageRef.current!;
    const scale = page.getBoundingClientRect().height / page.offsetHeight || 1;
    page.scrollTo({ top: Math.max(0, page.scrollTop + (node.getBoundingClientRect().top - page.getBoundingClientRect().top) / scale - above), behavior: "smooth" });
  };
  const show = (name: string) => {
    const page = pageRef.current;
    const section = headOf(name)?.closest<HTMLElement>("section") ?? headOf(name)?.parentElement;
    if (!page || !section) return;
    for (const lit of page.querySelectorAll("[data-lit]")) lit.removeAttribute("data-lit");
    page.dataset.showing = "";
    section.dataset.lit = "";
    bring(section);
  };
  const unlight = () => {
    const page = pageRef.current;
    if (!page) return;
    delete page.dataset.showing;
    for (const lit of page.querySelectorAll("[data-lit]")) lit.removeAttribute("data-lit");
  };
  const found = async (selector: () => HTMLElement | null, { wait, signal }: Beat) => {
    for (let tries = 0; tries < 50 && !signal.aborted; tries += 1) {
      const node = selector();
      if (node?.getBoundingClientRect().width) return node;
      await wait(80);
    }
    return null;
  };
  const press = async (target: HTMLElement | null, { signal }: Beat, aim: [number, number] = [0.4, 0.5]) => {
    if (!target || theirs.now() || signal.aborted) return;
    const you = hand(YOU, signal);
    await you.show(target, aim);
    await you.press();
    void you.hide().then(() => you.remove());
  };
  const hold = ({ wait }: Beat, ms: number) => Promise.race([wait(ms), new Promise<void>((resolve) => (skip.current = resolve))]);

  const step = async (index: number, beat: Beat) => {
    setAt(index);
    setUnit(null);
    if (index < 5) setView("shelf");
    if (index < 3) {
      setOpen(null);
      setPlace(null);
      await found(() => headOf(SECTIONS[index]!), beat);
      await beat.wait(60);
      show(SECTIONS[index]!);
      return hold(beat, 3000);
    }
    unlight();
    if (index === 5) {
      setOpen(null);
      setPlace(null);
      setView("shelf");
      pageRef.current?.scrollTo({ top: 0 });
      await beat.wait(700);
      await press(roomRef.current?.querySelector<HTMLElement>('.hw-library nav[aria-label="View"] button:last-child') ?? null, beat);
      if (theirs.now()) return;
      setView("list");
      await beat.wait(2200);
      pageRef.current?.scrollTo({ top: 300, behavior: "smooth" });
      return hold(beat, 3200);
    }
    if (index === 3) {
      setOpen(null);
      if (!place || next.current === null) {
        const tile = await found(() => pageRef.current?.querySelector<HTMLElement>(`[data-workspace-tile="${biology.nodeId}"], .school-tiles button`) ?? null, beat);
        if (tile) bring(tile, 160);
        await beat.wait(750);
        await press(tile, beat);
      }
      if (theirs.now()) return;
      setPlace(biology);
      pageRef.current?.scrollTo({ top: 0 });
      await beat.wait(1700);
      show("Your artifacts");
      return hold(beat, 2600);
    }
    setPlace(biology);
    const card = await found(() => [...(pageRef.current?.querySelectorAll<HTMLElement>("[data-shelf-item]") ?? [])].find((item) => item.textContent?.includes(NOTES)) ?? null, beat);
    if (card) bring(card, 90);
    await beat.wait(750);
    await press(card, beat, [0.5, 0.4]);
    if (theirs.now()) return;
    unlight();
    setOpen(world.works.get(WORKS.notes._id) ?? null);
    return hold(beat, 5200);
  };

  useLoop(sceneRef, {
    threshold: 0.35,
    open: ({ wait }) => wait(900),
    round: async (beat) => {
      await theirs.done(beat);
      for (let index = next.current ?? 0; index < STEPS.length && !beat.signal.aborted; index += 1) {
        await step(index, beat);
        if (theirs.now()) return;
        if (next.current !== null) {
          const chosen = next.current;
          next.current = null;
          index = chosen - 1;
        }
      }
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="top" {...tone("#4f9fe6", "#ff9d3c")} aria-labelledby="hw-library">
      <div className="hw-copy">
        <Thought id="hw-library" text="Your Library keeps all of it.">
          Your classes come in from ManageBac, so it is ready before you put anything in it.
        </Thought>
      </div>
      <div className="hw-tour">
        <Steps
          label="The parts of the Library"
          steps={STEPS}
          at={at}
          onPick={(index) => {
            theirs.back();
            next.current = index;
            setAt(index);
            skip.current?.();
          }}
        />
        <div
          ref={roomRef}
          className="hw-stage hw-window"
          onPointerDownCapture={(event) => {
            theirs.on.onPointerDownCapture(event);
            if (!event.isTrusted) return;
            unlight();
            skip.current?.();
          }}
          onKeyDownCapture={theirs.on.onKeyDownCapture}
          onClickCapture={(event: MouseEvent) => (event.target as HTMLElement).closest("a[href]") && event.preventDefault()}
        >
          <Window at="library" width={1100} height={670} shortest={520} label="The Library in Spectra">
            <div className="hw-library">
              <header>
                {place ? (
                  <button type="button" className="hw-back" onClick={() => setPlace(null)}>
                    <Icon name="chevronLeft" size={15} />
                    Library
                  </button>
                ) : null}
                <h3>{place?.name ?? "Library"}</h3>
                <SurfaceViewSwitch<View> compact view={view} onChange={setView} views={VIEWS} />
              </header>
              <div ref={pageRef} className="hw-library-page">
                {view === "list" ? (
                  <LibraryList place={place} onOpen={go} />
                ) : place && key ? (
                  <ClassShelf folderId={place.nodeId} workspaceId={CLASSES[key].workspaceId} name={place.name} identity={classWorkspaceIdentity(place, book)} providerClassId={CLASSES[key].providerClassId} now={STORY.evening} onOpen={go} onMenu={noop} />
                ) : (
                  <LibraryShelf nodes={world.places} now={STORY.evening} onOpen={go} onMenu={noop} />
                )}
              </div>
              {open || unit ? (
                <div className="hw-opened">
                  <button type="button" className="hw-back" onClick={shut}>
                    <Icon name="chevronLeft" size={15} />
                    {place?.name ?? "Library"}
                  </button>
                  {open ? <InlineStudio key={open._id} work={open} instanceKey={`how-library-${open._id}`} label="Library" className="sp-studio" onClose={shut} /> : <WorkRoom key={unit} unitId={unit!} at="library" />}
                </div>
              ) : null}
            </div>
          </Window>
          {layer}
        </div>
      </div>
    </section>
  );
}
