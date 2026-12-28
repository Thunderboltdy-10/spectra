"use client";

import { useEffect, useRef, type Ref } from "react";
import { life } from "../life/life";
import { LivePrism } from "../life/live-prism";

/*
 * Spectra's prism on the stage, where Setup begins and where it ends. Light
 * leaves it and goes out through the whole background, again and again.
 */

const FIRST_MS = 500;
const EVERY_MS = 3_600;

export function StagePrism({ ref, still = false }: { ref?: Ref<HTMLDivElement>; /** It is on its way to becoming the island: no more light leaves it. */ still?: boolean }) {
  const own = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (still) return;
    const shine = (strength: number) => {
      const box = own.current?.getBoundingClientRect();
      if (box?.width && !document.hidden) life.shine(box.x + box.width / 2, box.y + box.height / 2, strength);
    };
    const first = window.setTimeout(() => shine(1.2), FIRST_MS);
    const next = window.setInterval(() => shine(1), EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(next);
    };
  }, [still]);
  return (
    <div
      ref={(element) => {
        own.current = element;
        if (typeof ref === "function") ref(element);
        else if (ref) ref.current = element;
      }}
      className="stage-prism"
    >
      <LivePrism width="100%" interactive turns={1} label="Spectra's prism. Drag it to turn it." />
    </div>
  );
}
