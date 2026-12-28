"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { postSpectra } from "@/features/spectra/data/api";
import { useIslandShowcase } from "@/features/spectra/island/phone-rest";
import { refreshRunTabs } from "@/features/spectra/island/run-tabs";
import type { Reply } from "../../world/replies";
import { LandingIsland, islandField, typeIntoIsland, useLandingEngine } from "../../kit/landing-island";
import { useWorld, useWorldEvent } from "../../kit/world-context";
import type { HowWorld } from "./how-world";

/*
 * The island in front of the page it is on, as it is in the app: what is
 * asked goes into it, and the page behind shows what it did.
 */

type Guide = {
  /** Types words into the island and sends them; resolves with its answer once it has it. */
  ask: (text: string, options?: { from?: HTMLElement | null; signal?: AbortSignal }) => Promise<Reply | null>;
  /** Puts its answers away, so only the page shows. */
  clear: () => Promise<void>;
};
const GuideContext = createContext<Guide | null>(null);
export const useGuide = () => useContext(GuideContext)!;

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
        { transform: `translate(${dx * 0.5}px, ${dy * 0.45}px) rotate(-2deg) scale(1.03)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.92)`, opacity: 0 },
      ],
      { duration: 380, easing: "cubic-bezier(0.5, 0, 0.2, 1)", fill: "both" },
    )
    .finished.catch(() => undefined);
  slip.remove();
}

/** `onStart` and `onAnswer` hear everything that is asked, by the page and by the visitor: as it is sent, and once it is answered. */
export function GuideProvider({ onStart, onAnswer, children }: { onStart: (reply: Reply) => void; onAnswer: (reply: Reply) => void; children: ReactNode }) {
  const world = useWorld() as HowWorld;
  const runs = useRef<string[]>([]);
  const waiting = useRef<{ runId: string | null; done: (reply: Reply) => void } | null>(null);

  useWorldEvent((event) => {
    if (event.type === "run_started") {
      runs.current.push(event.runId);
      if (waiting.current && !waiting.current.runId) waiting.current.runId = event.runId;
      onStart(event.reply);
    }
    if (event.type === "run_finished") {
      onAnswer(event.reply);
      if (event.runId !== waiting.current?.runId) return;
      waiting.current.done(event.reply);
      waiting.current = null;
    }
  });

  const clear = useCallback(async () => {
    const done = runs.current.splice(0);
    if (!done.length) return;
    await Promise.all(done.map((runId) => postSpectra({ action: "hideRunTab", runId }).catch(() => undefined)));
    await refreshRunTabs(true);
  }, []);

  const guide = useMemo<Guide>(
    () => ({
      clear,
      ask: async (text, { from, signal } = {}) => {
        await clear();
        await world.whenIdle();
        if (signal?.aborted) return null;
        if (from) await fly(from, text);
        if (signal?.aborted || !islandField()) return null;
        const answered = new Promise<Reply | null>((done) => {
          waiting.current = { runId: null, done };
          signal?.addEventListener("abort", () => done(null));
        });
        world.pace = 0.4;
        await typeIntoIsland(text, { fresh: true, perLetter: 9 });
        return answered;
      },
    }),
    [clear, world],
  );
  return <GuideContext.Provider value={guide}>{children}</GuideContext.Provider>;
}

/** The island itself, there while its scene is on the screen or just off it. */
export function Isle({ quiet }: { quiet?: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(true);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(([entry]) => setNear(Boolean(entry?.isIntersecting)), { rootMargin: "500px 0px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="hw-isle">
      {near ? <RealIsland quiet={quiet} /> : null}
    </div>
  );
}

const nowhere = () => undefined;
/** What it does shows on the page, so its answers stay out of the way; only a question the page has nothing to show for opens one. `quiet` names the answers this page shows. */
function RealIsland({ quiet }: { quiet?: string[] }) {
  useIslandShowcase();
  const world = useWorld();
  const [words, setWords] = useState(false);
  useEffect(() => world.on((event) => event.type === "run_started" && setWords(quiet ? !quiet.includes(event.reply.key) : event.reply.key === "how-else")), [quiet, world]);
  return <LandingIsland engine={useLandingEngine(nowhere)} bindsThread={!words} />;
}
