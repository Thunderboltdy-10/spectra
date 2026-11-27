"use client";

import Link from "next/link";
import type { CSSProperties } from "react";
import { BUILTIN_AGENTS, MEMORY_AGENT_ID } from "../../../../shared/agents/builtin";
import { agentFill, agentInk } from "./agent-identity";

/**
 * Spectra's own agents, which every account has and nobody edits: Memory, and
 * the Marker (one for each class, plus a general one). They are picked from the
 * island's agent switch, or Spectra hands them the conversation when a request
 * is plainly theirs.
 */
export function BuiltinAgentsSection() {
  return (
    <section className="mt-7" aria-labelledby="agent-section-own">
      <header className="mb-3">
        <h2 id="agent-section-own" className="font-display text-heading font-semibold text-[var(--text-primary)]">
          Spectra&apos;s own
        </h2>
        <p className="mt-0.5 text-micro text-[var(--text-secondary)]">
          Every account has these. Pick one from the island&apos;s agent switch, or Spectra hands it the conversation when it fits.
        </p>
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
              <span className="builtin-agent__title">{agent.id === MEMORY_AGENT_ID ? agent.title : "Markers"}</span>
              <span className="builtin-agent__about">
                {agent.id === MEMORY_AGENT_ID
                  ? agent.description
                  : "One for each of your classes, which marks against that course, and a general one for the rest. Marks answers, essays, photos of tests and the written answers in your quizzes."}
              </span>
            </span>
            {agent.id === MEMORY_AGENT_ID ? (
              <Link className="builtin-agent__link" href="/profile">
                Open your profile
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
