"use client";

import "../../../../styles/spectra-landing.css";
import "../../../../styles/spectra-landing-work.css";
import "../../../../styles/spectra-landing-how.css";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ShowcaseProvider } from "@/features/spectra/showcase/showcase-provider";
import { LaterScene, later, useWarm } from "../../kit/later";
import { WorldContext } from "../../kit/world-context";
import { LightField } from "../../spectra/light/light-field";
import { Start, type Paper } from "../ending";
import { Header } from "../header";
import { GuideProvider } from "./guide";
import { Hero } from "./hero";
import { HowWorld, howShowcase } from "./how-world";
import { tone } from "./thought";

/*
 * How Spectra works, one part after another: the island, how things are kept,
 * a piece of work, the Library, the artifacts, Home, the calendar, working
 * together and the agents. Each is the app's own component, going round by
 * itself and there to be used, read from a stand-in world held in memory.
 */

const SCENES = [
  later(() => import("./places").then((module) => ({ default: module.Places })), 900),
  later(() => import("./open-work").then((module) => ({ default: module.OpenWork })), 900),
  later(() => import("./library").then((module) => ({ default: module.Library })), 1000),
  later(() => import("./artifacts").then((module) => ({ default: module.Artifacts })), 900),
  later(() => import("./due").then((module) => ({ default: module.Due })), 1000),
  later(() => import("./plan").then((module) => ({ default: module.Plan })), 900),
  later(() => import("./together").then((module) => ({ default: module.Together })), 1000),
  later(() => import("./check").then((module) => ({ default: module.Check })), 900),
];
const PAPERS: [Paper, Paper, Paper] = [
  { title: "Cell respiration notes", lines: ["Respiration releases energy from glucose as ATP.", "It happens in every living cell, all the time."] },
  { title: "Yeast lab method", lines: ["Mix 5 g of dried yeast with 100 ml of warm water and 2 g of sugar.", "Put a balloon over each tube."] },
  { title: "Four stages", lines: ["Glycolysis", "Link reaction", "Krebs cycle", "Electron transport"] },
];

export function HowPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const lightRef = useRef<HTMLDivElement>(null);
  const [world] = useState(() => new HowWorld());
  const showcase = useMemo(() => howShowcase(world), [world]);
  const [work, setWork] = useState("Biology test");
  useWarm(SCENES);

  // The paper takes the colours of the scene being read. Only the paper: a colour
  // turning on the page itself would restyle every open editor on each frame.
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
    <div ref={rootRef} className="sp-root wk-root hw-root" style={{ "--wk-a": "#4f9fe6", "--wk-b": "#ff9a6b" } as CSSProperties}>
      <div ref={lightRef} className="wk-light" aria-hidden />
      <LightField />
      <Header at="How it works" />
      {/* The editors keep their own wheel; the page keeps scrolling under it. */}
      <main className="sp-main hw-main" onWheelCapture={(event) => event.stopPropagation()}>
        <ShowcaseProvider world={showcase}>
          <WorldContext.Provider value={world}>
            <GuideProvider>
              <Hero />
              {SCENES.map((scene, index) => (
                <LaterScene key={index} scene={scene} />
              ))}
            </GuideProvider>
          </WorldContext.Provider>
        </ShowcaseProvider>
        <div {...tone("#4f9fe6", "#ff9a6b")}>
          <Start name={work.trim() || "Your work"} typed={work} papers={PAPERS} onName={setWork} />
        </div>
      </main>
    </div>
  );
}
