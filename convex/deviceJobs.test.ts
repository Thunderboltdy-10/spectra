/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { MOST_AT_ONCE, OVER_AFTER_MS, QUIET_MS, TURNS } from "../shared/device-jobs";

const modules = import.meta.glob("./**/*.ts");
const NOW = Date.parse("2026-12-01T10:00:00Z");

async function setup() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "school", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: NOW, updatedAt: NOW });
    for (const name of ["ana", "ben"]) {
      const accountId = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", lastSeenAt: NOW, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: NOW, createdAt: NOW, updatedAt: NOW });
    }
  });
  const as = (name: string) => t.withIdentity({ subject: name, email: `${name}@example.test`, emailVerified: true });
  return { t, ana: as("ana"), ben: as("ben") };
}
type Person = Awaited<ReturnType<typeof setup>>["ana"];

const ask = (person: Person, key = "run:call", input: unknown = { code: "1" }) => person.mutation(api.deviceJobs.ask, { key, kind: "python", title: "A graph", input: JSON.stringify(input), files: [] });
const take = (person: Person, id: Id<"deviceJobs">, holder: string, turn = 0) => person.mutation(api.deviceJobs.take, { id, turn, holder, where: `${holder} on Windows` });
const outcome = (person: Person, id: Id<"deviceJobs">) => person.query(api.deviceJobs.outcome, { id });
const stored = (t: Awaited<ReturnType<typeof setup>>["t"], words: string) => t.run((ctx) => ctx.storage.store(new Blob([words])));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => vi.useRealTimers());

it("gives a job to one page only, and takes one answer from it", async () => {
  const { ana } = await setup();
  const { id } = await ask(ana);
  expect(await ana.query(api.deviceJobs.open, {})).toMatchObject([{ id, kind: "python", turn: 0 }]);
  const [first, second] = [await take(ana, id, "one"), await take(ana, id, "two")];
  expect(first).toMatchObject({ turn: 1, input: { code: "1" } });
  expect(second).toBeNull();
  expect(await ana.query(api.deviceJobs.open, {})).toEqual([]);
  // The one that came too late can't answer in the other's place.
  expect(await ana.mutation(api.deviceJobs.answer, { id, holder: "two", turn: 1, answer: "2", files: [] })).toBe(false);
  expect(await ana.mutation(api.deviceJobs.answer, { id, holder: "one", turn: 1, answer: "1", files: [] })).toBe(true);
  expect(await ana.mutation(api.deviceJobs.answer, { id, holder: "one", turn: 1, answer: "3", files: [] })).toBe(false);
  expect(await outcome(ana, id)).toMatchObject({ state: "done", answer: "1", where: "one on Windows" });
  // The same call again, after its worker was lost, finds the same job and its answer.
  expect((await ask(ana)).id).toBe(id);
});

it("shows and gives nothing of it to another account", async () => {
  const { t, ana, ben } = await setup();
  const { id } = await ask(ana);
  expect(await ben.query(api.deviceJobs.open, {})).toEqual([]);
  expect(await take(ben, id, "ben")).toBeNull();
  await take(ana, id, "one");
  expect(await ben.mutation(api.deviceJobs.answer, { id, holder: "one", turn: 1, answer: "x", files: [] })).toBe(false);
  await ben.mutation(api.deviceJobs.close, { id });
  expect(await ana.query(api.deviceJobs.mine, { id, holder: "one", turn: 1 })).toBe(true);
  expect(await ben.query(api.deviceJobs.follow, { id })).toBeNull();
  await ana.mutation(api.deviceJobs.answer, { id, holder: "one", turn: 1, answer: "1", files: [] });
  expect(await outcome(ben, id)).toBeNull();
  await expect(t.query(api.deviceJobs.open, {})).rejects.toThrow("AUTH_NOT_SIGNED_IN");
});

it("hands a job on when its page closes or goes quiet, and not round for ever", async () => {
  const { ana } = await setup();
  const { id } = await ask(ana);
  await take(ana, id, "one");
  // Not while the page is heard of.
  await ana.mutation(api.deviceJobs.handOn, { id, turn: 1 });
  expect(await ana.query(api.deviceJobs.follow, { id })).toMatchObject({ state: "doing" });
  expect(await ana.mutation(api.deviceJobs.letGo, { id, holder: "one", turn: 1 })).toBe(true);
  expect(await take(ana, id, "two", 1)).toMatchObject({ turn: 2 });
  // The first page wakes up again: it has nothing any more.
  expect(await ana.mutation(api.deviceJobs.still, { id, holder: "one", turn: 1 })).toBe(false);
  vi.advanceTimersByTime(QUIET_MS + 1);
  await ana.mutation(api.deviceJobs.handOn, { id, turn: 2 });
  expect(await take(ana, id, "three", 2)).toMatchObject({ turn: TURNS });
  await ana.mutation(api.deviceJobs.letGo, { id, holder: "three", turn: TURNS });
  expect(await outcome(ana, id)).toMatchObject({ state: "failed" });
  expect(await ana.query(api.deviceJobs.open, {})).toEqual([]);
});

it("ends a job nobody finished, and stops the page when the run doesn't want it any more", async () => {
  const { t, ana } = await setup();
  const { id } = await ask(ana);
  await take(ana, id, "one");
  vi.advanceTimersByTime(OVER_AFTER_MS + 1);
  await t.mutation(internal.deviceJobs.over, { id });
  expect(await outcome(ana, id)).toMatchObject({ state: "failed" });
  expect(await ana.mutation(api.deviceJobs.answer, { id, holder: "one", turn: 1, answer: "late", files: [] })).toBe(false);

  const other = await ask(ana, "run:other");
  await take(ana, other.id, "one");
  await ana.mutation(api.deviceJobs.close, { id: other.id });
  expect(await ana.query(api.deviceJobs.mine, { id: other.id, holder: "one", turn: 1 })).toBe(false);
});

it("holds input and answer to their size, and a loop to a number", async () => {
  const { ana } = await setup();
  await expect(ask(ana, "large", "x".repeat(200_001))).rejects.toThrow("DEVICE_JOB_TOO_LARGE");
  const { id } = await ask(ana);
  await take(ana, id, "one");
  await expect(ana.mutation(api.deviceJobs.answer, { id, holder: "one", turn: 1, answer: "x".repeat(400_001), files: [] })).rejects.toThrow("DEVICE_JOB_TOO_LARGE");
  for (let index = 1; index < MOST_AT_ONCE; index += 1) await ask(ana, `run:${index}`);
  await expect(ask(ana, "one more")).rejects.toThrow("DEVICE_JOBS_BUSY");
});

it("keeps files for the job alone, and lets them go with it", async () => {
  const { t, ana } = await setup();
  const given = await stored(t, "a,b\n1,2");
  const { id } = await ana.mutation(api.deviceJobs.ask, { key: "f", kind: "python", title: "t", input: "{}", files: [{ name: "../data.csv", mediaType: "text/csv", storageId: given }] });
  const work = await take(ana, id, "one");
  expect(work!.files).toMatchObject([{ mediaType: "text/csv", bytes: 7 }]);
  expect(work!.files[0]!.name).not.toContain("/");
  const made = await stored(t, "picture");
  await ana.mutation(api.deviceJobs.answer, { id, holder: "one", turn: 1, answer: "{}", files: [{ name: "figure-1.png", mediaType: "image/png", storageId: made }] });
  expect((await outcome(ana, id))!.files).toMatchObject([{ name: "figure-1.png" }]);
  const there = () => t.run(async (ctx) => (await ctx.db.system.query("_storage").collect()).map((file) => file._id));
  // What went along is gone with the answer; what came back stays until the run has long read it.
  expect(await there()).toEqual([made]);
  vi.advanceTimersByTime(61 * 60_000);
  await t.mutation(internal.deviceJobs.sweep, {});
  expect(await there()).toEqual([]);
});
