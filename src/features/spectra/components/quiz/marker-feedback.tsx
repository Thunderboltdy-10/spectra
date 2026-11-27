"use client";

import type { CSSProperties } from "react";
import { agentFill, agentInk } from "../../agents/agent-identity";
import { MARKER_AGENT_ID } from "../../../../../shared/agents/builtin";
import { SpectraRichContent } from "../spectra-rich-content";

export type QuizMarking = { awarded: number; max: number; feedback: string; agentId: string; agentTitle: string };

const points = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

/**
 * The Marker's mark on a written answer: its score first, who marked it in the
 * Marker's colour, then the short write-up (the scheme points, what went well,
 * what to improve). While it marks, and when it could not, it says so here.
 */
export function MarkerFeedback({
  marking,
  pending,
  failed,
  onRetry,
}: {
  marking?: QuizMarking;
  pending?: boolean;
  failed?: boolean;
  onRetry?: () => void;
}) {
  const agentId = marking?.agentId ?? MARKER_AGENT_ID;
  const style = {
    "--marker-ink": agentInk(agentId) ?? "var(--text-secondary)",
    "--marker-fill": agentFill(agentId) ?? "var(--text-tertiary)",
  } as CSSProperties;
  if (marking)
    return (
      <section className="quiz-marker" style={style} aria-label={`Marked by ${marking.agentTitle}`}>
        <header className="quiz-marker__head">
          <strong className="quiz-marker__score">
            {points(marking.awarded)}
            <span className="quiz-marker__of"> / {points(marking.max)}</span>
          </strong>
          <span className="quiz-marker__by">
            <span className="quiz-marker__dot" aria-hidden />
            {marking.agentTitle}
          </span>
        </header>
        <SpectraRichContent className="quiz-marker__body" content={marking.feedback} />
      </section>
    );
  if (pending)
    return (
      <div className="quiz-marker quiz-marker--pending" style={style} role="status">
        <span className="quiz-marker__dot quiz-marker__dot--live" aria-hidden />
        Marking your answer
      </div>
    );
  if (failed)
    return (
      <div className="quiz-marker quiz-marker--pending" style={style} role="status">
        <span>This answer has not been marked.</span>
        {onRetry ? (
          <button type="button" className="quiz-marker__retry" onClick={onRetry}>
            Mark again
          </button>
        ) : null}
      </div>
    );
  return null;
}
