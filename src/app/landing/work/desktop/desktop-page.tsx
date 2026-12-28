"use client";

import "../../../../styles/spectra-landing.css";
import "../../../../styles/spectra-landing-work.css";
import "../../../../styles/spectra-landing-work-outside.css";
import "../../../../styles/spectra-landing-how.css";
import "../../../../styles/spectra-landing-chats.css";
import "../../../../styles/spectra-landing-desktop.css";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ShowcaseProvider, fn } from "@/features/spectra/showcase/showcase-provider";
import { LaterScene, later, useWarm } from "../../kit/later";
import { WorldContext } from "../../kit/world-context";
import { LightField } from "../../spectra/light/light-field";
import { Ending } from "../ending";
import { Header } from "../header";
import { HowWorld, howShowcase } from "../how-it-works/how-world";
import { tone, usePaper } from "../how-it-works/thought";
import { outsideFonts } from "../outside/fonts";
import { hasConsent } from "@/lib/consent";
import { OS_COOKIE, type Os } from "../outside/os";
import { toDownload } from "./download";
import { Hero } from "./hero";
import { PRACTICALS, insidePracticals } from "./practicals";
import { WhichContext } from "./which";

/*
 * Spectra for desktop. The page is shown on the computer they have, or the one
 * they picked here before: the same file in Word and in Spectra, a folder and
 * files dragged in, Spectra over
 * whatever is open, OneNote, and what their own files become. That is where it
 * is downloaded, for either computer.
 */

const SCENES = [
  later(() => import("./folder").then((module) => ({ default: module.Folder })), 860),
  later(() => import("./over").then((module) => ({ default: module.Over })), 1200),
  later(() => import("./notebook").then((module) => ({ default: module.Notebook })), 900),
];
const OVER = 1;
const GET = later(() => import("./get").then((module) => ({ default: module.Get })), 1100);
const ALL = [...SCENES, GET];

/** The computer they picked is remembered only by those who let the site remember settings. */
function keep(os: Os | null) {
  if (!hasConsent("preferences")) document.cookie = `${OS_COOKIE}=; path=/landing; max-age=0; samesite=lax`;
  else if (os) document.cookie = `${OS_COOKIE}=${os}; path=/landing; max-age=31536000; samesite=lax`;
}

export function DesktopPage({ here, away: phone }: { here: Os; away: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const lightRef = useRef<HTMLDivElement>(null);
  const [world] = useState(() => new HowWorld());
  const showcase = useMemo(() => {
    const base = howShowcase(world);
    const list = fn("orgTree", "listChildren");
    const children = base.queries[list]!;
    return { ...base, queries: { ...base.queries, [list]: (args: Parameters<typeof children>[0]) => (args.parentId === PRACTICALS && !args.typeFilter ? { page: insidePracticals(world.rows()), isDone: true, continueCursor: "end" } : children(args)) } };
  }, [world]);
  const [os, setOs] = useState<Os>(here);
  const picked = useRef<Os | null>(null);
  const choose = useCallback((next: Os) => {
    setOs(next);
    picked.current = next;
    keep(next);
  }, []);
  // They may say yes to what is remembered after picking, or take it back.
  useEffect(() => {
    const answered = () => keep(picked.current);
    window.addEventListener("ai-school:consent-updated", answered);
    return () => window.removeEventListener("ai-school:consent-updated", answered);
  }, []);
  const [away, setAway] = useState(phone);
  useWarm(ALL);

  // The keys that bring Spectra up do it here too, from wherever on the page they are pressed.
  const [called, setCalled] = useState(0);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space" || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      if (!event.repeat) setCalled((times) => times + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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

  usePaper(rootRef, lightRef);

  return (
    <div ref={rootRef} className={`sp-root wk-root hw-root dk-root ${outsideFonts}`} style={{ "--wk-a": "#5a8fd8", "--wk-b": "#f0a07c" } as CSSProperties}>
      <div ref={lightRef} className="wk-light" aria-hidden />
      <LightField />
      <Header at="Desktop app" />
      <main className="sp-main hw-main" onWheelCapture={(event) => event.stopPropagation()}>
        <ShowcaseProvider world={showcase} atOnce>
          <WorldContext.Provider value={world}>
            <WhichContext.Provider value={{ os, away, choose, called, ready }}>
              <Hero />
              {SCENES.map((scene, index) => <LaterScene key={index} scene={scene} now={index === OVER && called > 0} />)}
              <div id="download"><LaterScene scene={GET} now={getting} /></div>
            </WhichContext.Provider>
          </WorldContext.Provider>
        </ShowcaseProvider>
        <div {...tone("#4f9fe6", "#ff9a6b")}>
          <Ending />
        </div>
      </main>
    </div>
  );
}
