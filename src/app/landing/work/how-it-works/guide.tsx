"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { postSpectra } from "@/features/spectra/data/api";
import { spectraBus } from "@/features/spectra/events";
import { useIslandShowcase } from "@/features/spectra/island/phone-rest";
import { refreshRunTabs } from "@/features/spectra/island/run-tabs";
import { useSpectraPreferences } from "@/features/spectra/settings/preference-store";
import { LandingIsland, islandField, typeIntoIsland, useLandingEngine } from "../../kit/landing-island";
import { useWorld, useWorldEvent } from "../../kit/world-context";
import type { HowWorld } from "./how-world";

/*
 * Spectra's island, one for the whole page. It starts large at the top, where
 * it is introduced, and as the page moves on it goes to its own place at the
 * foot of the screen and folds into its icon, as it does in the app.
 */

type Guide = {
  /** Types words into the island and sends them; resolves when it has answered. */
  ask: (text: string, options?: { from?: HTMLElement | null; signal?: AbortSignal }) => Promise<void>;
  /** Puts its answers away. */
  clear: () => Promise<void>;
  /** The visitor is using it: nothing on the page types into it until they are done. */
  taken: { current: boolean };
};
const GuideContext = createContext<Guide | null>(null);
export const useGuide = () => useContext(GuideContext)!;

const PLACE = "[data-isle-place]";
const smooth = (at: number) => at * at * (3 - 2 * at);
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The words leave what was pressed and go into the island's field. */
async function fly(from: HTMLElement, text: string) {
  const field = islandField();
  if (!field || still()) return;
  const a = from.getBoundingClientRect();
  const b = field.getBoundingClientRect();
  const slip = document.createElement("span");
  slip.className = "hw-ask-slip";
  slip.textContent = text;
  slip.style.left = `${a.left}px`;
  slip.style.top = `${a.top}px`;
  document.body.append(slip);
  const dx = b.left + 60 - a.left;
  const dy = b.top + b.height / 2 - a.top - a.height / 2;
  await slip
    .animate(
      [
        { transform: "none", opacity: 1 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 54}px) rotate(-2deg) scale(1.03)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.92)`, opacity: 0 },
      ],
      { duration: 720, easing: "cubic-bezier(0.5, 0, 0.2, 1)", fill: "both" },
    )
    .finished.catch(() => undefined);
  slip.remove();
}

export function GuideProvider({ children }: { children: ReactNode }) {
  const world = useWorld() as HowWorld;
  const boxRef = useRef<HTMLDivElement>(null);
  const taken = useRef(false);
  const runs = useRef<string[]>([]);
  const waiting = useRef<{ runId: string | null; done: () => void } | null>(null);
  const [playing, setPlaying] = useState(true);
  const [docked, setDocked] = useState(false);
  /** Putting away what the page was asking when the visitor scrolled on. */
  const [leaving, setLeaving] = useState(false);
  const asking = useRef<Promise<void>>(Promise.resolve());
  const down = useRef(false);
  const { preferences } = useSpectraPreferences();
  const prefs = useRef(preferences);
  prefs.current = preferences;

  useWorldEvent((event) => {
    if (event.type === "run_started") {
      runs.current.push(event.runId);
      if (waiting.current && !waiting.current.runId) waiting.current.runId = event.runId;
    }
    if (event.type === "run_finished" && event.runId === waiting.current?.runId) {
      waiting.current.done();
      waiting.current = null;
    }
  });

  /** Folds the open answer, as a press beside the island does; its tab stays. */
  const fold = useCallback(() => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })), []);
  const clear = useCallback(async () => {
    const done = runs.current.splice(0);
    if (!done.length) return;
    await Promise.all(done.map((runId) => postSpectra({ action: "hideRunTab", runId }).catch(() => undefined)));
    await refreshRunTabs(true);
  }, []);

  const guide = useMemo<Guide>(
    () => ({
      taken,
      clear,
      ask: (text, { from, signal } = {}) => {
        const answer = async () => {
          await clear();
          await world.whenIdle();
          if (signal?.aborted) return;
          if (from) await fly(from, text);
          if (signal?.aborted || down.current) return;
          const answered = new Promise<void>((done) => (waiting.current = { runId: null, done }));
          world.pace = 0.7;
          await typeIntoIsland(text, { fresh: true, perLetter: 16 });
          await answered;
        };
        return (asking.current = answer());
      },
    }),
    [clear, world],
  );

  // Where it is: in its place at the top, or on its way to the foot of the screen.
  useEffect(() => {
    const box = boxRef.current;
    const place = document.querySelector<HTMLElement>(PLACE);
    if (!box || !place) return;
    let frame = 0;
    let was: boolean | null = null;
    const look = () => {
      frame = 0;
      const seat = place.getBoundingClientRect();
      const large = Number(getComputedStyle(place).getPropertyValue("--isle-scale")) || 1;
      const at = smooth(Math.min(1, Math.max(0, window.scrollY / (window.innerHeight * 0.62))));
      const to = 1 - at;
      const x = (seat.left + seat.width / 2 - document.documentElement.clientWidth / 2) * to;
      const y = (seat.bottom - window.innerHeight) * to;
      box.style.transform = `translate(-50%, 0) translate3d(${x}px, ${y}px, 0) scale(${1 + (large - 1) * to})`;
      // At the end of the page there is only the way in.
      const end = document.getElementById("start")?.getBoundingClientRect().top ?? Infinity;
      box.toggleAttribute("data-ended", end < window.innerHeight * 0.92);
      const foot = at > 0.96;
      if (foot !== was) setDocked((was = foot));
    };
    const soon = () => (frame ||= requestAnimationFrame(look));
    look();
    window.addEventListener("scroll", soon, { passive: true });
    const sized = new ResizeObserver(soon);
    sized.observe(place);
    sized.observe(document.documentElement);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", soon);
      sized.disconnect();
    };
  }, []);

  // At the foot of the screen it folds into its icon; back at the top it is up again.
  useEffect(() => {
    if (down.current === docked) return;
    down.current = docked;
    const own = !taken.current;
    taken.current = false;
    setPlaying(!docked);
    const settle = () => {
      const rest = down.current ? "icon" : "prism";
      if (world.rest === rest) return;
      world.restAs(rest);
      spectraBus.emit("settings.changed", { preferences: { ...prefs.current, ai: { ...prefs.current.ai, islandWake: rest } } });
    };
    if (!docked) return settle();
    // It finishes what the page asked out of sight, puts it away and lets go of the field: it only folds when nobody is in it.
    setLeaving(own);
    void (own ? asking.current.then(clear) : Promise.resolve())
      .then(() => {
        fold();
        const held = document.activeElement;
        if (own && held instanceof HTMLElement && boxRef.current?.contains(held)) held.blur();
      })
      .finally(() => {
        setLeaving(false);
        settle();
      });
  }, [clear, docked, fold, world]);

  const take = () => {
    taken.current = true;
    setPlaying(false);
  };

  return (
    <GuideContext.Provider value={guide}>
      {children}
      <div ref={boxRef} className="hw-isle" data-docked={docked || undefined} data-leaving={leaving || undefined} onPointerEnter={docked ? undefined : take} onPointerDownCapture={take}>
        <div inert={playing}>
          <Isle />
        </div>
      </div>
    </GuideContext.Provider>
  );
}

const nowhere = () => undefined;
function Isle() {
  useIslandShowcase();
  return <LandingIsland engine={useLandingEngine(nowhere)} bindsThread={false} />;
}
