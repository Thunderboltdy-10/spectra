/*
 * The Sunday review (docs/product/HOME.md, "The Sunday review"): which week a
 * day's review looks back on. Sunday reviews the week it ends; Monday still
 * shows it, for whoever wasn't here on Sunday. No other day has one.
 */

/** The Monday, "YYYY-MM-DD", that begins the week `day` reviews; null when the day has no review. */
export function reviewedWeek(day: string): string | null {
  const at = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(at)) return null;
  const weekday = new Date(at).getUTCDay();
  const back = weekday === 0 ? 6 : weekday === 1 ? 7 : null;
  return back === null ? null : new Date(at - back * 86_400_000).toISOString().slice(0, 10);
}
