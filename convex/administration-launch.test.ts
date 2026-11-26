/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { bridgeKey, calendarFixture } from "../scripts/test-fixtures/managebac-calendar";

// These fixtures use fixed due dates, so the two-week task retention would treat them as long gone.
vi.mock("../shared/school-sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shared/school-sync")>();
  return { ...actual, taskExpiresAt: () => actual.TASK_KEPT_INDEFINITELY };
});

const modules = import.meta.glob("./**/*.ts");
// The fixture's task is due 2026-10-24; tasks already past when first seen
// stay in ManageBac, so the clock sits before it.
const FIXTURE_NOW = Date.parse("2026-10-01T00:00:00Z");
beforeEach(() => { vi.stubEnv("SPECTRA_CONNECTOR_BRIDGE_KEY", bridgeKey); vi.useFakeTimers({ toFake: ["Date"], now: FIXTURE_NOW }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("school administration launch evidence", () => {
  it("compares a person's actual saved planner and never returns another person's private copy", async () => {
    const f = await calendarFixture(modules, "school_admin");
    await f.sync();
    const planner = await f.plan();
    const conflictId = await f.t.run(async ctx => {
      const source = await ctx.db.query("externalRecords").first();
      await ctx.db.patch(planner!._id, { title: "My own title", content: { ...planner!.content as object, description: "My full local description" } });
      return ctx.db.insert("externalSyncConflicts", {
        integrationId: f.seed.integrationId, schoolId: f.seed.schoolId, syncRunId: f.seed.syncRunId, accountId: f.seed.accountId,
        recordId: source!._id, projectionType: "planner_task", projectionId: planner!._id,
        kind: "customization_overlap", oldSource: {}, newSource: {}, affectedLinks: [], suggestedActions: ["rebase"], status: "open", createdAt: Date.now(), updatedAt: Date.now(),
      });
    });
    expect(await f.user.query(api.managebac.conflictComparison, { conflictId })).toMatchObject({ state: "available", fields: { title: "My own title", description: "My full local description" } });
    const otherId = await f.t.run(ctx => ctx.db.insert("accounts", { clerkId: "other", email: "other@example.test", emailVerified: true, name: "Other", status: "active", createdAt: Date.now(), updatedAt: Date.now() }));
    await f.t.run(ctx => ctx.db.patch(conflictId, { accountId: otherId }));
    expect(await f.user.query(api.managebac.conflictComparison, { conflictId })).toEqual({ state: "private" });
    await f.t.run(async ctx => {
      const membership = await ctx.db.query("schoolMemberships").first();
      await ctx.db.patch(membership!._id, { role: "student" });
    });
    await expect(f.user.query(api.managebac.conflictComparison, { conflictId })).rejects.toThrow("INTEGRATION_CONFLICT_FORBIDDEN");
  });

  it("derives freshness from the configured SLA", async () => {
    const f = await calendarFixture(modules, "school_admin");
    await f.sync();
    const overview = () => f.user.mutation(api.administration.schoolOverview, { fromDay: "2026-10-01", toDay: "2026-10-31" });
    await f.t.run(ctx => ctx.db.patch(f.seed.integrationId, { lastSyncAt: Date.now() - 61 * 60_000 }));
    expect(await overview()).toMatchObject({ integration: { status: "connected", syncFreshness: "stale" } });
    await f.t.run(ctx => ctx.db.patch(f.seed.integrationId, { lastSyncAt: Date.now() }));
    expect(await overview()).toMatchObject({ integration: { syncFreshness: "current" } });
  });

  it("serves school feedback evidence only to the report's school admin", async () => {
    const f = await calendarFixture(modules, "school_admin");
    const feedbackId = await f.t.run(ctx => ctx.db.insert("feedbackReports", {
      schoolId: f.seed.schoolId, reporterAccountId: f.seed.accountId, category: "issue", sentiment: "negative",
      subject: "A broken page", message: "See the attached files", status: "new", visibility: "reporter_and_responders",
      pagePath: "/library", createdAt: Date.now(), updatedAt: Date.now(),
    }));
    expect(await f.user.query(api.administration.feedbackEvidence, { feedbackId })).toEqual({ feedbackId, pagePath: "/library", screenshotUrl: null, attachments: [] });
    const storageId = await f.t.run(ctx => ctx.storage.store(new Blob(["fixture evidence"], { type: "image/png" })));
    await f.t.run(ctx => ctx.db.patch(feedbackId, { screenshotStorageId: storageId, attachments: [{ storageId, name: "evidence.png", mediaType: "image/png", bytes: 16 }] }));
    expect(await f.user.query(api.administration.feedbackEvidence, { feedbackId })).toMatchObject({ screenshotUrl: expect.any(String), attachments: [{ name: "evidence.png", url: expect.any(String) }] });
    await f.t.run(ctx => ctx.db.patch(feedbackId, { schoolId: undefined }));
    await expect(f.user.query(api.administration.feedbackEvidence, { feedbackId })).rejects.toThrow("FEEDBACK_NOT_FOUND");
    await f.t.run(async ctx => {
      const membership = await ctx.db.query("schoolMemberships").first();
      await ctx.db.patch(membership!._id, { role: "student" });
    });
    await expect(f.user.query(api.administration.feedbackEvidence, { feedbackId })).rejects.toThrow("AUTH_SCHOOL_ADMIN_REQUIRED");
  });
});
