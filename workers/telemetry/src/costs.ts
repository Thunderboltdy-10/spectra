/*
 * The Costs tab's numbers (09, "Costs"): by service, by person and by day, in
 * dollars and in amounts, with the bills beside them for the monthly check.
 */

import { DOUBLES, zeroAmounts, type Amounts } from "./usage";
import type { Bill, DailyRow } from "./store";

export type Service = "convex" | "ai" | "ai_own" | "fly";

/** Own subscriptions are their own series and never part of Spectra's costs (06). */
export function serviceOf(row: { kind: string; source: string }): Service | null {
  if (row.kind === "convex") return "convex";
  if (row.kind === "ai") return row.source === "own_subscription" ? "ai_own" : "ai";
  if (row.kind === "gateway") return "fly";
  return null;
}

/** Who a call was for when it was for no person. */
export const NOT_A_PERSON = new Set(["spectra", "cached", "unattributed", "signed-out", "unresolved", ""]);

const add = (into: Amounts, row: Amounts) => {
  for (const name of DOUBLES) into[name] += row[name];
};

export type CostsReport = {
  from: string;
  to: string;
  services: Array<{ service: Service; amounts: Amounts }>;
  people: Array<{ person: string; school: string; micros: number; byService: Partial<Record<Service, number>> }>;
  callers: Array<{ caller: string; micros: number; calls: number }>;
  days: Array<{ day: string; byService: Partial<Record<Service, number>> }>;
  bills: Bill[];
  measuredFrom: string | null;
  /** Everyone measured in the range, not only those listed. */
  peopleCount: number;
};

const PEOPLE_SHOWN = 50;

export function costsReport(input: {
  from: string;
  to: string;
  byKind: DailyRow[];
  byPerson: DailyRow[];
  byDay: DailyRow[];
  bills: Bill[];
  measuredFrom: string | null;
}): CostsReport {
  const services = new Map<Service, Amounts>();
  for (const row of input.byKind) {
    const service = serviceOf(row);
    if (!service) continue;
    const sum = services.get(service) ?? zeroAmounts();
    add(sum, row);
    services.set(service, sum);
  }

  const people = new Map<string, { person: string; school: string; micros: number; byService: Partial<Record<Service, number>> }>();
  const callers = new Map<string, { caller: string; micros: number; calls: number }>();
  for (const row of input.byPerson) {
    const service = serviceOf(row);
    if (!service) continue;
    const person = row.person ?? "";
    if (NOT_A_PERSON.has(person)) {
      const caller = callers.get(person || "unattributed") ?? { caller: person || "unattributed", micros: 0, calls: 0 };
      if (service !== "ai_own") caller.micros += row.micros;
      caller.calls += row.calls;
      callers.set(caller.caller, caller);
      continue;
    }
    const entry = people.get(person) ?? { person, school: row.school ?? "", micros: 0, byService: {} };
    entry.byService[service] = (entry.byService[service] ?? 0) + row.micros;
    if (service !== "ai_own") entry.micros += row.micros;
    if (!entry.school && row.school) entry.school = row.school;
    people.set(person, entry);
  }

  const days = new Map<string, Partial<Record<Service, number>>>();
  for (const row of input.byDay) {
    const service = serviceOf(row);
    if (!service || !row.day) continue;
    const entry = days.get(row.day) ?? {};
    entry[service] = (entry[service] ?? 0) + row.micros;
    days.set(row.day, entry);
  }

  return {
    from: input.from,
    to: input.to,
    services: [...services].map(([service, amounts]) => ({ service, amounts })),
    people: [...people.values()].sort((a, b) => b.micros - a.micros).slice(0, PEOPLE_SHOWN),
    callers: [...callers.values()].sort((a, b) => b.micros - a.micros),
    days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, byService]) => ({ day, byService })),
    bills: input.bills,
    measuredFrom: input.measuredFrom,
    peopleCount: people.size,
  };
}

/** The months a range of days touches. */
export function monthsOf(from: string, to: string) {
  const months: string[] = [];
  let [year, month] = from.slice(0, 7).split("-").map(Number) as [number, number];
  const end = to.slice(0, 7);
  for (let guard = 0; guard < 24; guard++) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    months.push(key);
    if (key >= end) break;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}
