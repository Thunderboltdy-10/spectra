"use client";

import "../../../../styles/spectra-landing.css";
import "../../../../styles/spectra-landing-work.css";
import "../../../../styles/spectra-landing-work-outside.css";
import "../../../../styles/spectra-landing-how.css";
import "../../../../styles/spectra-landing-chats.css";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ShowcaseProvider, fn } from "@/features/spectra/showcase/showcase-provider";
import { LaterScene, later, useWarm } from "../../kit/later";
import { WorldContext } from "../../kit/world-context";
import { LightField } from "../../spectra/light/light-field";
import { Start, type Paper } from "../ending";
import { Header } from "../header";
import { HowWorld, howShowcase } from "../how-it-works/how-world";
import { tone } from "../how-it-works/thought";
import { outsideFonts } from "../outside/fonts";
import { Hero } from "./hero";

/*
 * Spectra for someone who already uses ChatGPT or Claude: it opens inside
 * them, knows their classes, is the same everywhere, keeps what is made, and
 * is added once.
 */

const SCENES = [
  later(() => import("./asks").then((module) => ({ default: module.Asks })), 1000),
  later(() => import("./same").then((module) => ({ default: module.Same })), 1000),
  later(() => import("./kept").then((module) => ({ default: module.Kept })), 1000),
  later(() => import("./connect").then((module) => ({ default: module.Connect })), 900),
];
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
  useWarm(SCENES);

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
  }, []);

  return (
    <div ref={rootRef} className={`sp-root wk-root hw-root ${outsideFonts}`} style={{ "--wk-a": "#48b08c", "--wk-b": "#e58a5c" } as CSSProperties}>
      <div ref={lightRef} className="wk-light" aria-hidden />
      <LightField />
      <Header at="I already use ChatGPT or Claude" />
      <main className="sp-main hw-main" onWheelCapture={(event) => event.stopPropagation()}>
        <ShowcaseProvider world={showcase}>
          <WorldContext.Provider value={world}>
            <Hero />
            {SCENES.map((scene, index) => <LaterScene key={index} scene={scene} />)}
          </WorldContext.Provider>
        </ShowcaseProvider>
        <div {...tone("#4f9fe6", "#ff9a6b")}>
          <Start name={work.trim() || "Your work"} typed={work} papers={PAPERS} onName={setWork} />
        </div>
      </main>
    </div>
  );
}
