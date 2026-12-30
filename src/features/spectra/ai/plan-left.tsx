import { cn } from "@/lib/utils";
import type { UsedWindow } from "../../../../shared/models";
import { untilWords } from "./move-line";
import type { SubscriptionUsage } from "./use-agent-runtime";

/* What is left of a plan, as two short bars: for now, and this week. */

export type PlanBar = { key: "now" | "week"; label: string; left: number; until?: number };
/** Under this much, the bar takes the colour of "soon". */
export const LITTLE_LEFT = 15;

/** A week that counts the chosen family alone is the one that stops it first, so the fuller of the two is shown. */
export function planBars(usage: SubscriptionUsage | undefined, family?: string): PlanBar[] {
  const fullest = (span: UsedWindow["span"], whole: SubscriptionUsage["weekly"]) =>
    [...(whole ? [whole] : []), ...(usage?.windows ?? []).filter((window) => window.span === span && (!window.family || window.family === family))].reduce<SubscriptionUsage["weekly"]>(
      (most, window) => (!most || window.usedPercent > most.usedPercent ? window : most),
      undefined,
    );
  const bar = (key: PlanBar["key"], label: string, window: SubscriptionUsage["weekly"]) =>
    window ? [{ key, label, left: Math.max(0, Math.min(100, 100 - Math.round(window.usedPercent))), ...(window.resetsAt ? { until: window.resetsAt } : {}) }] : [];
  return [...bar("now", "Now", fullest("session", usage?.fiveHour)), ...bar("week", "Week", fullest("week", usage?.weekly))];
}

export function PlanLeft({ bars, now }: { bars: readonly PlanBar[]; now: number }) {
  return (
    <div className="plan-left" role="group" aria-label="Left on your plan">
      {bars.map(({ key, label, left, until }) => {
        const said = `${left}% left ${key === "now" ? "for now" : "this week"}${until && now ? `. Full again ${untilWords(until, now)}` : ""}`;
        return (
          <span key={key} className="plan-left-one" title={said}>
            <span aria-hidden>{label}</span>
            <span role="meter" aria-label={key === "now" ? "Left for now" : "Left this week"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={left} aria-valuetext={said} className="plan-left-bar">
              <span className={cn(left <= 0 ? "bg-[var(--danger)]" : left <= LITTLE_LEFT ? "bg-[var(--warning)]" : "bg-[var(--text-secondary)]")} style={{ width: `${left}%` }} />
            </span>
            <span aria-hidden className="tabular-nums">{left}%</span>
          </span>
        );
      })}
    </div>
  );
}
