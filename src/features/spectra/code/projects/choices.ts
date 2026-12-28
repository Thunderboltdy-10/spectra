import type { AgentRuntimeStatus } from "../../ai/use-agent-runtime";
import type { CodeAgent, CodeMode, CodePlace, CodeSettings } from "./protocol";

/** What a new thread starts with: the last choices made here, kept in this browser. */
export type CodeChoices = { agent: CodeAgent; mode: CodeMode; place: CodePlace; by: Record<CodeAgent, { model: string | null; effort: string | null }> };

const KEY = "spectra:code:choices";
export const FIRST_CHOICES: CodeChoices = { agent: "claude", mode: "ask", place: "folder", by: { claude: { model: null, effort: null }, codex: { model: null, effort: null } } };

export const MODES: ReadonlyArray<{ value: CodeMode; label: string; about: string }> = [
  { value: "ask", label: "Ask first", about: "Asks before anything that could change your files" },
  { value: "edits", label: "Edit freely", about: "Changes files by itself, asks for the rest" },
  { value: "plan", label: "Plan only", about: "Reads and plans, changes nothing" },
];

const EFFORT_LABELS: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Very high", max: "Max" };
const EFFORTS: Record<CodeAgent, readonly string[]> = { codex: ["low", "medium", "high", "xhigh"], claude: ["low", "medium", "high", "xhigh", "max"] };

export const effortsOf = (agent: CodeAgent) => EFFORTS[agent].map((value) => ({ value, label: EFFORT_LABELS[value]! }));
export const effortLabel = (effort: string | null) => (effort ? (EFFORT_LABELS[effort] ?? effort) : null);
export const modeLabel = (mode: CodeMode) => MODES.find((choice) => choice.value === mode)!.label;
export const AGENT_NAMES: Record<CodeAgent, string> = { codex: "Codex", claude: "Claude" };

export function modelLabel(status: AgentRuntimeStatus | null, agent: CodeAgent, model: string | null) {
  if (!model) return AGENT_NAMES[agent];
  return status?.[agent]?.models.find((row) => row.id === model)?.label ?? model;
}

export function readChoices(): CodeChoices {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Partial<CodeChoices> | null;
    if (!kept) return FIRST_CHOICES;
    const of = (agent: CodeAgent) => ({ model: kept.by?.[agent]?.model ?? null, effort: kept.by?.[agent]?.effort ?? null });
    return {
      agent: kept.agent === "codex" ? "codex" : "claude",
      mode: MODES.some((mode) => mode.value === kept.mode) ? kept.mode! : "ask",
      place: kept.place === "copy" ? "copy" : "folder",
      by: { codex: of("codex"), claude: of("claude") },
    };
  } catch {
    return FIRST_CHOICES;
  }
}

export function keepChoices(choices: CodeChoices) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(choices));
  } catch {
    // Only a convenience.
  }
}

export const settingsOf = (choices: CodeChoices): CodeSettings => ({ ...choices.by[choices.agent], mode: choices.mode });
