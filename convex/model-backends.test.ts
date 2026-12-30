/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";

/* The first model behind Spectra AI, left alone for a while when it can't answer (docs/ai/HARNESS.md). */

const modules = import.meta.glob("./**/*.ts");
const MINUTE = 60_000;
const key = "mark-1";

beforeEach(() => {
  vi.stubEnv("SUPER_ADMIN_EMAILS", "operator@example.test");
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 29, 9), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function setup() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    for (const name of ["operator", "student"])
      await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: 1, updatedAt: 1 });
  });
  const as = (name: string) => t.withIdentity({ subject: name, email: `${name}@example.test`, emailVerified: true });
  return { t, operator: as("operator"), student: as("student") };
}

it("is left alone, tried by one, and left alone for longer when that fails too", async () => {
  const { t } = await setup();
  const look = () => t.query(internal.modelBackends.look, { key });
  expect(await look()).toEqual({ open: true, due: false });
  await t.mutation(internal.modelBackends.failed, { key, reason: "credit", status: 402 });
  // Others find the same at the same moment: that is one failure.
  await t.mutation(internal.modelBackends.failed, { key, reason: "credit", status: 402 });
  expect(await look()).toEqual({ open: false, due: false });

  vi.setSystemTime(Date.now() + 15 * MINUTE);
  expect(await look()).toEqual({ open: false, due: true });
  expect(await t.mutation(internal.modelBackends.tryAgain, { key })).toEqual({ open: true, trying: true });
  expect(await t.mutation(internal.modelBackends.tryAgain, { key })).toEqual({ open: false });
  await t.mutation(internal.modelBackends.failed, { key, reason: "credit", status: 402 });
  vi.setSystemTime(Date.now() + 29 * MINUTE);
  expect(await look()).toEqual({ open: false, due: false });
  vi.setSystemTime(Date.now() + MINUTE);
  expect(await t.mutation(internal.modelBackends.tryAgain, { key })).toEqual({ open: true, trying: true });
  await t.mutation(internal.modelBackends.answered, { key });
  expect(await look()).toEqual({ open: true, due: false });
});

it("tries a new key at once, and waits as long as it is asked to", async () => {
  const { t } = await setup();
  await t.mutation(internal.modelBackends.failed, { key, reason: "busy", retryAfterMs: 40 * MINUTE });
  vi.setSystemTime(Date.now() + 39 * MINUTE);
  expect(await t.query(internal.modelBackends.look, { key })).toEqual({ open: false, due: false });
  expect(await t.query(internal.modelBackends.look, { key: "mark-2" })).toEqual({ open: false, due: true });
  expect(await t.mutation(internal.modelBackends.tryAgain, { key: "mark-2" })).toEqual({ open: true, trying: true });
});

it("takes one odd request for that, and three for more", async () => {
  const { t } = await setup();
  const refused = () => t.mutation(internal.modelBackends.failed, { key, reason: "request", status: 400 });
  await refused();
  await refused();
  expect(await t.query(internal.modelBackends.look, { key })).toEqual({ open: true, due: false });
  await refused();
  expect(await t.query(internal.modelBackends.look, { key })).toEqual({ open: false, due: false });
});

it("shows itself to the platform's operators only, who can have it tried now", async () => {
  const { t, operator, student } = await setup();
  await t.mutation(internal.modelBackends.failed, { key, reason: "spend_limit", status: 429 });
  expect(await student.query(api.modelBackends.status, {})).toBeNull();
  expect(await t.query(api.modelBackends.status, {})).toBeNull();
  expect(await operator.query(api.modelBackends.status, {})).toMatchObject({ open: false, reason: "spend_limit" });
  await expect(student.mutation(api.modelBackends.tryNow, {})).rejects.toThrow(/AUTH_OPERATOR_REQUIRED/);
  await operator.mutation(api.modelBackends.tryNow, {});
  expect(await t.query(internal.modelBackends.look, { key })).toEqual({ open: false, due: true });
});
