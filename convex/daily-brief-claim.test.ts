/// <reference types="vite/client" />
import { afterEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
afterEach(() => vi.useRealTimers());

it("lets two devices a day apart take turns slowly, never rewrite each other's brief at once", async () => {
  vi.useFakeTimers();
  // An account old enough to have a brief whatever its setup.
  vi.setSystemTime(new Date("2026-10-01T11:00:00Z"));
  const t = convexTest(schema, modules);
  const identity = { subject: "student", email: "student@example.test", emailVerified: true };
  await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "school", verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Student", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
  });
  vi.setSystemTime(new Date("2026-12-10T11:00:00Z"));
  const claim = (day: string) => t.withIdentity(identity).mutation(api.dailyBriefs.claim, { day });
  expect(await claim("2026-12-10")).toBe(true);
  expect(await claim("2026-12-10")).toBe(false);
  // The next morning's brief never waits.
  expect(await claim("2026-12-11")).toBe(true);
  expect(await claim("2026-12-10")).toBe(false);
  vi.setSystemTime(new Date("2026-12-10T12:01:00Z"));
  expect(await claim("2026-12-10")).toBe(true);
});

it("keeps Sunday's review through Monday, makes a goal taken on a work once, and puts it away", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-01T11:00:00Z"));
  const t = convexTest(schema, modules);
  const identity = { subject: "student", email: "student@example.test", emailVerified: true };
  await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "school", verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Student", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
  });
  const me = t.withIdentity(identity);
  const today = (day: string) => me.query(api.dailyBriefs.today, { day });
  vi.setSystemTime(new Date("2026-12-13T08:00:00Z"));
  await me.mutation(api.dailyBriefs.claim, { day: "2026-12-13" });
  const week = "2026-12-07";
  await me.mutation(api.dailyBriefs.save, {
    day: "2026-12-13", recap: "", suggestions: [],
    review: { week, done: "You finished the report.", made: [], goals: [{ title: "Draft the History essay", why: "Due on Friday.", dueDay: "2026-12-18", first: "Write the opening" }] },
  });
  expect((await today("2026-12-13"))?.review?.goals).toHaveLength(1);

  // Monday, before and after its own brief is claimed and written.
  vi.setSystemTime(new Date("2026-12-14T08:00:00Z"));
  expect(await today("2026-12-14")).toMatchObject({ state: "absent", reviewed: true, review: { week } });
  await me.mutation(api.dailyBriefs.claim, { day: "2026-12-14" });
  await me.mutation(api.dailyBriefs.save, { day: "2026-12-14", recap: "", suggestions: [] });
  expect((await today("2026-12-14"))?.review?.done).toBe("You finished the report.");

  const taken = await me.mutation(api.dailyBriefs.takeGoal, { week, index: 0 });
  expect(await me.mutation(api.dailyBriefs.takeGoal, { week, index: 0 })).toBe(taken);
  expect(await me.query(api.workUnits.list, {})).toMatchObject([{ workUnitId: taken, title: "Draft the History essay", dueDay: "2026-12-18", next: { text: "Write the opening" } }]);
  expect((await today("2026-12-14"))?.review?.goals[0]).toMatchObject({ taken: true, workUnitId: taken });

  await me.mutation(api.dailyBriefs.closeReview, { week, closed: true });
  const put = await today("2026-12-14");
  expect(put?.reviewed).toBe(true);
  expect(put?.review).toBeUndefined();

  // Tuesday has none.
  vi.setSystemTime(new Date("2026-12-15T08:00:00Z"));
  await me.mutation(api.dailyBriefs.closeReview, { week, closed: false });
  await me.mutation(api.dailyBriefs.claim, { day: "2026-12-15" });
  expect((await today("2026-12-15"))?.review).toBeUndefined();
});

it("gives whoever joined at the week's end no review of a week that wasn't theirs", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T11:00:00Z"));
  const t = convexTest(schema, modules);
  const identity = { subject: "student", email: "student@example.test", emailVerified: true };
  await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "school", verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Student", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    await ctx.db.insert("accountPreferences", { accountId, scope: "account", scopeKey: "account", schemaVersion: 1, values: { integrations: { setupStatus: "done" } }, updatedAt: now });
  });
  const me = t.withIdentity(identity);
  vi.setSystemTime(new Date("2026-12-13T08:00:00Z"));
  expect(await me.mutation(api.dailyBriefs.claim, { day: "2026-12-13" })).toBe(true);
  const row = await me.query(api.dailyBriefs.today, { day: "2026-12-13" });
  expect(row).toMatchObject({ reviewed: true });
  expect(row?.review).toBeUndefined();
});
