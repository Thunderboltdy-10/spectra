/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api } from "./_generated/api";

/*
 * 09-admin.md, "What admins see, and what they never see": counts, times and
 * costs, never titles or content. Every query behind an admin page is read
 * with a school full of private titles, and none of them may come back.
 * Shared agents are left out on purpose: their names are published to the
 * school by their makers (Agents tab), so they are not private work.
 */

const modules = import.meta.glob("./**/*.ts");
const SECRET = "PRIVATE-TITLE";
const TOKEN = { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 };

beforeEach(() => vi.stubEnv("SUPER_ADMIN_EMAILS", "operator@example.test"));
afterEach(() => vi.unstubAllEnvs());

async function school() {
  const t = convexTest(schema, modules);
  for (const name of ["orgNodeCountByType", "orgNodeCountByWorkspace", "orgNodeCountByParent"]) aggregateTest.register(t, name);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Hillside", slug: "hillside", verifiedDomains: ["example.test"], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const person = async (clerkId: string, role?: "student" | "school_admin") => {
      const accountId = await ctx.db.insert("accounts", {
        clerkId, email: `${clerkId}@example.test`, emailVerified: true, name: clerkId, status: "active", createdAt: now, updatedAt: now,
      });
      if (role) await ctx.db.insert("schoolMemberships", { accountId, schoolId, role, status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const admin = await person("admin", "school_admin");
    const student = await person("student", "student");
    await person("operator");

    // Their work: an artifact, a thread with Spectra, an email and its digest.
    await ctx.db.insert("spectraArtifacts", {
      schoolId, ownerAccountId: student, blueprintKey: "document", title: `${SECRET} essay`, content: { text: `${SECRET} body` },
      textIndex: SECRET, tags: [], status: "active", createdAt: now, updatedAt: now,
    });
    const threadId = await ctx.db.insert("spectraThreads", {
      ownerAccountId: student, schoolId, title: `${SECRET} thread`, origin: "chat", status: "active", messageCount: 1, createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("spectraMessages", { threadId, schoolId, role: "user", content: `${SECRET} question`, createdAt: now });
    const connectionId = await ctx.db.insert("cloudConnections", {
      accountId: student, provider: "google", externalId: "ext-student", label: "Student", email: "student@example.test", token: TOKEN, state: "active",
      lastUsedAt: now, createdAt: now, updatedAt: now,
    });
    const mailboxId = await ctx.db.insert("mailboxes", {
      accountId: student, connectionId, provider: "google", address: "student@example.test", state: "active", unread: 1, version: 1, createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("mailDigest", {
      accountId: student, mailboxId, messageId: "m1", from: "teacher@example.test", subject: `${SECRET} mail`, snippet: `${SECRET} snippet`,
      lane: "needs_you", receivedAt: now, expiresAt: now + 86_400_000,
    });
    await ctx.db.insert("emailEnvelopes", {
      accountId: student, connectionId, to: [{ address: "friend@example.test" }], cc: [], bcc: [], subject: `${SECRET} draft`, bodyHtml: `<p>${SECRET}</p>`,
      attachments: [], state: "draft", attempts: 0, createdAt: now, updatedAt: now,
    });

    // Something to count, so the admin pages have rows to show.
    const month = new Date(now).toISOString().slice(0, 7);
    const zero = { input: 0, cachedInput: 0, output: 0, reasoning: 0 };
    await ctx.db.insert("aiUsageMonth", {
      accountId: student, schoolId, month, costMicros: 1_900_000, reportedCostMicros: 0, tokens: zero, ownCostMicros: 0, ownTokens: zero, runs: 3, updatedAt: now,
    });
    await ctx.db.insert("schoolGroups", {
      schoolId, name: "Chess club", type: "custom", source: "manual", status: "active", createdByAccountId: admin, createdAt: now, updatedAt: now,
    });
    return { schoolId, admin, student };
  });
  const as = (subject: string) => t.withIdentity({ subject, email: `${subject}@example.test`, emailVerified: true });
  return { t, ids, admin: as("admin"), operator: as("operator") };
}

it("never returns a title or content to a school admin", async () => {
  const { admin } = await school();
  const today = new Date().toISOString().slice(0, 10);
  const reads = await Promise.all([
    admin.mutation(api.administration.schoolOverview, { fromDay: today, toDay: today }),
    admin.query(api.administration.people, {}),
    admin.query(api.administration.groups, {}),
    admin.query(api.limits.school, {}),
    admin.query(api.lessons.schoolYear, {}),
    admin.query(api.calendarLayers.schoolCalendars, {}),
  ]);
  const people = reads[1] as Array<{ name: string; aiShare?: number }>;
  expect(people.find((person) => person.name === "student")?.aiShare).toBeCloseTo(0.95, 2);
  expect(JSON.stringify(reads)).not.toContain(SECRET);
});

it("never returns a title or content to the platform team", async () => {
  const { operator, ids } = await school();
  const today = new Date().toISOString().slice(0, 10);
  const reads = await Promise.all([
    operator.mutation(api.administration.platformOverview, { fromDay: today, toDay: today }),
    operator.mutation(api.administration.platformRequestInbox, {}),
    operator.query(api.limits.overview, {}),
    operator.query(api.telemetry.people, { ids: [ids.student, ids.admin] }),
    operator.query(api.telemetry.schools, { ids: [ids.schoolId] }),
  ]);
  expect(JSON.stringify(reads)).toContain("student");
  expect(JSON.stringify(reads)).not.toContain(SECRET);
});
