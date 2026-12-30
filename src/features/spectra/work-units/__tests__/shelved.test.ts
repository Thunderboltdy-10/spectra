import { describe, expect, it } from "vitest";
import { shelved, STAYS_MS, type WorkUnitRead } from "../work-unit-model";

const now = new Date(2026, 11, 29, 12).getTime();
const HOUR = 3_600_000;
const work = (workUnitId: string, status: "active" | "completed", hoursAgo: number) => ({ workUnitId, status, workedAt: now - hoursAgo * HOUR, updatedAt: now - hoursAgo * HOUR, links: [] }) as unknown as WorkUnitRead;
const ids = ({ going, completed }: ReturnType<typeof shelved>) => [going, completed].map((list) => list.map((unit) => unit.workUnitId));

describe("where works stand in their list", () => {
  it("puts what was finished these three days under what goes on, and the rest apart, latest first", () => {
    const units = [work("done-now", "completed", 1), work("old", "active", 90), work("new", "active", 2), work("done-yesterday", "completed", 24), work("long-ago", "completed", 400), work("last-week", "completed", 100)];
    expect(ids(shelved(units, { now }))).toEqual([["new", "old", "done-now", "done-yesterday"], ["last-week", "long-ago"]]);
  });

  it("goes by the day it was finished, not by what was touched since", () => {
    const units = [work("a", "completed", 1)];
    expect(ids(shelved(units, { now, finishedAt: { a: now - STAYS_MS } }))).toEqual([[], ["a"]]);
    expect(ids(shelved(units, { now, finishedAt: { a: now - STAYS_MS + 1 } }))).toEqual([["a"], []]);
  });

  it("keeps the place of one that has still to close, however long ago it was finished, and shows it below once it has", () => {
    const units = [work("a", "active", 3), work("b", "completed", 200), work("c", "active", 300)];
    expect(ids(shelved(units, { now, waiting: { b: true } }))).toEqual([["a", "b", "c"], []]);
    expect(ids(shelved(units, { now, seen: { b: true } }))).toEqual([["a", "c", "b"], []]);
  });
});
