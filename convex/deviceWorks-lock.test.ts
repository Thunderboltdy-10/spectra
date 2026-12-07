/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import { WORK_STORAGE_LOCK_MS, workStorageLockedUntil } from "../shared/work-storage-lock";

const modules = import.meta.glob("./**/*.ts");
const owner = { subject: "work-lock-owner", email: "owner@work-lock.test", emailVerified: true };

async function seed(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Work Lock School",
      slug: `work-lock-${crypto.randomUUID()}`,
      verifiedDomains: ["work-lock.test"],
      status: "active",
      timezone: "Europe/Madrid",
      policyVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    const accountId = await ctx.db.insert("accounts", {
      clerkId: owner.subject,
      email: owner.email,
      emailVerified: true,
      name: "Owner",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("schoolMemberships", {
      accountId,
      schoolId,
      role: "student",
      status: "active",
      joinedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    return { accountId };
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("where artifacts are kept holds a week after a switch", () => {
  it("counts the week from the last switch only", () => {
    expect(workStorageLockedUntil(null)).toBeNull();
    expect(workStorageLockedUntil(1_000, 1_000 + WORK_STORAGE_LOCK_MS)).toBeNull();
    expect(workStorageLockedUntil(1_000, 2_000)).toBe(1_000 + WORK_STORAGE_LOCK_MS);
  });

  it("lets the first choice change, then refuses a second switch within the week", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const t = convexTest(schema, modules);
    await seed(t);
    const me = t.withIdentity(owner);

    // The first choice ever made sets no lock.
    await me.mutation(api.deviceWorks.choose, { storage: "device_backup" });
    expect((await me.query(api.deviceWorks.settings, {})).storageChangedAt).toBeNull();

    // A switch is allowed and starts the week.
    await me.mutation(api.deviceWorks.choose, { storage: "cloud" });
    const changedAt = (await me.query(api.deviceWorks.settings, {})).storageChangedAt;
    expect(changedAt).toEqual(expect.any(Number));

    // Choosing the same again is not a switch; neither is how often backups run.
    await me.mutation(api.deviceWorks.choose, { storage: "cloud" });
    await expect(me.mutation(api.deviceWorks.choose, { storage: "device_only" })).rejects.toThrow(/WORK_STORAGE_LOCKED/);
    expect((await me.query(api.deviceWorks.settings, {})).storage).toBe("cloud");

    // A week on, it can switch again.
    vi.setSystemTime(Date.now() + WORK_STORAGE_LOCK_MS + 1_000);
    await me.mutation(api.deviceWorks.choose, { storage: "device_only" });
    expect((await me.query(api.deviceWorks.settings, {})).storage).toBe("device_only");
  });

  it("keeps the number of computers someone said", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const me = t.withIdentity(owner);
    expect((await me.query(api.deviceWorks.settings, {})).computers).toBeNull();
    await me.mutation(api.deviceWorks.sayComputers, { computers: "several" });
    expect((await me.query(api.deviceWorks.settings, {})).computers).toBe("several");
  });
});
