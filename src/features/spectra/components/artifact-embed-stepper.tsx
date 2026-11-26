"use client";

import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "@/components/icons/glyph-icons";

/** Previous and next for a face that holds several things, with where the reader is. */
export function Stepper({
  index,
  count,
  noun,
  name,
  onStep,
  disabled = false,
  children,
}: {
  index: number;
  count: number;
  noun: string;
  /** What the one shown is called, said beside its number. */
  name?: string;
  onStep: (next: number) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  if (count < 2 && !children) return null;
  return (
    <div className="work-embed-stepper">
      {count > 1 ? (
        <>
          <button
            type="button"
            onClick={() => onStep(Math.max(0, index - 1))}
            disabled={disabled || index === 0}
            aria-label={`Previous ${noun}`}
          >
            <ChevronLeft className="size-4" />
          </button>
          <span aria-live="polite" title={name}>
            <span aria-hidden>
              {index + 1} / {count}
            </span>
            <span className="sr-only">{`${noun.charAt(0).toUpperCase()}${noun.slice(1)} ${index + 1} of ${count}`}</span>
          </span>
          <button
            type="button"
            onClick={() => onStep(Math.min(count - 1, index + 1))}
            disabled={disabled || index >= count - 1}
            aria-label={`Next ${noun}`}
          >
            <ChevronRight className="size-4" />
          </button>
        </>
      ) : null}
      {children}
    </div>
  );
}
