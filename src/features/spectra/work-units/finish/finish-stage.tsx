"use client";

import { useEffect } from "react";
import { layerRoot } from "@/components/ui/layer-root";
import { useSpectraMotion } from "../../motion/motion-level";
import { finishSleeve, liftOff, type Lifted } from "./ceremony";
import { finishSeen, useFinishes } from "./finish-store";

/** How long papers wait in the air for a card that does not come. */
const PATIENCE = 5000;
/** How far down a card its front begins (`.unit-card-sleeve`). */
const MOUTH = 98;

const cardOf = (id: string) => [...document.querySelectorAll<HTMLElement>(`.unit-card[data-waiting][data-work-unit-drop="${CSS.escape(id)}"]`)].find((card) => card.offsetParent !== null);

function inView(card: HTMLElement) {
  const box = card.getBoundingClientRect();
  const seen = Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);
  if (seen < box.height * 0.8 || box.left < 0 || box.right > window.innerWidth) return false;
  // Not under a window or a panel.
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height * 0.6);
  return Boolean(top && card.contains(top));
}

/** Plays each finished work's ceremony, one at a time, once its card is in front of the person. */
export function FinishStage() {
  const { reduced } = useSpectraMotion();
  useEffect(() => {
    let playing: ReturnType<typeof finishSleeve> | null = null;
    let lifted: { id: string; papers: Lifted; since: number } | null = null;
    let alive = true;
    const look = () => {
      if (playing || document.hidden) return;
      const { pending, flights } = useFinishes.getState();
      const waiting = Object.keys(pending);
      if (!lifted) {
        const id = waiting.find((each) => flights[each]);
        if (id && !reduced) lifted = { id, papers: liftOff(flights[id]!, layerRoot()), since: performance.now() };
      }
      for (const id of lifted ? [lifted.id] : waiting) {
        const card = cardOf(id);
        if (!card) continue;
        if (reduced) {
          if (inView(card)) finishSeen(id);
          continue;
        }
        if (!inView(card)) {
          if (lifted) card.scrollIntoView({ block: "center" });
          continue;
        }
        const looks = getComputedStyle(card);
        const ink = document.createElement("i");
        card.append(ink);
        const colours = ["--sleeve-a", "--sleeve-b"].map((name) => {
          ink.style.color = looks.getPropertyValue(name);
          return getComputedStyle(ink).color;
        });
        ink.remove();
        const show = finishSleeve(card, { into: layerRoot(), mouth: MOUTH, colours, papers: lifted?.papers ?? null });
        playing = show;
        lifted = null;
        void show.done.then(() => {
          playing = null;
          if (alive) finishSeen(id);
        });
        return;
      }
      if (lifted && performance.now() - lifted.since > PATIENCE) {
        lifted.papers.leave(true);
        useFinishes.setState((state) => ({ flights: Object.fromEntries(Object.entries(state.flights).filter(([id]) => id !== lifted!.id)) }));
        lifted = null;
      }
    };
    // Looked for only while one waits.
    let timer = 0;
    const listen = () => {
      const waits = Object.keys(useFinishes.getState().pending).length > 0;
      if (waits && !timer) {
        timer = window.setInterval(look, 140);
        look();
      } else if (!waits && timer) {
        window.clearInterval(timer);
        timer = 0;
      }
    };
    listen();
    const off = useFinishes.subscribe(listen);
    return () => {
      alive = false;
      off();
      window.clearInterval(timer);
      lifted?.papers.leave();
      playing?.stop();
    };
  }, [reduced]);
  return null;
}
