"use client";

import "../../../../styles/spectra-landing.css";
import "../../../../styles/spectra-landing-work.css";
import "../../../../styles/spectra-landing-how.css";
import { useMemo, useRef, useState, type CSSProperties } from "react";
import { ShowcaseProvider } from "@/features/spectra/showcase/showcase-provider";
import { LaterScene, later, useWarm } from "../../kit/later";
import { WorldContext } from "../../kit/world-context";
import { LightField } from "../../spectra/light/light-field";
import { Ending } from "../ending";
import { Header } from "../header";
import { Hero } from "./hero";
import { HowWorld, howShowcase } from "./how-world";
import { tone, usePaper } from "./thought";

/*
 * How Spectra works, one part after another: the island, how things are kept,
 * the Library, the artifacts, Home and the work it opens, the calendar,
 * working together and the agents. Each is the app's own component, going round by
 * itself and there to be used, read from a stand-in world held in memory.
 */

const SCENES = [
  later(() => import("./places").then((module) => ({ default: module.Places })), 900),
  later(() => import("./library").then((module) => ({ default: module.Library })), 1000),
  later(() => import("./artifacts").then((module) => ({ default: module.Artifacts })), 900),
  later(() => import("./due").then((module) => ({ default: module.Due })), 1000),
  later(() => import("./plan").then((module) => ({ default: module.Plan })), 900),
  later(() => import("./together").then((module) => ({ default: module.Together })), 1000),
  later(() => import("./check").then((module) => ({ default: module.Check })), 900),
];

export function HowPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const lightRef = useRef<HTMLDivElement>(null);
  const [world] = useState(() => new HowWorld());
  const showcase = useMemo(() => howShowcase(world), [world]);
  useWarm(SCENES);

  usePaper(rootRef, lightRef);

  return (
    <div ref={rootRef} className="sp-root wk-root hw-root" style={{ "--wk-a": "#4f9fe6", "--wk-b": "#ff9a6b" } as CSSProperties}>
      <div ref={lightRef} className="wk-light" aria-hidden />
      <LightField />
      <Header at="How it works" />
      {/* The editors keep their own wheel; the page keeps scrolling under it. */}
      <main className="sp-main hw-main" onWheelCapture={(event) => event.stopPropagation()}>
        <ShowcaseProvider world={showcase} atOnce>
          <WorldContext.Provider value={world}>
            <Hero />
            {SCENES.map((scene, index) => (
              <LaterScene key={index} scene={scene} />
            ))}
          </WorldContext.Provider>
        </ShowcaseProvider>
        <div {...tone("#4f9fe6", "#ff9a6b")}>
          <Ending />
        </div>
      </main>
    </div>
  );
}
