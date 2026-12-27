"use client";

import "../../../../styles/spectra-landing.css";
import "../../../../styles/spectra-landing-work.css";
import "../../../../styles/spectra-landing-how.css";
import "../../../../styles/spectra-landing-chats.css";
import "../../../../styles/spectra-landing-desktop.css";
import "../../../../styles/spectra-landing-connectors.css";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { ShowcaseProvider } from "@/features/spectra/showcase/showcase-provider";
import { LaterScene, later, useWarm } from "../../kit/later";
import { WorldContext } from "../../kit/world-context";
import { LightField } from "../../spectra/light/light-field";
import { Start, type Paper } from "../ending";
import { Header } from "../header";
import { howShowcase } from "../how-it-works/how-world";
import { Thought, tone } from "../how-it-works/thought";
import { Hero } from "./hero";
import { ConnectedWorld } from "./own";
import { jump } from "./travel";

/*
 * Everything Spectra works with: the app's own map of it, and for each one on
 * the map a part of the page with what it brings.
 */

const SCENES = [
  { id: "google", ...later(() => import("./google").then((module) => ({ default: module.Google })), 958) },
  { id: "microsoft", ...later(() => import("./microsoft").then((module) => ({ default: module.Microsoft })), 872) },
  { id: "notion", ...later(() => import("./notion").then((module) => ({ default: module.Notion })), 876) },
  { id: "managebac", ...later(() => import("./managebac").then((module) => ({ default: module.ManageBac })), 855) },
  { id: "computer", ...later(() => import("./computer").then((module) => ({ default: module.Computer })), 1059) },
];
const PAPERS: [Paper, Paper, Paper] = [
  { title: "Yeast lab report", lines: ["The yeast made the most carbon dioxide at 35 °C.", "At 15 °C it made only 4.2 cm³."] },
  { title: "Yeast lab method", lines: ["Mix 5 g of dried yeast with 100 ml of warm water.", "Pour 20 ml into each of five tubes."] },
  { title: "Four stages", lines: ["Glycolysis", "Link reaction", "Krebs cycle", "Electron transport"] },
];

/** A part of the page, which can be gone to before it is in. */
function Place({ scene }: { scene: (typeof SCENES)[number] }) {
  return <div data-place={scene.id}><LaterScene scene={scene} /></div>;
}

export function ConnectorsPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const lightRef = useRef<HTMLDivElement>(null);
  const [world] = useState(() => new ConnectedWorld());
  const showcase = useMemo(() => howShowcase(world), [world]);
  const [work, setWork] = useState("Yeast lab report");
  useWarm(SCENES);

  // Come to by its address, a part of the page is gone to at once, and again as those over it take their room.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!SCENES.some((scene) => scene.id === id)) return;
    const timers = [60, 500, 1200].map((ms) => window.setTimeout(() => jump(id), ms));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);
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
    <div ref={rootRef} className="sp-root wk-root hw-root cn-root" style={{ "--wk-a": "#4f9fe6", "--wk-b": "#48c997" } as CSSProperties}>
      <div ref={lightRef} className="wk-light" aria-hidden />
      <LightField />
      <Header at="Connectors" />
      <main className="sp-main hw-main" onWheelCapture={(event) => event.stopPropagation()}>
        <ShowcaseProvider world={showcase}>
          <WorldContext.Provider value={world}>
            <Hero />
            {SCENES.map((scene) => <Place key={scene.id} scene={scene} />)}
          </WorldContext.Provider>
        </ShowcaseProvider>
        <section className="hw-scene cn-chats" data-lay="middle" {...tone("#48c997", "#f08a62")} aria-labelledby="cn-chats">
          <Thought id="cn-chats" text="Already use ChatGPT or Claude?">Your Spectra works from there too.</Thought>
          <p className="cn-more"><Link href="/landing/work/chatgpt-and-claude" className="wk-button">See how</Link></p>
        </section>
        <div {...tone("#4f9fe6", "#ff9a6b")}>
          <Start name={work.trim() || "Your work"} typed={work} papers={PAPERS} onName={setWork} />
        </div>
      </main>
    </div>
  );
}
