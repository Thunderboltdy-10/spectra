"use client";

import { useEffect, useRef, type Ref } from "react";
import { life } from "../life/life";
import { LivePrism } from "../life/live-prism";

/*
 * Spectra's prism on the stage, where Setup begins and where it ends. As it
 * says hello, one wave of light leaves it and goes out through the whole
 * background. Only that once: more of it is a pulse, and asks to be looked at.
 */

const WAVE_MS = 500;

export function StagePrism({ ref, wave = false }: { ref?: Ref<HTMLDivElement>; /** Light leaves it, once. */ wave?: boolean }) {
  const own = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!wave) return;
    const timer = window.setTimeout(() => {
      const box = own.current?.getBoundingClientRect();
      if (box?.width && !document.hidden) life.shine(box.x + box.width / 2, box.y + box.height / 2, 1.2);
    }, WAVE_MS);
    return () => window.clearTimeout(timer);
  }, [wave]);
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
