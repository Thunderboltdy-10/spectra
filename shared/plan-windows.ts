import { familyOf, type UsedWindow } from "./models";

/*
 * What Codex and Claude Code say is used of a plan, as Spectra keeps it. Both
 * change what they send from time to time: a window that isn't understood is
 * left out, and the others still count.
 */

type Row = Record<string, unknown>;
const row = (value: unknown): Row => (value && typeof value === "object" ? (value as Row) : {});
const percent = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(100, value) : null);
/** Seconds or milliseconds since 1970, or a date in words. */
function moment(value: unknown) {
  const at = typeof value === "string" ? Date.parse(value) : typeof value === "number" ? (value < 1e11 ? value * 1000 : value) : NaN;
  return Number.isFinite(at) && at > 0 ? at : undefined;
}
const window = (span: UsedWindow["span"], used: unknown, resets: unknown, family?: string): UsedWindow[] => {
  const usedPercent = percent(used);
  const resetsAt = moment(resets);
  return usedPercent === null ? [] : [{ span, ...(family ? { family } : {}), usedPercent, ...(resetsAt ? { resetsAt } : {}) }];
};

/** `rate_limits` of Claude Code: a session, a week, and weeks that count one family only. */
export function claudeWindows(limits: unknown): UsedWindow[] {
  const all = row(limits);
  const named = Object.entries(all).flatMap(([key, value]) => {
    const family = /^seven_day_([a-z]+)$/.exec(key)?.[1];
    return family && /^(fable|opus|sonnet|haiku)$/.test(family) ? window("week", row(value).utilization, row(value).resets_at, family) : [];
  });
  const scoped = (Array.isArray(all.model_scoped) ? all.model_scoped : []).flatMap((each) => {
    const { display_name: name, utilization, resets_at: resets } = row(each);
    const family = typeof name === "string" ? familyOf("claude", name.trim().toLowerCase().split(" ")[0]!) : "";
    return family && !named.some((known) => known.family === family) ? window("week", utilization, resets, family) : [];
  });
  return [...window("session", row(all.five_hour).utilization, row(all.five_hour).resets_at), ...window("week", row(all.seven_day).utilization, row(all.seven_day).resets_at), ...named, ...scoped];
}

/** `rateLimits` of Codex: up to two windows, each with its length. */
export function codexWindows(limits: unknown): UsedWindow[] {
  return [row(limits).primary, row(limits).secondary].flatMap((value) => {
    const { usedPercent, windowDurationMins: minutes, resetsAt } = row(value);
    const span = typeof minutes !== "number" ? null : minutes <= 24 * 60 ? "session" : minutes <= 8 * 24 * 60 ? "week" : "month";
    return span ? window(span, usedPercent, resetsAt) : [];
  });
}

/** What a conversation at work heard of the plan: only the windows it named. Claude counts in parts of one here, not in percent. */
export function saidWindows(provider: "codex" | "claude", limits: unknown): UsedWindow[] {
  if (provider === "codex") return codexWindows(limits);
  const { rateLimitType: type, utilization, resetsAt } = row(limits);
  if (typeof type !== "string" || typeof utilization !== "number") return [];
  const family = /^seven_day_(fable|opus|sonnet|haiku)$/.exec(type)?.[1];
  const span = type === "five_hour" ? "session" : type === "seven_day" || family ? "week" : null;
  return span ? window(span, utilization * 100, resetsAt, family) : [];
}
