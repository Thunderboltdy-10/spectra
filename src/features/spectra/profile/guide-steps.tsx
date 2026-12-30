"use client";

import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/*
 * Something done in a few steps, one at a time: every step is named from the
 * start, only the one in hand is open, and one that is done says what came of
 * it in a line.
 */

export type GuideStep = {
  key: string;
  title: string;
  /** What it became once done. Its title when nothing better can be said. */
  done?: ReactNode;
  /** The way back into it. */
  onChange?: () => void;
  body?: ReactNode;
};

export function GuideSteps({ steps, at, label }: { steps: readonly GuideStep[]; /** The one in hand; past the last, all are done. */ at: number; label: string }) {
  return (
    <ol className="guide" aria-label={label}>
      {steps.map((step, index) => {
        const state = index < at ? "done" : index === at ? "now" : "later";
        return (
          <li key={step.key} data-state={state} aria-current={state === "now" ? "step" : undefined}>
            <span className="guide-mark" aria-hidden>
              {state === "done" ? <Icon name="check" size={16} /> : index + 1}
            </span>
            <div className="guide-head">
              <strong>{state === "done" ? (step.done ?? step.title) : step.title}</strong>
              {state === "done" && step.onChange ? (
                <Button size="sm" variant="ghost" aria-label={`Change: ${step.title}`} onClick={step.onChange}>
                  Change
                </Button>
              ) : null}
            </div>
            {state === "now" && step.body ? <div className="guide-body">{step.body}</div> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** The AI it is about, picked with one press. */
export function GuidePick<T extends string>({ options, picked, onPick, label }: { options: readonly { value: T; label: string; mark?: ReactNode; note?: string }[]; picked?: T; onPick: (value: T) => void; label: string }) {
  return (
    <div className="guide-pick" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" className={cn("guide-pick-one")} aria-pressed={picked === option.value} onClick={() => onPick(option.value)}>
          {option.mark}
          {option.label}
          {option.note ? <span>{option.note}</span> : null}
        </button>
      ))}
    </div>
  );
}
