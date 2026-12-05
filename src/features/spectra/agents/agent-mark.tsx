"use client";

import type { CSSProperties } from "react";
import { MEMORY_AGENT_ID } from "../../../../shared/agents/builtin";
import { agentFill, agentInk, isSpectra } from "./agent-identity";

/**
 * Where a conversation changed hands: a quiet rule with the new agent's dot and
 * name, in its colour. Back with Spectra, the dot is the whole spectrum. The
 * reason the model gave is on hover.
 */
export function AgentMark({
  agentId,
  title,
  reason,
  start,
}: {
  agentId: string;
  title: string;
  reason?: string;
  /** The reply began with this agent rather than being handed to it part way. */
  start?: boolean;
}) {
  // Memory works behind the scenes: its turns are not marked.
  if (agentId === MEMORY_AGENT_ID) return null;
  const spectra = isSpectra(agentId);
  const style = {
    "--agent-mark-ink": agentInk(agentId) ?? "var(--text-secondary)",
    "--agent-mark-fill": agentFill(agentId) ?? "transparent",
  } as CSSProperties;
  const words = spectra ? "Back with Spectra" : start ? `With ${title}` : `${title} took over`;
  return (
    <div className="agent-mark" style={style} title={reason} role="note" aria-label={reason ? `${words}: ${reason}` : words}>
      <span className="agent-mark__rule" aria-hidden />
      <span className="agent-mark__label">
        <span className={spectra ? "agent-mark__dot agent-mark__dot--spectrum" : "agent-mark__dot"} aria-hidden />
        {words}
      </span>
      <span className="agent-mark__rule" aria-hidden />
    </div>
  );
}
