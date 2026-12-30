/*
 * How hard a model thinks before it answers. Each model says which levels it
 * has; the person's choice is kept for each model, and one never chosen for
 * goes by their general one.
 */

const ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
const LABELS: Record<string, string> = { none: "Off", xhigh: "Extra high" };

/** Spectra's own model, and a program too old to say. */
export const USUAL_LEVELS = ["low", "medium", "high"];
export const DEFAULT_LEVEL = "medium";

export type ThinkingChoices = { thinking?: string; thinkingFor?: Record<string, string> };

export const thinkingLabel = (level: string) => LABELS[level] ?? `${level.charAt(0).toUpperCase()}${level.slice(1)}`;

/** One name for each model. Claude's short name and its full one (`claude-haiku-5-5`) are the same model. */
export function thinkingKey(provider: string, model?: string) {
  if (provider === "spectra") return "spectra";
  const name = provider === "claude" ? (model ?? "").replace(/^claude-([a-z]+(?:-[a-z]+)*)-\d[\d-]*$/, "$1") : model ?? "";
  return `${provider}:${name}`;
}

/** Lowest first; one Spectra has no name for comes last, as the program listed it. */
export function inOrder(levels: readonly string[]) {
  const place = (level: string) => (ORDER.includes(level) ? ORDER.indexOf(level) : ORDER.length);
  return [...new Set(levels)].sort((a, b) => place(a) - place(b));
}

const placeOf = (level: string) => ORDER.indexOf(level);

/**
 * The levels a menu offers: up to High in a chat and up to Extra high in code,
 * where the longer wait is worth it. One above that which holds already stays
 * in sight until another is picked.
 */
export function offeredLevels(levels: readonly string[], now: string, code = false) {
  const most = placeOf(code ? "xhigh" : "high");
  return inOrder(levels).filter((level) => level === now || (placeOf(level) >= 0 && placeOf(level) <= most));
}

/** The level someone names: "high", "extra high", "max". */
export function knownLevel(words: string) {
  const said = words.trim().toLowerCase();
  if (!said) return null;
  return ORDER.find((level) => level === said || thinkingLabel(level).toLowerCase() === said || (level === "xhigh" && said === "extra")) ?? null;
}

/** That level, or the highest below it that is offered. */
export function reachedLevel(level: string, levels: readonly string[], code = false) {
  const offered = offeredLevels(levels, "", code);
  return offered.findLast((each) => placeOf(each) <= placeOf(level)) ?? offered[0];
}

/** The level a model runs at: the one chosen for it, else the general one, and never one it doesn't have. */
export function thinkingLevel(choices: ThinkingChoices, provider: string, model?: string, levels?: readonly string[]) {
  const wanted = choices.thinkingFor?.[thinkingKey(provider, model)] || choices.thinking || DEFAULT_LEVEL;
  const offered = inOrder(levels?.length ? levels : provider === "spectra" ? USUAL_LEVELS : []);
  if (!offered.length || offered.includes(wanted)) return wanted;
  const at = ORDER.indexOf(wanted);
  return offered.findLast((level) => ORDER.indexOf(level) <= at && ORDER.includes(level)) ?? offered[0]!;
}
