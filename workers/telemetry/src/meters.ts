/*
 * The usage charts' numbers (09): what Convex used to keep as `usageMeters`
 * rows, now summed here from `spectra:meter` lines (06, "Hot spots").
 * One shape for a school (split by person) and for every school (by school).
 */

import type { MeterRow } from "./store";

export type MeterSeries = {
  from: string;
  to: string;
  /** Only meters something measured: a missing one is "Not measured yet". */
  totals: Record<string, number>;
  series: Array<{ day: string; values: Record<string, number>; parts: Record<string, Record<string, number>> }>;
  /** Every school's AI tokens, ranked; only in the platform's view. */
  bySchool: Array<{ school: string; tokens: number }>;
  measuredFrom: string | null;
};

const TOKEN_METERS = new Set(["model_input_tokens", "model_output_tokens"]);

export function meterSeries(input: { from: string; to: string; rows: MeterRow[]; measuredFrom: string | null }): MeterSeries {
  const totals: Record<string, number> = {};
  const days = new Map<string, { values: Record<string, number>; parts: Record<string, Record<string, number>> }>();
  const schools = new Map<string, number>();
  for (const row of input.rows) {
    totals[row.meter] = (totals[row.meter] ?? 0) + row.quantity;
    const entry = days.get(row.day) ?? { values: {}, parts: {} };
    entry.values[row.meter] = (entry.values[row.meter] ?? 0) + row.quantity;
    // A school's view splits each day by person; what no one person used is "school".
    if (row.person) {
      const byPerson = (entry.parts[row.meter] ??= {});
      byPerson[row.person] = (byPerson[row.person] ?? 0) + row.quantity;
    }
    days.set(row.day, entry);
    if (!row.person && row.school && TOKEN_METERS.has(row.meter)) schools.set(row.school, (schools.get(row.school) ?? 0) + row.quantity);
  }
  return {
    from: input.from,
    to: input.to,
    totals,
    series: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, entry]) => ({ day, ...entry })),
    bySchool: [...schools].map(([school, tokens]) => ({ school, tokens })).sort((a, b) => b.tokens - a.tokens),
    measuredFrom: input.measuredFrom,
  };
}
