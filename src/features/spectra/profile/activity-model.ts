import { dayStart, HOUR, SPAN_DAYS, USAGE_PARTS, usageByProject, type UsageHour, type UsagePart, type UsageSpan } from "../../../../shared/code-usage";
import { ownDay } from "../../../../shared/activity-counts";
import { VISUAL } from "../../../../shared/saved-visual";
import { presentNode } from "../artifacts/presentation";

/* What Your activity draws, worked out from the counts (docs/product/ACTIVITY.md). */

export type ActivitySpan = Exclude<UsageSpan, "day">;
export const ACTIVITY_SPANS: readonly ActivitySpan[] = ["week", "month", "quarter"];

export const PART_NAMES: Record<UsagePart, string> = { thread: "Threads", work: "Works", code: "Code", helper: "Helpers", background: "In the background" };

/** Midnight of the first day of the span. */
export const spanStart = (span: UsageSpan, now: number) => dayStart(now, 1 - SPAN_DAYS[span]);

/** Every token, bar by bar, by what it was used in. The parts keep their order and so their colour, whatever the amounts. */
export function tokensByPart(hours: readonly UsageHour[], span: ActivitySpan, now: number) {
  const { starts, series, bars } = usageByProject(hours, {}, span, now, (row) => (row.part ? { key: row.part, name: PART_NAMES[row.part] } : null));
  const parts = [...USAGE_PARTS, null].flatMap((part) => {
    const at = series.findIndex((one) => (one.owner?.key ?? null) === part);
    return at < 0 ? [] : [{ part, at }];
  });
  return {
    starts,
    total: series.reduce((sum, one) => sum + one.tokens, 0),
    parts: parts.map(({ part }) => part),
    bars: bars.map((bar) => parts.map(({ at }) => bar[at]!.tokens)),
  };
}

/** When tokens were first counted, if that was after the span began. */
export function countedFrom(hours: readonly UsageHour[], span: ActivitySpan, now: number) {
  const first = hours.reduce((least, row) => Math.min(least, row.hour * HOUR), Number.POSITIVE_INFINITY);
  return Number.isFinite(first) && dayStart(first) > spanStart(span, now) ? first : null;
}

export type ShelfPart = { key: string; label: string; glyph: ReturnType<typeof presentNode>["glyph"]; color: string; count: number; spines: number };

/** What they made as spines on a shelf: one for each while they fit, a share of the shelf after that, and never none. */
export function shelfOf(made: readonly { type: string; count: number }[], room: number): ShelfPart[] {
  const parts = new Map<string, ShelfPart>();
  for (const { type, count } of made) {
    const look = type === VISUAL ? presentNode("code", undefined, VISUAL) : presentNode(type);
    const known = parts.get(look.label);
    if (known) known.count += count;
    else parts.set(look.label, { key: type, label: look.label, glyph: look.glyph, color: look.color, count, spines: 0 });
  }
  const all = [...parts.values()].filter((part) => part.count > 0);
  const whole = all.reduce((sum, part) => sum + part.count, 0);
  const share = whole > room ? room / whole : 1;
  return all.map((part) => ({ ...part, spines: Math.max(1, Math.round(part.count * share)) })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export type CalendarDay = { day: number; /** Null: not here. */ hours: number | null; ahead: boolean };

/** Whole weeks from Monday, this one last. */
export function weeksOf(days: ReadonlyMap<number, number>, now: number, count: number): CalendarDay[][] {
  const today = ownDay(now);
  // Day 0, the first of 1970, was a Thursday.
  const monday = today - ((today + 3) % 7);
  return Array.from({ length: count }, (_, week) =>
    Array.from({ length: 7 }, (__, weekday) => {
      const day = monday - (count - 1 - week) * 7 + weekday;
      return { day, hours: days.get(day) ?? null, ahead: day > today };
    }),
  );
}

/** How deep a day is drawn, from 1 to 4; 0 is a day away. */
export const depthOf = (hours: number | null) => (hours === null ? 0 : hours <= 1 ? 1 : hours <= 3 ? 2 : hours <= 6 ? 3 : 4);

const STRETCH = 3;
const ENOUGH = 12;
/** The three hours in a row they are here most, once there is enough to say so. */
export function busiestHours(clock: readonly number[]): { from: number; to: number } | null {
  const whole = clock.reduce((sum, count) => sum + count, 0);
  if (whole < ENOUGH) return null;
  const sums = clock.map((_, from) => Array.from({ length: STRETCH }, (__, step) => clock[(from + step) % 24]!).reduce((sum, count) => sum + count, 0));
  const from = sums.indexOf(Math.max(...sums));
  return { from, to: (from + STRETCH) % 24 };
}
