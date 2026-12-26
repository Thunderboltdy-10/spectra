"use client";

import type { CSSProperties, ReactNode } from "react";

/*
 * The things a scene explains, listed beside it: a name and what it is, in a
 * line. The one being shown is lit, and pressing another shows that one.
 */

export type Step = { name: string; text: ReactNode; ink: string };

export function Steps({ steps, at, onPick, label }: { steps: readonly Step[]; at: number; onPick: (index: number) => void; label: string }) {
  return (
    <ol className="hw-steps" aria-label={label}>
      {steps.map((step, index) => (
        <li key={step.name} data-on={index === at || undefined} style={{ "--ink": step.ink } as CSSProperties}>
          <button type="button" aria-current={index === at ? "step" : undefined} onClick={() => onPick(index)}>
            <strong>{step.name}</strong>
            <span>{step.text}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}
