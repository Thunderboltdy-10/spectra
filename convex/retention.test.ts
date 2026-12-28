/// <reference types="vite/client" />
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import schema from "./schema";
import { CRON_WORK, RETENTION } from "./retention";
import { SWEEPER_TASKS } from "./sweeper";
import { HEARTBEAT_JOB_NAMES } from "./heartbeat";

/*
 * check:retention (docs/workspace/06-data.md, "Enforcement"): every table
 * has an entry, every index it names exists, every cron and sweeper task it
 * names exists, and every cron is named by an entry.
 */

type Table = { " indexes"(): Array<{ indexDescriptor: string }> };
const tables = schema.tables as unknown as Record<string, Table>;
const indexes = (table: string) => new Set((tables[table]?.[" indexes"]() ?? []).map((index) => index.indexDescriptor));
const cronSource = readFileSync(fileURLToPath(new URL("./crons.ts", import.meta.url)), "utf8");
// The heartbeat cron only starts the jobs heartbeat.ts names; those count as crons.
const crons = [
  ...[...cronSource.matchAll(/crons\.(?:interval|daily|weekly|monthly|cron)\(\s*"([a-z0-9-]+)"/g)].map((match) => match[1]!)
    .filter((name) => name !== "heartbeat"),
  ...HEARTBEAT_JOB_NAMES,
];
const entries = Object.entries(RETENTION) as Array<[string, (typeof RETENTION)[keyof typeof RETENTION]]>;

describe("check:retention", () => {
  it("has an entry for every table and none for a table that is gone", () => {
    expect(Object.keys(RETENTION).sort()).toEqual(Object.keys(tables).sort());
  });

  it("names only indexes that exist", () => {
    const wrong = entries.flatMap(([table, entry]) =>
      "due" in entry && entry.due && !indexes(table).has(entry.due) ? [`${table}.${entry.due}`] : [],
    );
    expect(wrong).toEqual([]);
    const wrongWork = Object.entries(CRON_WORK).flatMap(([cron, work]) =>
      indexes(work.table).has(work.due) ? [] : [`${cron}: ${work.table}.${work.due}`],
    );
    expect(wrongWork).toEqual([]);
  });

  it("gives every cron and sweeper entry a due index", () => {
    const missing = entries.flatMap(([table, entry]) =>
      (entry.by.startsWith("cron:") || entry.by.startsWith("sweeper:")) && !("due" in entry) ? [table] : [],
    );
    expect(missing).toEqual([]);
  });

  it("names only crons, sweeper tasks and tables that exist", () => {
    const wrong = entries.flatMap(([table, entry]) => {
      const [kind, name] = entry.by.split(":") as [string, string | undefined];
      if (kind === "cron" && !crons.includes(name!)) return [`${table}: ${entry.by}`];
      if (kind === "sweeper" && !(name! in SWEEPER_TASKS)) return [`${table}: ${entry.by}`];
      if (kind === "with" && !(name! in tables)) return [`${table}: ${entry.by}`];
      return [];
    });
    expect(wrong).toEqual([]);
    expect(Object.keys(CRON_WORK).filter((cron) => !crons.includes(cron))).toEqual([]);
  });

  it("accounts for every cron", () => {
    const named = new Set([
      ...entries.flatMap(([, entry]) => (entry.by.startsWith("cron:") ? [entry.by.slice(5)] : [])),
      ...Object.keys(CRON_WORK),
    ]);
    expect(crons.length).toBeGreaterThan(10);
    expect(crons.filter((cron) => !named.has(cron))).toEqual([]);
  });

  it("gives every sweeper task's tables an entry", () => {
    const used = new Set(entries.flatMap(([, entry]) => (entry.by.startsWith("sweeper:") ? [entry.by.slice(8)] : [])));
    // The maintenance task only starts other work, and an ended work's chats go the way any deleted thread goes.
    expect(Object.keys(SWEEPER_TASKS).filter((task) => task !== "maintenance" && task !== "works" && !used.has(task))).toEqual([]);
  });
});
