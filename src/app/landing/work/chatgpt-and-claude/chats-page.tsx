"use client";

import "../../../../styles/spectra-landing.css";
import "../../../../styles/spectra-landing-work.css";
import "../../../../styles/spectra-landing-work-outside.css";
import "../../../../styles/spectra-landing-how.css";
import "../../../../styles/spectra-landing-chats.css";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { ShowcaseProvider, fn } from "@/features/spectra/showcase/showcase-provider";
import { LaterScene, later, useWarm } from "../../kit/later";
import { WorldContext } from "../../kit/world-context";
import { LightField } from "../../spectra/light/light-field";
import { Start, type Paper } from "../ending";
import { Header } from "../header";
import { HowWorld, howShowcase } from "../how-it-works/how-world";
import { tone } from "../how-it-works/thought";
import { outsideFonts } from "../outside/fonts";
import { raise } from "./carry";
import type { AppId } from "./chat";
import { ChosenContext } from "./chosen";
import { Hero } from "./hero";

/*
 * Spectra for someone who already uses ChatGPT or Claude. They say which, and
 * the page is shown in that one: it opens inside it, knows their classes,
 * goes on in Spectra and is kept. At the end the other one is there to be
 * taken, and it all plays again in it. How to add it is told for both.
 */

const SCENES = [
  later(() => import("./asks").then((module) => ({ default: module.Asks })), 1000),
  later(() => import("./carry-on").then((module) => ({ default: module.CarryOn })), 1000),
  later(() => import("./kept").then((module) => ({ default: module.Kept })), 1000),
  later(() => import("./again").then((module) => ({ default: module.Again })), 900),
];
const ADDING = [
  later(() => import("./connect").then((module) => ({ default: module.Connect })), 900),
];
const ALL = [...SCENES, ...ADDING];
const PAPERS: [Paper, Paper, Paper] = [
  { title: "Cell respiration notes", lines: ["Respiration releases energy from glucose as ATP.", "It happens in every living cell, all the time."] },
  { title: "Yeast lab report", lines: ["The yeast made the most carbon dioxide at 35 °C.", "At 15 °C it made only 4.2 cm³."] },
  { title: "Four stages", lines: ["Glycolysis", "Link reaction", "Krebs cycle", "Electron transport"] },
];

export function ChatsPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const lightRef = useRef<HTMLDivElement>(null);
  const [world] = useState(() => new HowWorld());
  const showcase = useMemo(() => {
    const base = howShowcase(world);
    // Nothing has come over from another AI yet.
    return { ...base, queries: { ...base.queries, [fn("spectraMemory", "passports")]: () => ({ passports: [], apps: null }) } };
  }, [world]);
  const [work, setWork] = useState("Biology test");
  const [app, setApp] = useState<AppId>("chatgpt");
  const [seen, setSeen] = useState<AppId[]>([]);
  const raising = useRef(false);
  useWarm(ALL);

  const again = async (next: AppId, from: HTMLElement) => {
    const top = rootRef.current?.querySelector(".ca-top")?.getBoundingClientRect();
    const main = rootRef.current?.querySelector("main");
    if (raising.current || !top || !main) return;
    raising.current = true;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const gone = calm ? null : main.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: "ease", fill: "forwards" });
    // Up to where the window at the top is once the page is there itself.
    const lower = calm ? null : await raise(from, { left: top.left, top: top.top + window.scrollY, width: top.width }, 1150);
    flushSync(() => {
      setSeen((was) => [...new Set([...was, app])]);
      setApp(next);
    });
    window.scrollTo({ top: 0, behavior: "instant" });
    gone?.cancel();
    await new Promise((done) => setTimeout(done, 160));
    await lower?.();
    raising.current = false;
  };

  // The paper takes the colours of the scene being read.
  useEffect(() => {
    const root = rootRef.current;
    const light = lightRef.current;
    if (!root || !light) return;
    const look = () => {
      const middle = window.innerHeight * 0.55;
      const here = [...root.querySelectorAll<HTMLElement>("[data-tone]")].filter((node) => node.getBoundingClientRect().top <= middle).at(-1);
      const [a, b] = here?.dataset.tone?.split(" ") ?? [];
      if (!a || !b || light.dataset.at === here?.dataset.tone) return;
      light.dataset.at = here?.dataset.tone;
      light.style.setProperty("--wk-a", a);
      light.style.setProperty("--wk-b", b);
    };
    look();
    window.addEventListener("scroll", look, { passive: true });
    return () => window.removeEventListener("scroll", look);
  }, [app]);

  return (
    <div ref={rootRef} className={`sp-root wk-root hw-root ${outsideFonts}`} style={{ "--wk-a": "#48b08c", "--wk-b": "#e58a5c" } as CSSProperties}>
      <div ref={lightRef} className="wk-light" aria-hidden />
      <LightField />
      <Header at="I already use ChatGPT or Claude" />
      <main className="sp-main hw-main" onWheelCapture={(event) => event.stopPropagation()}>
        <ShowcaseProvider world={showcase}>
          <WorldContext.Provider value={world}>
            <ChosenContext.Provider value={{ app, seen, choose: setApp, again: (next, from) => void again(next, from) }}>
              <Hero />
              {SCENES.map((scene, index) => <LaterScene key={`${app}-${index}`} scene={scene} />)}
              {ADDING.map((scene, index) => <LaterScene key={index} scene={scene} />)}
            </ChosenContext.Provider>
          </WorldContext.Provider>
        </ShowcaseProvider>
        <div {...tone("#4f9fe6", "#ff9a6b")}>
          <Start name={work.trim() || "Your work"} typed={work} papers={PAPERS} onName={setWork} />
        </div>
      </main>
    </div>
  );
}
