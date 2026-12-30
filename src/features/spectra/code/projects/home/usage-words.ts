import type { UsageProvider, UsageSpan } from "../../../../../../shared/code-usage";

export type UsageMeasure = "tokens" | "cost";

export const PROVIDER_NAMES: Record<UsageProvider, string> = { claude: "Claude", codex: "Codex", spectra: "Spectra AI" };

export const SPAN_NAMES: Record<UsageSpan, string> = { day: "24 hours", week: "7 days", month: "30 days", quarter: "90 days" };

const hourName = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dayName = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const weekdayName = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });

/** The hour or the day a row of the table stands for. */
export const pointName = (at: number, span: UsageSpan) => (span === "day" ? hourName : weekdayName).format(at);
/** The time a bar stands for: a week's are quarters of its days. */
export const barName = (at: number, span: UsageSpan) => (span === "week" ? `${weekdayName.format(at)}, from ${hourName.format(at)}` : pointName(at, span));
export const barMark = (at: number, span: UsageSpan) => (span === "day" ? hourName : dayName).format(at);

/** A share as it is read: never "0%" for something, nor "100%" while something else is there. */
export function shareWord(part: number, whole: number) {
  if (!whole || !part) return "0%";
  const share = (part / whole) * 100;
  if (share < 1) return "under 1%";
  if (share > 99 && share < 100) return "over 99%";
  return `${Math.round(share)}%`;
}
