"use client";

import { useMemo } from "react";
import type { BriefSuggestion } from "./daily-brief";
import { BriefMoves } from "./today-brief";
import { greeting } from "./today-model";

/*
 * Home as it is in the morning, while Setup asks when the brief should be
 * ready (docs/workspace/08-first-run.md): Home's own greeting and brief,
 * holding a made-up day, at the time being looked at. Nothing on it can be
 * pressed.
 */

const DAY: BriefSuggestion[] = [
  { kind: "open", workType: "document", title: "Finish the introduction of your Economics commentary", why: "It's due on Friday, and you stopped halfway through it on Tuesday." },
  { kind: "make", workType: "flashcard_deck", title: "Cards for the Biology test", why: "The test is on Thursday. Your notes on cell respiration are ready to study from." },
  { kind: "add", workType: "planner_task", title: "Ask about the History sources", why: "Your teacher left a comment that needs an answer before the next lesson.", task: { title: "Ask about the History sources", estimateMinutes: 10 } },
];

export function MorningExample({ time, name }: { time: string; name: string | null }) {
  const [hours, minutes] = time.split(":").map(Number) as [number, number];
  const said = useMemo(() => new Date(2026, 0, 1, hours, minutes).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }), [hours, minutes]);
  return (
    <div className="today-frame morning-example mx-auto px-4 pt-4 sm:px-6">
      <header className="morning-example-head">
        <p className="morning-example-time" aria-hidden key={said}>
          {said}
        </p>
        <h1 className="page-greeting">{greeting(hours, name)}</h1>
        <p className="page-greeting-line mt-1.5">Two things are due this week, and today is a good day for one of them.</p>
      </header>
      <section aria-label="An example of your morning brief" className="morning" data-spectra-section="setup.morning" inert>
        <div className="morning-dawn">
          <h2 className="morning-title">Your morning</h2>
          <p className="morning-earlier">An example</p>
        </div>
        <BriefMoves suggestions={DAY} />
      </section>
    </div>
  );
}
