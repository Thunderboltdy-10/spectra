"use client";

import "../../../../styles/spectra-landing.css";
import "../../../../styles/spectra-landing-work.css";
import "../../../../styles/spectra-landing-work-outside.css";
import "../../../../styles/spectra-landing-how.css";
import "../../../../styles/spectra-landing-chats.css";
import { useMemo, useRef, useState, type CSSProperties } from "react";
import { ShowcaseProvider, fn } from "@/features/spectra/showcase/showcase-provider";
import { LaterScene, later, useWarm } from "../../kit/later";
import { WorldContext } from "../../kit/world-context";
import { LightField } from "../../spectra/light/light-field";
import { Ending } from "../ending";
import { Header } from "../header";
import { HowWorld, howShowcase } from "../how-it-works/how-world";
import { tone, usePaper } from "../how-it-works/thought";
import { outsideFonts } from "../outside/fonts";
import type { AppId } from "./chat";
import { ChosenContext } from "./chosen";
import { Hero } from "./hero";

/*
 * Spectra for someone who already uses ChatGPT or Claude. They say which, and
 * the page is shown in that one: it opens inside it, knows their classes, and
 * is the same Spectra beside the chat and on its own. Then the two of them
 * side by side, for someone who uses both, and how to add it.
 */

const SCENES = [
  later(() => import("./asks").then((module) => ({ default: module.Asks })), 1000),
  later(() => import("./one").then((module) => ({ default: module.One })), 1100),
  later(() => import("./both").then((module) => ({ default: module.Both })), 1000),
  later(() => import("./connect").then((module) => ({ default: module.Connect })), 900),
];

export function ChatsPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const lightRef = useRef<HTMLDivElement>(null);
  const [world] = useState(() => new HowWorld());
  const showcase = useMemo(() => {
    const base = howShowcase(world);
    // What is connected, and what came over from it, is what the last scene does on the page.
    const { queries } = base;
    return {
      ...base,
      queries: {
        ...queries,
        [fn("assistantGrants", "list")]: () => world.linked.joined.map((name) => ({ grantId: name, assistantName: name, canEdit: true, createdAt: 0 })),
        [fn("spectraMemory", "passports")]: () => ({ passports: world.linked.brought.map((name) => ({ id: name, app: name, kind: "profile", state: "done" })), apps: null }),
      },
    };
  }, [world]);
  const [app, setApp] = useState<AppId>("chatgpt");
  const chosen = useMemo(() => ({ app, choose: setApp }), [app]);
  useWarm(SCENES);

  usePaper(rootRef, lightRef);

  return (
    <div ref={rootRef} className={`sp-root wk-root hw-root ${outsideFonts}`} style={{ "--wk-a": "#48b08c", "--wk-b": "#e58a5c" } as CSSProperties}>
      <div ref={lightRef} className="wk-light" aria-hidden />
      <LightField />
      <Header at="I already use ChatGPT or Claude" />
      <main className="sp-main hw-main" onWheelCapture={(event) => event.stopPropagation()}>
        <ShowcaseProvider world={showcase} atOnce>
          <WorldContext.Provider value={world}>
            <ChosenContext.Provider value={chosen}>
              <Hero />
              {SCENES.map((scene, index) => <LaterScene key={index} scene={scene} />)}
            </ChosenContext.Provider>
          </WorldContext.Provider>
        </ShowcaseProvider>
        <div {...tone("#4f9fe6", "#ff9a6b")}>
          <Ending />
        </div>
      </main>
    </div>
  );
}
