"use client";

import { useState, type CSSProperties } from "react";
import { Icon, type IconName } from "@/components/icons";
import { workTypeMeta } from "../artifacts/presentation";
import type { NextStep, NextStepKind } from "../ai/next-steps";

/** How a step shows what it leads to: the glyph and ink of the thing it makes, as Home's moves do. */
const LOOKS: Record<NextStepKind, { glyph: IconName; ink: string; label?: string }> = {
  // A plain follow-up carries the conversation on: a turn onto the next line, in Spectra's own ink.
  ask: { glyph: "reply", ink: "var(--brand-primary)" },
  document: lookOf("document"),
  flashcard_deck: lookOf("flashcard_deck"),
  quiz: lookOf("quiz"),
  presentation: lookOf("presentation"),
  sheets: lookOf("sheets"),
  whiteboard: lookOf("whiteboard"),
  code: lookOf("code"),
  planner_task: lookOf("planner_task"),
  event: { glyph: "calendar", ink: "var(--type-timetable)", label: "Event" },
  mail: { glyph: "mail", ink: "var(--type-document)", label: "Email" },
  // Opens the form for a schedule, filled in; nothing is asked in the thread.
  schedule: { glyph: "clock", ink: "var(--brand-primary)", label: "Schedule" },
};

/** On in another work's chat. */
const WORK_LOOK: { glyph: IconName; ink: string; label?: string } = { glyph: "work", ink: "var(--brand-primary)" };

function lookOf(type: keyof typeof workTypeMeta) {
  const meta = workTypeMeta[type];
  return { glyph: meta.glyph, ink: meta.color, label: meta.label };
}

/**
 * What could come next after the last reply, when the reply offered anything
 * (next-steps.ts). Each one shows what it leads to before it is pressed: a
 * follow-up question turns onto the next line; a step that makes something
 * wears that thing's glyph and ink, and names it. Pressing one asks it in this
 * thread, the way typing it would; "Do this every Monday" opens the form for a
 * schedule instead.
 */
export function NextStepPills({ steps, onPick }: { steps: readonly NextStep[]; onPick: (step: NextStep) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  if (!steps.length) return null;
  return (
    <ul className="next-steps" aria-label="Ask next">
      {steps.map((step, index) => {
        const look = step.workId ? WORK_LOOK : LOOKS[step.kind];
        return (
          <li key={step.text} style={{ animationDelay: `${180 + index * 70}ms` }}>
            <button
              type="button"
              className="next-step"
              data-kind={step.kind}
              data-picked={picked === step.text || undefined}
              disabled={picked !== null}
              style={{ "--step-ink": look.ink } as CSSProperties}
              aria-label={look.label ? `${step.text} (${look.label})` : step.text}
              onClick={() => {
                // The form may be closed without saving, so the pill can be pressed again.
                if (step.kind !== "schedule") setPicked(step.text);
                onPick(step);
              }}
            >
              <Icon name={look.glyph} size={15} className="next-step-glyph" />
              <span className="next-step-text">{step.text}</span>
              {look.label ? <span className="next-step-kind">{look.label}</span> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
