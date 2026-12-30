/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { codeUnit, dropCodeProject } from "./codeProjects";
import schema from "./schema";

/* A code project works like a work, and is never listed as one (docs/workspace/12-code.md). */

const modules = import.meta.glob("./**/*.ts");
const person = (subject: string) => ({ subject, email: `${subject}@example.test`, emailVerified: true });

async function setup() {
  const t = convexTest(schema, modules);
  const { accountId, schoolId, item, essay } = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Code", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const account = async (name: string) => {
      const accountId = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const accountId = await account("ana");
    await account("ben");
    const artifact = async (blueprintKey: "code" | "document", title: string) => {
      const id = await ctx.db.insert("spectraArtifacts", { ownerAccountId: accountId, schoolId, blueprintKey, title, tags: [], content: {}, textIndex: title, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("spectraArtifactSummaries", { readModelVersion: 2, artifactId: id, ownerAccountId: accountId, schoolId, blueprintKey, status: "active", updatedAt: now, searchText: "", projection: { title, blueprintKey, status: "active" } });
      return id;
    };
    return { accountId, schoolId, item: await artifact("code", "Snake game"), essay: await artifact("document", "Essay") };
  });
  return { t, accountId, schoolId, item, essay, ana: t.withIdentity(person("ana")), ben: t.withIdentity(person("ben")) };
}

const place = { projectId: "p1", computer: "Desk" };

describe("a code project", () => {
  it("has one chat, the same each time, and is no work in any list", async () => {
    const { ana, ben, item, essay } = await setup();
    const first = await ana.mutation(api.codeProjects.open, { artifactId: item });
    expect(first.title).toBe("Snake game");
    expect(await ana.mutation(api.codeProjects.open, { artifactId: item })).toEqual(first);
    expect(await ana.query(api.codeProjects.list, {})).toMatchObject([{ artifactId: item, threadId: first.threadId, title: "Snake game", working: false, helpers: 0 }]);
    expect(await ana.query(api.workUnits.list, {})).toEqual([]);
    expect(await ana.query(api.workUnits.names, {})).toEqual([]);
    expect(await ben.query(api.codeProjects.list, {})).toEqual([]);
    expect(await ben.query(api.codeProjects.get, { artifactId: item })).toBeNull();
    await expect(ben.mutation(api.codeProjects.open, { artifactId: item })).rejects.toThrow();
    await expect(ana.mutation(api.codeProjects.open, { artifactId: essay })).rejects.toThrow("CODE_PROJECT_NOT_FOUND");
  });

  it("keeps where it is and how it starts, and forgets what is set to nothing", async () => {
    const { ana, item } = await setup();
    await ana.mutation(api.codeProjects.set, { artifactId: item, place, start: " npm run\ndev ", coauthor: false });
    expect(await ana.query(api.codeProjects.get, { artifactId: item })).toMatchObject({ place, start: "npm run dev", coauthor: false });
    await ana.mutation(api.codeProjects.set, { artifactId: item, start: null, coauthor: null });
    const now = await ana.query(api.codeProjects.get, { artifactId: item });
    expect([now?.place, now?.start, now?.coauthor]).toEqual([place, undefined, undefined]);
  });

  it("has one item for one folder, also when two were begun at the same moment", async () => {
    const { t, ana, accountId, schoolId, item } = await setup();
    const second = await t.run(async (ctx) => {
      const { _id, _creationTime, ...first } = (await ctx.db.get(item))!;
      const id = await ctx.db.insert("spectraArtifacts", first);
      const now = Date.now();
      await ctx.db.insert("spectraArtifactSummaries", { readModelVersion: 2, artifactId: id, ownerAccountId: accountId, schoolId, blueprintKey: "code", status: "active", updatedAt: now, searchText: "", projection: { title: "Snake game", blueprintKey: "code", status: "active" } });
      return id;
    });
    expect(await ana.mutation(api.codeProjects.set, { artifactId: item, place })).toEqual({ artifactId: item });
    expect(await ana.mutation(api.codeProjects.set, { artifactId: second, place })).toEqual({ artifactId: item });
    expect(await ana.query(api.codeProjects.list, {})).toHaveLength(1);
    // Another folder is another project.
    expect(await ana.mutation(api.codeProjects.set, { artifactId: second, place: { ...place, projectId: "p2" } })).toEqual({ artifactId: second });
    expect(await ana.query(api.codeProjects.list, {})).toHaveLength(2);
  });

  it("has helpers, each that changes files in its own copy, and tells a run of them", async () => {
    const { t, ana, accountId, schoolId, item } = await setup();
    await ana.mutation(api.codeProjects.set, { artifactId: item, place });
    const { threadId } = await ana.mutation(api.codeProjects.open, { artifactId: item });
    const executionId = crypto.randomUUID();
    const runId = await t.run((ctx) => ctx.db.insert("spectraAiRuns", { ownerAccountId: accountId, schoolId, sourceSurface: "chat", status: "running", phase: "reading", userPrompt: "Go", threadId, executionId, createdAt: Date.now(), updatedAt: Date.now() }));
    const helpers: Id<"spectraThreads">[] = [];
    for (let at = 0; at < 4; at += 1) helpers.push((await ana.mutation(api.helpers.ask, { runId, executionId, name: `Côté ${at}`, task: "Do a part", files: at !== 0 })).threadId);
    expect(await ana.query(api.workUnits.chatForRun, { threadId })).toMatchObject({ role: "main", work: { code: { artifactId: item, place } } });
    const chats = await Promise.all(helpers.map((threadId) => ana.query(api.workUnits.chatForRun, { threadId })));
    const copies = chats.map((chat) => (chat?.role === "helper" ? chat.helper.copyId : undefined));
    expect(copies[0]).toBeUndefined();
    expect(copies[1]).toMatch(/^co-te-1-[a-z0-9]{1,5}$/);
    expect(new Set(copies.slice(1)).size).toBe(3);
  });

  it("goes when its item is deleted for good, and is back when the item is opened again", async () => {
    const { t, ana, accountId, item } = await setup();
    const { threadId } = await ana.mutation(api.codeProjects.open, { artifactId: item });
    await t.run((ctx) => dropCodeProject(ctx, accountId, item));
    expect(await ana.query(api.codeProjects.list, {})).toEqual([]);
    expect((await t.run((ctx) => codeUnit(ctx, accountId, item)))?.threadsEndAt).toBeGreaterThan(Date.now());
    expect((await ana.mutation(api.codeProjects.open, { artifactId: item })).threadId).toBe(threadId);
  });

  it("is gone from Code while its item is in the Trash, and back when that is restored", async () => {
    const { t, ana, accountId, schoolId, item } = await setup();
    await ana.mutation(api.codeProjects.open, { artifactId: item });
    const nodeId = await t.run((ctx) => ctx.db.insert("orgNodes", { accountId, schoolId, parentId: null, kind: "work", sourceId: item, name: "Snake game", orderKey: "a", createdAt: Date.now(), updatedAt: Date.now() }));
    const listed = async () => [(await ana.query(api.codeProjects.list, {})).length, (await ana.query(api.codeProjects.get, { artifactId: item })) !== null];
    expect(await listed()).toEqual([1, true]);
    await ana.mutation(api.orgTree.trash, { nodeIds: [nodeId] });
    expect(await listed()).toEqual([0, false]);
    await ana.mutation(api.orgTree.restore, { nodeIds: [nodeId] });
    expect(await listed()).toEqual([1, true]);
  });
});
