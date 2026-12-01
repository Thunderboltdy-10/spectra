/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { personFromArgs, usageLine } from "./usageLog";
import { digest } from "./bridgeAuth";
import { verifyToken } from "../workers/telemetry/src/token";
import { meterLineOf, usageLineOf } from "../workers/telemetry/src/usage";

/*
 * Every Convex call names who it was for in one log line (06, "Convex"), and
 * the Costs tab's read token is one the telemetry Worker accepts (09).
 */

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "clerk_usage", email: "usage@example.test", emailVerified: true };

async function seed(ctx: MutationCtx) {
  const now = Date.now();
  const schoolId = await ctx.db.insert("schools", {
    name: "Usage school", slug: `usage-${crypto.randomUUID()}`, verifiedDomains: [], status: "active",
    timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
  });
  const accountId = await ctx.db.insert("accounts", {
    clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Usage",
    status: "active", createdAt: now, updatedAt: now,
  });
  await ctx.db.insert("schoolMemberships", {
    accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now,
  });
  return { accountId, schoolId };
}

const usageLines = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.flatMap((call) => (typeof call[0] === "string" && call[0].startsWith("spectra:usage ") ? [usageLineOf(call[0])] : []));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("usage lines", () => {
  it("are written only where the log stream is on", async () => {
    const t = convexTest(schema, modules);
    await t.run(seed);
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await t.withIdentity(identity).query(api.aiCost.mine, {});
    expect(usageLines(spy)).toEqual([]);
  });

  it("name the signed-in person a public function resolved", async () => {
    vi.stubEnv("SPECTRA_USAGE_LOG", "1");
    const t = convexTest(schema, modules);
    const { accountId, schoolId } = await t.run(seed);
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await t.withIdentity(identity).query(api.aiCost.mine, {});
    // The allowance is the school's, so reading it names the school too.
    expect(usageLines(spy)).toEqual([{ person: accountId, school: schoolId }]);
  });

  it("name the school once the person's membership is read", async () => {
    vi.stubEnv("SPECTRA_USAGE_LOG", "1");
    vi.stubEnv("SUPER_ADMIN_EMAILS", identity.email);
    const t = convexTest(schema, modules);
    const { accountId, schoolId } = await t.run(seed);
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await t.withIdentity(identity).mutation(api.telemetry.readToken, {});
    expect(usageLines(spy)).toEqual([{ person: accountId, school: schoolId }]);
  });

  it("count signed-out calls and system work apart", async () => {
    vi.stubEnv("SPECTRA_USAGE_LOG", "1");
    const t = convexTest(schema, modules);
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await expect(t.query(api.aiCost.mine, {})).rejects.toThrow(/sign in/i);
    await t.mutation(internal.sweeper.night, {});
    const lines = usageLines(spy);
    expect(lines[0]).toEqual({ person: "signed-out" });
    expect(lines[1]).toEqual({ person: "spectra" });
  });

  it("name a Bridge call's device owner, with no signed-in session", async () => {
    vi.stubEnv("SPECTRA_USAGE_LOG", "1");
    const t = convexTest(schema, modules);
    const credential = "a-device-credential-of-thirty-two-chars";
    const { accountId } = await t.run(async (ctx) => {
      const ids = await seed(ctx);
      const now = Date.now();
      await ctx.db.insert("bridgeDevices", {
        accountId: ids.accountId, name: "Laptop", platform: "windows", credentialHash: await digest(credential),
        protocolVersion: "1.0", appVersion: "0.3.0", pairedAt: now, lastSeenAt: now, state: "active",
      });
      return ids;
    });
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await t.query(api.bridgeSync.workSignal, { credential });
    // A device has no school of its own; the Worker joins the person.
    expect(usageLines(spy).at(-1)).toEqual({ person: accountId });
  });

  it("take an internal function's person from its arguments", () => {
    expect(personFromArgs({ accountId: "acc1" })).toBe("acc1");
    expect(personFromArgs({ ownerAccountId: "acc2", other: 1 })).toBe("acc2");
    expect(personFromArgs({})).toBeUndefined();
    expect(usageLineOf(usageLine({ person: "acc1", school: "sch1" }))).toEqual({ person: "acc1", school: "sch1" });
  });
});

describe("the Costs tab's read token", () => {
  it("is signed for superadmins in the Worker's format", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", identity.email);
    vi.stubEnv("TELEMETRY_URL", "http://127.0.0.1:8790/");
    vi.stubEnv("TELEMETRY_READ_SECRET", "a-read-secret-of-thirty-two-chars!!");
    const t = convexTest(schema, modules);
    await t.run(seed);
    const access = await t.withIdentity(identity).mutation(api.telemetry.readToken, {});
    expect(access?.url).toBe("http://127.0.0.1:8790");
    expect(await verifyToken("a-read-secret-of-thirty-two-chars!!", access!.token, Date.now())).toBe("superadmin");
    expect(await verifyToken("a-read-secret-of-thirty-two-chars!!", access!.token, access!.expiresAt + 1)).toBeNull();
  });

  it("is refused to everyone else, and absent where no Worker is set", async () => {
    vi.stubEnv("TELEMETRY_URL", "http://127.0.0.1:8790");
    vi.stubEnv("TELEMETRY_READ_SECRET", "a-read-secret-of-thirty-two-chars!!");
    const t = convexTest(schema, modules);
    await t.run(seed);
    await expect(t.withIdentity(identity).mutation(api.telemetry.readToken, {})).rejects.toThrow(/operator/i);
    vi.stubEnv("SUPER_ADMIN_EMAILS", identity.email);
    vi.stubEnv("TELEMETRY_URL", "");
    expect(await t.withIdentity(identity).mutation(api.telemetry.readToken, {})).toBeNull();
  });
});

describe("a school's read token", () => {
  it("reads that school's meters for its admin, and is refused to its students", async () => {
    vi.stubEnv("TELEMETRY_URL", "http://127.0.0.1:8790");
    vi.stubEnv("TELEMETRY_READ_SECRET", "a-read-secret-of-thirty-two-chars!!");
    const t = convexTest(schema, modules);
    const { accountId, schoolId } = await t.run(seed);
    await expect(t.withIdentity(identity).mutation(api.telemetry.readToken, { schoolId })).rejects.toThrow();
    await t.run(async (ctx) => {
      const membership = await ctx.db
        .query("schoolMemberships")
        .filter((q) => q.eq(q.field("accountId"), accountId))
        .first();
      await ctx.db.patch(membership!._id, { role: "school_admin" });
    });
    const access = await t.withIdentity(identity).mutation(api.telemetry.readToken, { schoolId });
    expect(await verifyToken("a-read-secret-of-thirty-two-chars!!", access!.token, Date.now())).toBe(`school:${schoolId}`);
    // A school admin never gets the platform's token.
    await expect(t.withIdentity(identity).mutation(api.telemetry.readToken, {})).rejects.toThrow(/operator/i);
  });
});

describe("meters", () => {
  const meterLines = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.flatMap((call) =>
      typeof call[0] === "string" && call[0].startsWith("spectra:meter ") ? [meterLineOf(call[0])] : [],
    );

  it("are log lines; only storage and AI tokens keep a ledger row, and no daily meter row is written", async () => {
    vi.stubEnv("SPECTRA_USAGE_LOG", "1");
    const t = convexTest(schema, modules);
    const { accountId, schoolId } = await t.run(seed);
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const base = { schoolId, accountId, sourceType: "test", occurredAt: Date.now() };
    await t.mutation(internal.metering.record, { ...base, category: "model_input_tokens", quantity: 120, idempotencyKey: "a" });
    await t.mutation(internal.metering.record, { ...base, category: "model_input_tokens", quantity: 120, idempotencyKey: "a" });
    await t.mutation(internal.metering.record, { ...base, category: "render_milliseconds", quantity: 900, idempotencyKey: "b" });
    expect(meterLines(spy)).toEqual([
      { person: accountId, school: schoolId, meter: "model_input_tokens", quantity: 120 },
      { person: accountId, school: schoolId, meter: "render_milliseconds", quantity: 900 },
    ]);
    const rows = await t.run(async (ctx) => ({
      events: (await ctx.db.query("meterEvents").collect()).map((event) => event.category),
      meters: (await ctx.db.query("usageMeters").collect()).length,
    }));
    expect(rows).toEqual({ events: ["model_input_tokens"], meters: 0 });
  });
});
