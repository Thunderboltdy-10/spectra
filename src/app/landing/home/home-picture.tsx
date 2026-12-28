"use client";

import "../../../styles/spectra-landing.css";
import { useEffect, useMemo, useState } from "react";
import { ShowcaseProvider } from "@/features/spectra/showcase/showcase-provider";
import { ShowcaseName, ShowcaseTime } from "@/features/spectra/showcase/showcase-time";
import { HomeDay } from "@/features/spectra/today/home-day";
import { HowWorld, howShowcase } from "../work/how-it-works/how-world";
import { HOME_READY, isHomeName } from "./messages";
import { storyOf, type HomeKind } from "./stories";

/*
 * Spectra's own Home, read from a stand-in world, for the window beside the
 * sign-in form. It has a page to itself because that world answers everything
 * a page asks the server, which the page someone signs in on must really ask.
 */

const STEP_MS = 2600;
const MINUTE = 60_000;

export function HomePicture({ as }: { as: HomeKind }) {
  const [story] = useState(() => storyOf(as));
  const [world] = useState(() => {
    const made = new HowWorld();
    made.calendar = story.calendar;
    made.brief = story.brief;
    made.units = story.units(made.units);
    // Someone who has just joined has made nothing yet.
    if (as === "joining") made.works.clear();
    return made;
  });
  const showcase = useMemo(() => howShowcase(world), [world]);
  const [time, setTime] = useState(story.start);
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    const hear = (event: MessageEvent) => {
      if (event.origin === location.origin && event.source === window.parent && isHomeName(event.data)) setName(event.data.name || null);
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, []);

  // Shown once the day is on it, not while it is being read.
  useEffect(() => {
    let tries = 0;
    const look = window.setInterval(() => {
      const drawn = document.querySelector(".suggestion-row") && document.querySelector(".today-day");
      if (!drawn && ++tries < 60) return;
      window.clearInterval(look);
      window.parent.postMessage({ type: HOME_READY }, location.origin);
    }, 60);
    return () => window.clearInterval(look);
  }, []);

  useEffect(() => {
    // Asked for less motion, the day is there as it ends up.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const step of story.steps) step(world);
      setTime((at) => at + MINUTE);
      return;
    }
    const left = [...story.steps];
    const timer = window.setInterval(() => {
      const step = left.shift();
      if (!step) return window.clearInterval(timer);
      step(world);
      // The clock moves with it, and Home reads the day again.
      setTime((at) => at + MINUTE);
    }, STEP_MS);
    return () => window.clearInterval(timer);
  }, [story, world]);

  return (
    <ShowcaseProvider world={showcase}>
      <ShowcaseName.Provider value={name}>
        <ShowcaseTime.Provider value={time}>
          <div className="sp-home home-picture" inert>
            <HomeDay mockup="works" />
          </div>
        </ShowcaseTime.Provider>
      </ShowcaseName.Provider>
    </ShowcaseProvider>
  );
}
