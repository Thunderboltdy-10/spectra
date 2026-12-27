"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { ClassShelf, classWorkspaceIdentity } from "@/features/spectra/organization/class-shelf";
import { LibraryShelf } from "@/features/spectra/organization/library-shelf";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { useClassBook } from "@/features/spectra/school/use-class-book";
import { fn } from "@/features/spectra/showcase/showcase-provider";
import { useWorld } from "../../kit/world-context";
import { useHands } from "../../spectra/hands";
import { flash, shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled, Window } from "../../spectra/window";
import { DEADLINES, schoolTask, type WireItem } from "../../world/school";
import { STORY, dayAt } from "../../world/story";
import { CLASSES, type ClassKey } from "../../world/works";
import { SUBJECTS } from "../film/subjects";
import { YOU, type HowWorld } from "../how-it-works/how-world";
import { LAB_DUE } from "../how-it-works/how-works";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { ManageBac, type Task } from "../outside/managebac";
import { Connected } from "./beside-world";
import { Outside } from "./outside";

/*
 * ManageBac, which their school connects. Each class is a place in the Library
 * without anyone making it, and a task a teacher sets is in its class at once.
 */

const BIOLOGY = SUBJECTS.find(({ id }) => id === "biology")!;
const NEW: WireItem = { ...DEADLINES.biologyTest, id: "cn-lab", title: "Yeast lab report", startAt: dayAt(LAB_DUE, 8), endAt: dayAt(LAB_DUE, 8), source: { provider: "managebac", recordId: "cn-lab-record", state: { kind: "available" } } };
const SET: WireItem[] = [DEADLINES.problemSet, DEADLINES.biologyTest, NEW, DEADLINES.essay].sort((a, b) => a.startAt! - b.startAt!);
const classOf = ({ classId }: WireItem) => (Object.keys(CLASSES) as ClassKey[]).find((key) => CLASSES[key].providerClassId === classId)!;
const noop = () => undefined;

const onManageBac = (item: WireItem): { day: string; id: string; task: Task } => {
  const words = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", options).format(item.startAt!);
  const test = item === DEADLINES.biologyTest;
  return {
    day: words({ weekday: "long", month: "short", day: "numeric" }),
    id: item.id,
    task: {
      title: item.title,
      when: words({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
      of: `IB DP ${CLASSES[classOf(item)].title} (DP 1)`,
      tags: test ? ["SL", "Test"] : item === NEW ? ["SL", "Summative"] : ["Formative"],
      hue: test ? "amber" : item === NEW ? "red" : "navy",
    },
  };
};

/** What the school has set so far. */
class SetTasks {
  items = SET.filter((item) => item !== NEW);
  private listeners = new Set<() => void>();
  on = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  put(all: boolean) {
    this.items = all ? SET : SET.filter((item) => item !== NEW);
    for (const listener of [...this.listeners]) listener();
  }
  queries = {
    // Only what the school brings is on this Library.
    [fn("workUnits", "list")]: () => [],
    [fn("school", "tasks")]: ({ providerClassId }: Record<string, unknown>) => ({ tasks: this.items.filter(({ classId }) => typeof providerClassId !== "string" || classId === providerClassId).map(schoolTask) }),
  };
  mutations = {};
}

export function School() {
  return (
    <section className="hw-scene" data-lay="top" {...tone("#f08a62", "#6f8bea")} aria-labelledby="cn-school">
      <div className="hw-copy">
        <Thought id="cn-school" text="ManageBac, already in.">Your school connects it. Your classes, your lessons and what is due come by themselves.</Thought>
      </div>
      <Both />
    </section>
  );
}

function Both() {
  const world = useWorld() as HowWorld;
  const stageRef = useRef<HTMLDivElement>(null);
  const [outside] = useState(() => new Outside("google"));
  const [school] = useState(() => new SetTasks());
  const [all, setAll] = useState(false);
  const [place, setPlace] = useState<TreeNode | null>(null);
  const theirs = useTheirs();
  const { layer, hand } = useHands();

  useEffect(() => {
    if (stageRef.current) shine("cn-school", { el: stageRef.current, at: [0.5, 0.5], rx: 780, ry: 420, strength: 0.4, hues: [0.8, 1.8], flow: 0.4, ease: 1200 });
  }, []);

  const find = (selector: string) => [...(stageRef.current?.querySelectorAll<HTMLElement>(selector) ?? [])];
  const tiles = () => find(".cn-school-spectra [data-workspace-tile]");
  const dueIn = () => find(".cn-school-spectra .class-due > li").find((row) => row.textContent?.includes(NEW.title));
  const found = async <T,>(look: () => T | undefined, { wait, signal }: Beat) => {
    for (let tries = 0; tries < 50 && !signal.aborted; tries += 1) {
      const node = look();
      if (node) return node;
      await wait(60);
    }
  };
  const rise = (node: HTMLElement, delay = 0) =>
    node.animate([{ opacity: 0, scale: 0.8, translate: "0 16px" }, { opacity: 1, scale: 1.03, translate: "0 0", offset: 0.65 }, { opacity: 1, scale: 1, translate: "0 0" }], { duration: 560, delay, fill: "backwards", easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  const set = (on: boolean) => {
    setAll(on);
    school.put(on);
  };

  useLoop(stageRef, {
    threshold: 0.35,
    open: ({ still }) => {
      if (!still) return;
      set(true);
      setPlace(world.places.find(({ name }) => name === CLASSES.biology.title) ?? null);
    },
    round: async (beat) => {
      const { wait, signal } = beat;
      const over = () => signal.aborted || theirs.now();
      await theirs.done(beat);
      if (signal.aborted) return;
      set(false);
      setPlace(null);
      await found(() => tiles()[0], beat);
      tiles().forEach((tile, index) => {
        rise(tile, index * 130);
        window.setTimeout(() => !signal.aborted && flash({ el: tile, rx: 170, ry: 120, strength: 0.5, hues: [0.6, 1.6], hold: 300 }), index * 130 + 180);
      });
      await wait(2100);
      if (over()) return;
      const biology = world.places.find(({ name }) => name === CLASSES.biology.title)!;
      const tile = tiles().find((each) => each.dataset.workspaceTile === biology.nodeId);
      if (tile) {
        const you = hand(YOU, signal);
        await you.show(tile, [0.5, 0.5]);
        await you.press();
        void you.hide().then(() => you.remove());
      }
      if (over()) return;
      setPlace(biology);
      await wait(1500);
      if (over()) return;
      set(true);
      await wait(30);
      const row = find(`.cn-school-mb [data-task="${NEW.id}"]`)[0];
      row?.animate([{ height: "0px", opacity: 0 }, { height: `${row.offsetHeight}px`, opacity: 1 }], { duration: 420, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
      if (row) flash({ el: row, rx: 320, ry: 80, strength: 0.6, hues: [0.6, 1.4], hold: 700 });
      const due = await found(dueIn, beat);
      if (due) {
        rise(due);
        flash({ el: due, rx: 280, ry: 80, strength: 0.7, hues: [0.6, 1.4], hold: 900 });
      }
      await wait(4200);
    },
  });

  return (
    <div ref={stageRef} className="hw-stage cn-cal cn-school" {...theirs.on} onClickCapture={(event) => (event.target as HTMLElement).closest("a[href]") && event.preventDefault()}>
      <div className="cn-school-mb">
        <Scaled width={1240} height={776} shortest={520} least={0.6}>
          <div className="cn-school-page"><ManageBac subject={BIOLOGY} name={NEW.title} days={(all ? SET : SET.filter((item) => item !== NEW)).map(onManageBac)} /></div>
        </Scaled>
      </div>
      <div className="cn-school-spectra">
        <Connected outside={outside} also={school}>
          <Window at="library" width={860} height={600} shortest={500} label="The Library in Spectra"><Shown place={place} onPlace={setPlace} /></Window>
        </Connected>
      </div>
      {layer}
    </div>
  );
}

function Shown({ place, onPlace }: { place: TreeNode | null; onPlace: (place: TreeNode | null) => void }) {
  const world = useWorld() as HowWorld;
  const book = useClassBook();
  const key = place && (Object.keys(CLASSES) as ClassKey[]).find((each) => CLASSES[each].title === place.name);
  return (
    <div className="hw-library">
      <header>
        {place ? <button type="button" className="hw-back" onClick={() => onPlace(null)}><Icon name="chevronLeft" size={15} />Library</button> : null}
        <h3>{place?.name ?? "Library"}</h3>
      </header>
      <div className="hw-library-page">
        {place && key ? (
          <ClassShelf folderId={place.nodeId} workspaceId={CLASSES[key].workspaceId} name={place.name} identity={classWorkspaceIdentity(place, book)} providerClassId={CLASSES[key].providerClassId} now={STORY.evening} onOpen={noop} onMenu={noop} />
        ) : (
          <LibraryShelf nodes={world.places} now={STORY.evening} onOpen={(node) => (node.kind === "workspace" ? onPlace(node) : undefined)} onMenu={noop} />
        )}
      </div>
    </div>
  );
}
