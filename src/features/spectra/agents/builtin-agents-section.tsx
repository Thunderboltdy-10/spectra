"use client";

import type { CSSProperties } from "react";
import { BUILTIN_AGENTS } from "../../../../shared/agents/builtin";
import { agentFill, agentInk } from "./agent-identity";

/**
 * Spectra's own agents, which every account has and nobody edits: the Marker
 * (one for each class, plus a general one). Memory works out of sight. They are picked from the
 * island's agent switch, or Spectra hands them the conversation when a request
 * is plainly theirs.
 */
export function BuiltinAgentsSection() {
  return (
    <section className="as-section" aria-labelledby="agent-section-own">
      <header className="as-section-head">
        <h2 id="agent-section-own">Built into Spectra</h2>
      </header>
      <ul className="builtin-agents">
        {BUILTIN_AGENTS.map((agent) => (
          <li
            key={agent.id}
            className="builtin-agent"
            style={{ "--builtin-ink": agentInk(agent.id), "--builtin-fill": agentFill(agent.id) } as CSSProperties}
          >
            <span className="builtin-agent__dot" aria-hidden />
            <span className="min-w-0">
              <span className="builtin-agent__title">Markers</span>
              <span className="builtin-agent__about">
                One for each of your classes, which marks against that course, and a general one for the rest. Marks answers, essays, photos of tests and the written answers in your quizzes.
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
