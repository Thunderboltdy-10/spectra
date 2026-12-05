import { MEMORY_AGENT_ID, SPECTRA_AGENT_ID, agentHue, type AgentHue } from "../../../../shared/agents/builtin";

/*
 * How an agent looks wherever it shows: its hue as a colour token. Spectra
 * itself is the whole spectrum and has no single hue, so a coloured edge or dot
 * always means another agent is talking.
 */

const INK: Record<AgentHue, string> = {
  violet: "var(--ink-violet)",
  blue: "var(--ink-blue)",
  green: "var(--ink-green)",
  yellow: "var(--ink-yellow)",
};

const HUE: Record<AgentHue, string> = {
  violet: "var(--hue-violet)",
  blue: "var(--hue-blue)",
  green: "var(--hue-green)",
  yellow: "var(--hue-yellow)",
};

/** The agent's ink (text, edges), or null for Spectra. */
export function agentInk(id: string | null | undefined) {
  const hue = isSpectra(id) ? null : agentHue(id);
  return hue ? INK[hue] : null;
}

/** The agent's bright hue (fills, dots), or null for Spectra. */
export function agentFill(id: string | null | undefined) {
  const hue = isSpectra(id) ? null : agentHue(id);
  return hue ? HUE[hue] : null;
}

/** Memory works behind the scenes, so a reply it gave shows as Spectra's. */
export const isSpectra = (id: string | null | undefined) => !id || id === SPECTRA_AGENT_ID || id === MEMORY_AGENT_ID;

/** Who a conversation was with when a reply ended: its last hand-off, or who it began with. */
export function agentAtEnd(start: { id: string } | undefined, handoffs: readonly { id: string }[] = []) {
  return handoffs.at(-1)?.id ?? start?.id ?? SPECTRA_AGENT_ID;
}
