"use client";

import "../../../../styles/spectra-landing.css";
import "../../../../styles/spectra-landing-work.css";
import "../../../../styles/spectra-landing-work-outside.css";
import "../../../../styles/spectra-landing-how.css";
import "../../../../styles/spectra-landing-chats.css";
import "../../../../styles/spectra-landing-desktop.css";
import "../../../../styles/spectra-landing-connectors.css";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ShowcaseProvider } from "@/features/spectra/showcase/showcase-provider";
import { LaterScene, later, useWarm } from "../../kit/later";
import { WorldContext } from "../../kit/world-context";
import { LightField } from "../../spectra/light/light-field";
import { Start, type Paper } from "../ending";
import { Header } from "../header";
import { HowWorld, howShowcase } from "../how-it-works/how-world";
import { tone } from "../how-it-works/thought";
import { outsideFonts } from "../outside/fonts";
import { Hero } from "./hero";
import type { Provider } from "./outside";
import { WhichContext } from "./which";

/*
 * Everything Spectra works with. The page is shown with the apps they use,
 * Google's or Microsoft's: files, calendar and tasks, mail, then Notion,
 * ManageBac and files brought in, and all of it connected at once.
 */

const SCENES = [
  later(() => import("./files").then((module) => ({ default: module.Files })), 900),
  later(() => import("./calendars").then((module) => ({ default: module.Calendars })), 960),
  later(() => import("./tasks").then((module) => ({ default: module.Tasks })), 860),
  later(() => import("./mail").then((module) => ({ default: module.Mail })), 980),
  later(() => import("./notion").then((module) => ({ default: module.Notion })), 940),
  later(() => import("./school").then((module) => ({ default: module.School })), 1000),
  later(() => import("./bring").then((module) => ({ default: module.Bring })), 900),
  later(() => import("./everything").then((module) => ({ default: module.Everything })), 900),
];
const PAPERS: [Paper, Paper, Paper] = [
  { title: "Yeast lab report", lines: ["The yeast made the most carbon dioxide at 35 °C.", "At 15 °C it made only 4.2 cm³."] },
  { title: "Yeast lab method", lines: ["Mix 5 g of dried yeast with 100 ml of warm water.", "Pour 20 ml into each of five tubes."] },
  { title: "Four stages", lines: ["Glycolysis", "Link reaction", "Krebs cycle", "Electron transport"] },
];

export function ConnectorsPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const lightRef = useRef<HTMLDivElement>(null);
  const [world] = useState(() => new HowWorld());
  const showcase = useMemo(() => howShowcase(world), [world]);
  const [work, setWork] = useState("Yeast lab report");
  const [of, choose] = useState<Provider>("google");
  useWarm(SCENES);

  // The app's own notices ("Sending…") would come up in the corner of the whole page.
  useEffect(() => {
    document.documentElement.dataset.cnQuiet = "";
    return () => void delete document.documentElement.dataset.cnQuiet;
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
  }, [of]);

  return (
    <div ref={rootRef} className={`sp-root wk-root hw-root cn-root ${outsideFonts}`} style={{ "--wk-a": "#4f9fe6", "--wk-b": "#48c997" } as CSSProperties}>
      <div ref={lightRef} className="wk-light" aria-hidden />
      <LightField />
      <Header at="Connectors" />
      <main className="sp-main hw-main" onWheelCapture={(event) => event.stopPropagation()}>
        <ShowcaseProvider world={showcase}>
          <WorldContext.Provider value={world}>
            <WhichContext.Provider value={{ of, choose }}>
              <Hero />
              {SCENES.map((scene, index) => <LaterScene key={index} scene={scene} />)}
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
