"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import dynamic from "next/dynamic";
import { LibraryShelf } from "@/features/spectra/organization/library-shelf";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { fn } from "@/features/spectra/showcase/showcase-provider";
import { useWorld } from "../../kit/world-context";
import { useHands } from "../../spectra/hands";
import { flash, shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import { STORY, TODAY } from "../../world/story";
import { WORKS } from "../../world/works";
import { Choice } from "../choice";
import { CalendarApplication } from "../how-it-works/calendar";
import { YOU, type HowWorld } from "../how-it-works/how-world";
import { LAB_METHOD } from "../how-it-works/how-works";
import { useTheirs } from "../how-it-works/theirs";
import { tone } from "../how-it-works/thought";
import { Connected } from "./beside-world";
import { AppIcon, type IconOf } from "./icons";
import { useLines } from "./lines";
import { EVENTS, Outside, type Provider } from "./outside";
import { ARRIVES, Post } from "./post";
import { OPTIONS, useWhich } from "./which";

/*
 * Spectra in the middle, the apps they use round it, and what is in each of
 * them coming into the page of Spectra it belongs on. What is done there goes
 * back the same way. Pressing an app shows what comes from it.
 */

const TasksApplication = dynamic(() => import("@/features/spectra/calendar/ui/tasks-application").then((module) => module.TasksApplication), { ssr: false, loading: () => <div className="sp-calendar-ghost" /> });

const MailApplication = dynamic(() => import("@/features/spectra/mail/ui/mail-application").then((module) => module.MailApplication), { ssr: false, loading: () => <div className="sp-calendar-ghost" /> });

type Page = "calendar" | "tasks" | "library" | "mail";
type AppId = "managebac" | "calendar" | "tasks" | "files" | "notion" | "mail";
type App = { id: AppId; icon: IconOf; name: string; hue: string };
const APPS: Record<Provider, App[]> = {
  google: [
    { id: "calendar", icon: "googleCalendar", name: "Calendar", hue: "#4285f4" },
    { id: "files", icon: "drive", name: "Drive", hue: "#34a853" },
    { id: "tasks", icon: "googleTasks", name: "Tasks", hue: "#2684fc" },
    { id: "managebac", icon: "managebac", name: "ManageBac", hue: "#f08a62" },
    { id: "notion", icon: "notion", name: "Notion", hue: "#4b4a48" },
    { id: "mail", icon: "gmail", name: "Gmail", hue: "#ea4335" },
  ],
  microsoft: [
    { id: "calendar", icon: "outlook", name: "Outlook calendar", hue: "#1a86d9" },
    { id: "files", icon: "onedrive", name: "OneDrive", hue: "#28a8ea" },
    { id: "tasks", icon: "todo", name: "To Do", hue: "#3f7fe8" },
    { id: "managebac", icon: "managebac", name: "ManageBac", hue: "#f08a62" },
    { id: "notion", icon: "notion", name: "Notion", hue: "#4b4a48" },
    { id: "mail", icon: "outlook", name: "Outlook mail", hue: "#1a86d9" },
  ],
};
const HUES: Record<Provider, [string, string]> = { google: ["#4f9fe6", "#48c997"], microsoft: ["#4f9fe6", "#9176e8"] };
/** The kinds of file that come out of it. */
const RIDERS: Record<Provider, IconOf[]> = { google: ["googleDocs", "googleSheets", "googleSlides"], microsoft: ["word", "excel", "powerpoint"] };
const NOTE = "Unit 2 notes: Weimar to the Third Reich";
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const noop = () => undefined;

export function Hero() {
  const ref = useRef<HTMLElement>(null);
  const { of, choose } = useWhich();
  return (
    <section ref={ref} className="ca-hero cn-hero" {...tone(...HUES[of])}>
      <h1>
        {"Everything you already use, in Spectra.".split(" ").map((word, index) => (
          <span key={index} style={{ "--i": index, "--hue": index < 4 ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>
            {word}{" "}
          </span>
        ))}
      </h1>
      <p>Connect an app once. From then on, what you change in one is changed in the other.</p>
      <Choice label="I use" of={OPTIONS} at={of} onPick={choose} className="ca-hero-choice" />
      <Round key={of} of={of} scene={ref} />
    </section>
  );
}

function Round({ of, scene }: { of: Provider; scene: RefObject<HTMLElement | null> }) {
  const world = useWorld() as HowWorld;
  const stageRef = useRef<HTMLDivElement>(null);
  const [outside] = useState(() => new Outside(of));
  const [post] = useState(() => new Post(of));
  /** The email in hand is a new one each time round. */
  const [letter, setLetter] = useState(0);
  const also = useMemo(() => {
    const files = [LAB_METHOD._id, WORKS.sheet._id, WORKS.deck._id, "work-ib-notes"];
    const rows = () => world.rows().filter((row) => files.includes(row.sourceId ?? "")).map((row, index) => ({ ...row, updatedAt: STORY.evening - (index + 1) * 1_500_000, activityAt: STORY.evening - (index + 1) * 1_500_000, source: { ...row.source!, nativeFormat: of === "microsoft" ? OFFICE[row.source!.blueprintKey ?? ""] : undefined } }) as TreeNode);
    return {
      on: post.on,
      mutations: post.mutations,
      queries: {
        ...post.queries,
        [fn("orgTree", "quickViewPage")]: () => ({ page: rows(), isDone: true, continueCursor: "end" }),
        [fn("school", "tasks")]: () => ({ tasks: [] }),
        [fn("workUnits", "list")]: () => [],
      },
    };
  }, [of, post, world]);
  const [page, setPage] = useState<Page>("calendar");
  const [at, setAt] = useState<AppId>("managebac");
  /** The pages behind the first are put in once it has been seen. */
  const [ready, setReady] = useState(false);
  const { drawn, send } = useLines(stageRef);
  const { layer, hand } = useHands();
  const theirs = useTheirs();
  const next = useRef<AppId | null>(null);
  const skip = useRef<(() => void) | null>(null);
  const apps = APPS[of];

  useEffect(() => post.answer(), [post]);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 1200);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    const hub = stageRef.current?.querySelector("[data-hub]");
    if (hub) shine("cn-top", { el: hub, at: [0.5, 0.5], rx: 780, ry: 420, strength: 0.4, hues: of === "google" ? [2.8, 4.4] : [3.8, 5.4], flow: 0.5, ease: 1200 });
  }, [of]);

  const all = (selector: string) => [...(stageRef.current?.querySelectorAll<HTMLElement>(selector) ?? [])];
  const mine = (block: HTMLElement) => EVENTS.some(({ title }) => block.title.includes(title));
  const blocks = (own: boolean) => all(".cn-hub-page[data-page='calendar'] button[title]").filter((block) => block.classList.contains("spectra-calendar-block") && mine(block) === own);
  const cards = (own: boolean) => all(".cn-hub-page[data-page='library'] [data-shelf-item]").filter((card) => Boolean(card.textContent?.includes(NOTE)) === own);
  const tasks = () => all(".cn-hub-page[data-page='tasks'] [data-task-row]");

  /** Puts out of sight what is still to come. */
  const hold = (nodes: HTMLElement[], hidden: boolean) => {
    for (const node of nodes) node.toggleAttribute("data-cn-coming", hidden);
  };
  /** What was sent comes up where it belongs, one after another. */
  const land = (nodes: HTMLElement[], gap: number) => {
    nodes.forEach((node, index) => {
      node.removeAttribute("data-cn-coming");
      node.animate(
        [
          { opacity: 0, scale: 0.72, translate: "0 10px" },
          { opacity: 1, scale: 1.05, translate: "0 0", offset: 0.6 },
          { opacity: 1, scale: 1, translate: "0 0" },
        ],
        { duration: 460, delay: index * gap, fill: "backwards", easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
      );
    });
  };
  /** An app takes something, or gives it: its tile gives a little. */
  const nudge = (id: AppId) =>
    all(`[data-app="${id}"] [data-tile]`)[0]?.animate([{ scale: 1 }, { scale: 1.14, offset: 0.35 }, { scale: 1 }], { duration: 480, easing: "cubic-bezier(0.3, 0.9, 0.3, 1)" });
  const found = async (find: () => HTMLElement[], { wait, signal }: Beat) => {
    for (let tries = 0; tries < 60 && !signal.aborted; tries += 1) {
      const nodes = find();
      if (nodes.length) return nodes;
      await wait(60);
    }
    return [];
  };
  const rest = ({ wait }: Beat, ms: number) => Promise.race([wait(ms), new Promise<void>((resolve) => (skip.current = resolve))]);
  const give = async (id: AppId) => {
    void nudge(id);
    await send(id, { riders: all(`[data-rider="${id}"]`) });
  };

  const press = async (node: HTMLElement | null | undefined, beat: Beat) => {
    if (!node || theirs.now() || beat.signal.aborted) return;
    const you = hand(YOU, beat.signal);
    await you.show(node, [0.5, 0.6]);
    await you.press();
    node.click();
    void you.hide().then(() => you.remove());
  };

  const show: Record<AppId, (beat: Beat) => Promise<void>> = {
    managebac: async (beat) => {
      setPage("calendar");
      const lessons = await found(() => blocks(false), beat);
      hold(lessons, true);
      hold(blocks(true), true);
      await give("managebac");
      const across = (node: HTMLElement) => node.getBoundingClientRect().left;
      land(lessons.sort((a, b) => across(a) - across(b)), 24);
      await rest(beat, 1900);
    },
    calendar: async (beat) => {
      setPage("calendar");
      hold(await found(() => blocks(true), beat), true);
      await give("calendar");
      const events = blocks(true);
      land(events, 110);
      events.forEach((el, index) => window.setTimeout(() => flash({ el, rx: 130, ry: 80, strength: 0.5, hues: [3.6, 4.4], hold: 320 }), index * 110 + 200));
      await rest(beat, 2300);
    },
    tasks: async (beat) => {
      outside.tick("yeast", false);
      setPage("tasks");
      const rows = await found(tasks, beat);
      hold(rows, true);
      await give("tasks");
      land(rows, 70);
      await beat.wait(1000);
      const row = tasks().find((each) => each.textContent?.includes("Buy yeast"));
      const box = row?.querySelector<HTMLElement>("button");
      if (box && !theirs.now() && !beat.signal.aborted) {
        const you = hand(YOU, beat.signal);
        await you.show(box, [0.6, 0.6]);
        await you.press();
        outside.tick("yeast", true);
        void you.hide().then(() => you.remove());
        await send("tasks", { back: true });
        void nudge("tasks");
      }
      await rest(beat, 1500);
    },
    files: async (beat) => {
      setPage("library");
      const files = await found(() => cards(false), beat);
      hold(files, true);
      hold(cards(true), true);
      await give("files");
      land(files, 130);
      await rest(beat, 2100);
    },
    notion: async (beat) => {
      setPage("library");
      hold(await found(() => cards(true), beat), true);
      await give("notion");
      land(cards(true), 0);
      await rest(beat, 2200);
    },
    mail: async (beat) => {
      post.again();
      setLetter((was) => was + 1);
      setPage("mail");
      await beat.wait(260);
      if (of === "microsoft") {
        await found(() => all(".cn-hub-page[data-page='mail'] .mail-row"), beat);
        await beat.wait(300);
        await give("mail");
        post.arrive({ ...ARRIVES, at: Date.now() });
        const row = (await found(() => all(".cn-hub-page[data-page='mail'] .mail-row").filter((each) => each.textContent?.includes(ARRIVES.subject)), beat))[0];
        if (row) flash({ el: row, rx: 220, ry: 80, strength: 0.6, hues: [3.6, 4.6], hold: 500 });
        await beat.wait(500);
        await press(row?.querySelector<HTMLElement>(".mail-row-hit"), beat);
        return rest(beat, 2200);
      }
      const row = (await found(() => all(".cn-hub-page[data-page='mail'] .mail-row-hit"), beat))[0];
      row?.click();
      await found(() => all(".cn-hub-page[data-page='mail'] .mail-body .ProseMirror"), beat);
      await rest(beat, 900);
      await press(all(".cn-hub-page[data-page='mail'] .mail-send button")[0], beat);
      await send("mail", { back: true, riders: all('[data-rider="mail"]') });
      void nudge("mail");
      await rest(beat, 900);
    },
  };
  const ORDER: AppId[] = ["managebac", "calendar", "tasks", "files", "notion", "mail"];

  useLoop(scene, {
    threshold: 0.2,
    open: async ({ still, wait }) => {
      for (let tries = 0; tries < 60 && !all(".spectra-calendar-block").length; tries += 1) await wait(60);
      all(".cn-hub-page[data-page='calendar'] .spectra-calendar-scroll")[0]?.scrollTo({ top: 60 * 10.1 });
      if (!still) await wait(100);
    },
    round: async (beat) => {
      for (let index = 0; index < ORDER.length && !beat.signal.aborted; index += 1) {
        await theirs.done(beat);
        if (next.current) {
          index = ORDER.indexOf(next.current);
          next.current = null;
        }
        const id = ORDER[index]!;
        setAt(id);
        await show[id](beat);
      }
    },
  });

  const pick = (id: AppId) => {
    theirs.back();
    setAt(id);
    if (calm()) return setPage(id === "tasks" || id === "mail" ? id : id === "files" || id === "notion" ? "library" : "calendar");
    next.current = id;
    skip.current?.();
  };

  return (
    <div ref={stageRef} className="ca-top cn-top" data-at={at}>
      {drawn}
      {RIDERS[of].map((icon) => <span key={icon} className="cn-rider" data-rider="files" aria-hidden><AppIcon of={icon} size={30} /></span>)}
      <span className="cn-rider" data-rider="mail" aria-hidden><AppIcon of={of === "google" ? "gmail" : "outlook"} size={26} /></span>
      {[apps.slice(0, 3), apps.slice(3)].map((side, index) => (
        <div key={index} className="cn-apps" data-side={index ? "right" : "left"}>
          {side.map((app) => (
            <button key={app.id} type="button" className="cn-app" data-app={app.id} aria-pressed={at === app.id} style={{ "--app": app.hue } as CSSProperties} onClick={() => pick(app.id)}>
              <span data-tile="" className="cn-tile"><AppIcon of={app.icon} size={46} /></span>
              <b>{app.name}</b>
            </button>
          ))}
        </div>
      ))}
      <div className="cn-hub" data-hub="" {...theirs.on} onClickCapture={(event) => (event.target as HTMLElement).closest("a[href]") && event.preventDefault()}>
        <Connected outside={outside} also={also}>
          <Window at="calendar" width={1000} height={650} shortest={520} label="Spectra">
            <div className="cn-hub-page sp-calendar" data-page="calendar" data-open={page === "calendar" || undefined} inert={page !== "calendar"}>
              <CalendarApplication startAt={TODAY} still />
            </div>
            {ready ? (
              <>
                <div className="cn-hub-page" data-page="tasks" data-open={page === "tasks" || undefined} inert={page !== "tasks"}><TasksApplication /></div>
                <div className="cn-hub-page" data-page="mail" data-open={page === "mail" || undefined} inert={page !== "mail"}><MailApplication key={letter} /></div>
                <div className="cn-hub-page cn-hub-library" data-page="library" data-open={page === "library" || undefined} inert={page !== "library"}>
                  <h3>Library</h3>
                  <LibraryShelf nodes={NO_PLACES} now={STORY.evening} onOpen={noop} onMenu={noop} />
                </div>
              </>
            ) : null}
          </Window>
        </Connected>
      </div>
      {layer}
    </div>
  );
}

const NO_PLACES: TreeNode[] = [];
const OFFICE: Record<string, string | undefined> = { document: "docx", sheets: "xlsx", presentation: "pptx" };
