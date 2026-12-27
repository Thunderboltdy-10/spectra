"use client";

import "../../../../styles/spectra-landing.css";
import "../../../../styles/spectra-landing-work.css";
import "../../../../styles/spectra-landing-work-outside.css";
import "../../../../styles/spectra-landing-how.css";
import "../../../../styles/spectra-landing-chats.css";
import "../../../../styles/spectra-landing-desktop.css";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ShowcaseProvider } from "@/features/spectra/showcase/showcase-provider";
import { LaterScene, later, useWarm } from "../../kit/later";
import { WorldContext } from "../../kit/world-context";
import { LightField } from "../../spectra/light/light-field";
import { Start, type Paper } from "../ending";
import { Header } from "../header";
import { HowWorld, howShowcase } from "../how-it-works/how-world";
import { tone } from "../how-it-works/thought";
import { outsideFonts } from "../outside/fonts";
import type { Os } from "../outside/os";
import { toDownload } from "./download";
import { Hero } from "./hero";
import { WhichContext } from "./which";

/*
 * Spectra for desktop. The page is shown on the computer they have: the same
 * file in Word and in Spectra, a folder that comes over whole, Spectra over
 * whatever is open, OneNote, and what their own files become. That is where it
 * is downloaded, for either computer.
 */

const SCENES = [
  later(() => import("./folder").then((module) => ({ default: module.Folder })), 860),
  later(() => import("./over").then((module) => ({ default: module.Over })), 1200),
  later(() => import("./notebook").then((module) => ({ default: module.Notebook })), 900),
];
const GET = later(() => import("./get").then((module) => ({ default: module.Get })), 1100);
const ALL = [...SCENES, GET];
const PAPERS: [Paper, Paper, Paper] = [
  { title: "Yeast lab report", lines: ["The yeast made the most carbon dioxide at 35 °C.", "At 15 °C it made only 4.2 cm³."] },
  { title: "Yeast lab method", lines: ["Mix 5 g of dried yeast with 100 ml of warm water.", "Pour 20 ml into each of five tubes."] },
  { title: "Four stages", lines: ["Glycolysis", "Link reaction", "Krebs cycle", "Electron transport"] },
];

export function DesktopPage({ here, away: phone }: { here: Os; away: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const lightRef = useRef<HTMLDivElement>(null);
  const [world] = useState(() => new HowWorld());
  const showcase = useMemo(() => howShowcase(world), [world]);
  const [work, setWork] = useState("Yeast lab report");
  const [os, setOs] = useState<Os>(here);
  const [away, setAway] = useState(phone);
  useWarm(ALL);

  const [getting, setGetting] = useState(false);
  const ready = useCallback(() => setGetting(true), []);
  // It can be gone to from the top, so it is put in while they look at the top.
  useEffect(() => {
    const timer = window.setTimeout(ready, 4500);
    return () => window.clearTimeout(timer);
  }, [ready]);
  // An iPad says it is a Mac.
  useEffect(() => {
    if (here !== "windows" && navigator.maxTouchPoints > 1 && window.matchMedia("(pointer: coarse)").matches) setAway(true);
    if (window.location.hash === "#download") void toDownload(ready);
  }, [here, ready]);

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
    <div ref={rootRef} className={`sp-root wk-root hw-root dk-root ${outsideFonts}`} style={{ "--wk-a": "#5a8fd8", "--wk-b": "#f0a07c" } as CSSProperties}>
      <div ref={lightRef} className="wk-light" aria-hidden />
      <LightField />
      <Header at="Desktop app" />
      <main className="sp-main hw-main" onWheelCapture={(event) => event.stopPropagation()}>
        <ShowcaseProvider world={showcase}>
          <WorldContext.Provider value={world}>
            <WhichContext.Provider value={{ os, away, choose: setOs, ready }}>
              <Hero />
              {SCENES.map((scene, index) => <LaterScene key={index} scene={scene} />)}
              <div id="download"><LaterScene scene={GET} now={getting} /></div>
            </WhichContext.Provider>
          </WorldContext.Provider>
        </ShowcaseProvider>
        <div {...tone("#4f9fe6", "#ff9a6b")}>
          <Start name={work.trim() || "Your work"} typed={work} papers={PAPERS} onName={setWork} />
        </div>
      </main>
    </div>
  );
}
