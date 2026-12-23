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
