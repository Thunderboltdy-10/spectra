"use client";

import "../../../../styles/spectra-landing.css";
import "../../../../styles/spectra-landing-work.css";
import "../../../../styles/spectra-landing-how.css";
import "../../../../styles/spectra-landing-chats.css";
import "../../../../styles/spectra-landing-desktop.css";
import "../../../../styles/spectra-landing-work-outside.css";
import "../../../../styles/spectra-landing-outside-apps.css";
import "../../../../styles/spectra-landing-connectors.css";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ShowcaseProvider } from "@/features/spectra/showcase/showcase-provider";
import { LaterScene, later, useWarm } from "../../kit/later";
import { WorldContext } from "../../kit/world-context";
import { LightField } from "../../spectra/light/light-field";
import { Ending } from "../ending";
import { Header } from "../header";
import { howShowcase } from "../how-it-works/how-world";
import { tone, usePaper } from "../how-it-works/thought";
import { googleFonts, outsideFonts } from "../outside/fonts";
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
  { id: "chats", ...later(() => import("./chats").then((module) => ({ default: module.Chats })), 900) },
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
  useWarm(SCENES);

  // Come to by its address, a part of the page is gone to at once, and again as those over it take their room.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!SCENES.some((scene) => scene.id === id)) return;
    const timers = [60, 500, 1200].map((ms) => window.setTimeout(() => jump(id), ms));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);
  usePaper(rootRef, lightRef);

  return (
    <div ref={rootRef} className={`sp-root wk-root hw-root cn-root ${outsideFonts} ${googleFonts}`} style={{ "--wk-a": "#4f9fe6", "--wk-b": "#48c997" } as CSSProperties}>
      <div ref={lightRef} className="wk-light" aria-hidden />
      <LightField />
      <Header at="Connectors" />
      <main className="sp-main hw-main" onWheelCapture={(event) => event.stopPropagation()}>
        <ShowcaseProvider world={showcase} atOnce>
          <WorldContext.Provider value={world}>
            <Hero />
            {SCENES.map((scene) => <Place key={scene.id} scene={scene} />)}
          </WorldContext.Provider>
        </ShowcaseProvider>
        <div {...tone("#4f9fe6", "#ff9a6b")}>
          <Ending />
        </div>
      </main>
    </div>
  );
}
