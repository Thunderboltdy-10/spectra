"use client";

import { motion } from "framer-motion";
import type { KeyboardEvent, ReactNode } from "react";

export type OverlayTab = { threadId: string; title: string; working: boolean };

/**
 * The Ctrl+Space overlay's frame: a purple haze over the screen and the island
 * at the top of it, its threads as tabs and Find (`children`) under them. On
 * `landing` the rows fold away and the island glides by that much to where
 * Spectra's own island stands, fading as it arrives.
 */
export function OverlayIsland({
  children,
  landing,
  reduced,
  tabs,
  onTab,
  onAway,
  onKeyDown,
}: {
  children: ReactNode;
  landing: { x: number; y: number } | null;
  reduced: boolean;
  tabs: OverlayTab[];
  onTab: (threadId: string) => void;
  onAway: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
  return (
    <div className="overlay-stage" data-landing={landing ? "" : undefined}>
      <button type="button" className="overlay-haze" aria-label="Put Spectra away" tabIndex={-1} onClick={onAway} />
      <motion.div
        role="dialog"
        aria-label="Find anything, or ask Spectra"
        className="overlay-island"
        onKeyDown={onKeyDown}
        initial={reduced ? false : { opacity: 0, y: -18, scale: 0.97 }}
        animate={
          landing
            ? { x: landing.x, y: landing.y, scale: 0.84, opacity: [1, 1, 0] }
            : { x: 0, y: 0, scale: 1, opacity: 1 }
        }
        transition={
          landing
            ? reduced
              ? { duration: 0 }
              : {
                  x: { type: "spring", stiffness: 120, damping: 20, mass: 0.9 },
                  y: { type: "spring", stiffness: 120, damping: 20, mass: 0.9 },
                  scale: { duration: 0.5, ease: [0.2, 0.8, 0.2, 1] },
                  opacity: { duration: 0.62, times: [0, 0.78, 1] },
                }
            : { type: "spring", stiffness: 420, damping: 32 }
        }
      >
        {tabs.length ? (
          <nav className="overlay-tabs" aria-label="Your threads">
            {tabs.map((tab) => (
              <button key={tab.threadId} type="button" className="overlay-tab" onClick={() => onTab(tab.threadId)} title={tab.title}>
                <span className="overlay-tab-dot" data-working={tab.working || undefined} aria-hidden="true" />
                <span className="overlay-tab-title">{tab.title}</span>
              </button>
            ))}
          </nav>
        ) : null}
        <div className="find-box find-box--island">{children}</div>
      </motion.div>
    </div>
  );
}
