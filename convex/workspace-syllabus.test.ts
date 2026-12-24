/// <reference types="vite/client" />
import { describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { contentOf } from "./syllabusContent";

/* Two versions of one bundled syllabus, swapped between steps. */
const bundle = vi.hoisted(() => {
  const physics = (version: string, extra = "") => ({
    id: "physics",
    title: "Physics",
    programme: "IB Diploma Programme",
    levels: ["SL", "HL"],
    match: ["physics"],
    version,
    sections: [],
    markdown: `# A. Space, time and motion\n\n## A.1 Kinematics\n\n- Motion${extra}\n\n## A.4 Rigid bodies (HL)\n\n- Torque`,
  });
  return { current: [physics("v1")], physics, version: { value: "bundle-1" } };
});
vi.mock("../shared/syllabus/bundle.generated", () => ({
  get SYLLABUS_BUNDLE() {
    return bundle.current;
  },
}));
vi.mock("../shared/syllabus/catalog.generated", () => ({
  get SYLLABUS_BUNDLE_VERSION() {
    return bundle.version.value;
  },
  SYLLABUS_CATALOG: [],
}));

const modules = import.meta.glob("./**/*.ts");

function setupTest() {
  const t = convexTest(schema, modules);
  return t;
}

async function seed(t: ReturnType<typeof setupTest>, title: string) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Syllabus School", slug: `syllabus-${crypto.randomUUID()}`, verifiedDomains: [],
      status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const accountId = await ctx.db.insert("accounts", {
      clerkId: `clerk_${crypto.randomUUID()}`, email: "syllabus@example.test", emailVerified: true, name: "Syllabus",
      status: "active", createdAt: now, updatedAt: now,
    });
    const workspaceId = await ctx.db.insert("spectraWorkspaces", {
      ownerAccountId: accountId, schoolId, title, starterKey: "managebac-class", status: "active", defaultView: "cards",
      createdAt: now, updatedAt: now, lastActivityAt: now,
    });
    return { accountId, workspaceId };
  });
}

async function state(t: ReturnType<typeof setupTest>, workspaceId: Id<"spectraWorkspaces">) {
  return t.run(async (ctx) => {
    const workspace = (await ctx.db.get(workspaceId))!;
    const artifact = workspace.syllabus?.artifactId ? await ctx.db.get(workspace.syllabus.artifactId) : null;
    const nodes = artifact
      ? await ctx.db.query("orgNodes").withIndex("by_kind_source", (q) => q.eq("kind", "work").eq("sourceId", String(artifact._id))).collect()
      : [];
    const folder = workspace.syllabus?.folderId ? await ctx.db.get(workspace.syllabus.folderId) : null;
    const all = await ctx.db.query("spectraArtifacts").collect();
    const words = artifact ? JSON.stringify(await contentOf(ctx, artifact)) : "";
    return { workspace, artifact, nodes, folder, count: all.length, words };
  });
}

/** An official guide for physics, as scripts/import-syllabus-guides.ts stores one. */
async function seedGuide(t: ReturnType<typeof setupTest>) {
  await t.run(async (ctx) => {
    const syllabus = "A.1 Kinematics\nDescribe motion with $v = u + at$\n- Displacement and velocity\n- Acceleration";
    const assessment = "Internal assessment criteria\nResearch design, data analysis, conclusion and evaluation, each 6 marks.";
    const reference = "Glossary of command terms\nDescribe: give a detailed account.";
    await ctx.db.insert("syllabusGuides", {
      guideId: "physics",
      title: "Physics guide",
      outline: [
        { start: 0, end: 100, code: "A.1", title: "Kinematics", depth: 1, area: "syllabus" },
        { start: 100, end: 200, title: "Internal assessment criteria", depth: 1, area: "assessment" },
        { start: 200, end: 300, title: "Glossary of command terms", depth: 1, area: "reference" },
      ],
      sourceSha: "sha-1",
      importedAt: Date.now(),
    });
    await ctx.db.insert("syllabusGuideSegments", { guideId: "physics", start: 0, text: syllabus });
    await ctx.db.insert("syllabusGuideSegments", { guideId: "physics", start: 100, text: assessment });
    await ctx.db.insert("syllabusGuideSegments", { guideId: "physics", start: 200, text: reference });
    await ctx.db.insert("syllabusGuideCourses", { courseId: "physics", guideId: "physics" });
  });
}

describe("workspace syllabus", () => {
  it("files a matching class's syllabus, read-only, in a pinned Syllabus folder", async () => {
    const t = setupTest();
    const { workspaceId } = await seed(t, "Physics SL");
    await t.mutation(internal.workspaceSyllabus.ensure, { workspaceId, className: "Physics SL" });
    const { workspace, artifact, nodes, folder, words } = await state(t, workspaceId);
    expect(workspace.syllabus).toMatchObject({ id: "physics", level: "SL", version: "v1" });
    expect(workspace.syllabusBundle).toContain("bundle-1");
    expect(artifact).toMatchObject({ title: "Physics SL syllabus", blueprintKey: "document", syllabus: { id: "physics", level: "SL", version: "v1", part: "syllabus" } });
    expect(folder).toMatchObject({ kind: "folder", name: "Syllabus", pinned: true, workspaceContextId: workspaceId });
    // The words are not stored with each student: they come from the shared copy when read.
    expect(JSON.stringify(artifact!.content)).not.toContain("Kinematics");
    // Without a stored guide it shows the bundled overview; SL leaves the HL-only section out.
    expect(words).toContain("Kinematics");
    expect(words).not.toContain("Torque");
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ parentId: folder!._id, workspaceContextId: workspaceId });
  });

  it("stays out of the way of what the student did lately", async () => {
    const t = setupTest();
    const { accountId, workspaceId } = await seed(t, "Physics SL");
    const joined = Date.now() - 1000;
    const clerkId = await t.run(async (ctx) => {
      const { schoolId } = (await ctx.db.get(workspaceId))!;
      await ctx.db.insert("schoolMemberships", { schoolId: schoolId!, accountId, role: "student", status: "active", createdAt: joined, updatedAt: joined });
      return (await ctx.db.get(accountId))!.clerkId;
    });
    await t.mutation(internal.workspaceSyllabus.ensure, { workspaceId, className: "Physics SL" });
    const [syllabus] = (await state(t, workspaceId)).nodes;
    await t.run((ctx) => ctx.db.patch(syllabus!._id, { activityAt: joined }));
    const works = await t.withIdentity({ subject: clerkId, email: "syllabus@example.test", emailVerified: true }).query(api.orgTree.recentWorks, {});
    expect(works).toEqual([expect.objectContaining({ title: "Physics SL syllabus", activityAt: joined })]);
  });

  it("adds the assessment and IA and the command terms when the official guide is stored", async () => {
    const t = setupTest();
    await seedGuide(t);
    const { workspaceId } = await seed(t, "Physics HL");
    await t.mutation(internal.workspaceSyllabus.ensure, { workspaceId, className: "Physics HL" });
    const { workspace, words } = await state(t, workspaceId);
    expect(words).toContain("Displacement and velocity");
    const parts = await t.run(async (ctx) => {
      const assessment = (await ctx.db.get(workspace.syllabus!.parts!.assessment!))!;
      const reference = (await ctx.db.get(workspace.syllabus!.parts!.reference!))!;
      return {
        assessment: { title: assessment.title, words: JSON.stringify(await contentOf(ctx, assessment)) },
        reference: { title: reference.title, words: JSON.stringify(await contentOf(ctx, reference)) },
      };
    });
    expect(parts.assessment.title).toBe("Physics HL assessment and IA");
    expect(parts.assessment.words).toContain("Research design");
    expect(parts.reference.title).toBe("Physics HL command terms and glossary");
    expect(parts.reference.words).toContain("give a detailed account");
  });

  it("does nothing more for an unchanged syllabus, and updates the same documents when it changes", async () => {
    const t = setupTest();
    const { workspaceId } = await seed(t, "Physics HL");
    await t.mutation(internal.workspaceSyllabus.ensure, { workspaceId, className: "Physics HL" });
    const first = await state(t, workspaceId);
    await t.mutation(internal.workspaceSyllabus.ensure, { workspaceId, className: "Physics HL" });
    expect((await state(t, workspaceId)).count).toBe(first.count);

    bundle.current = [bundle.physics("v2", " and projectiles")];
    bundle.version.value = "bundle-2";
    await t.mutation(internal.workspaceSyllabus.ensure, { workspaceId, className: "Physics HL" });
    const second = await state(t, workspaceId);
    expect(second.artifact!._id).toBe(first.artifact!._id);
    expect(second.artifact!.syllabus).toMatchObject({ version: "v2" });
    expect(second.count).toBe(first.count);
    expect(second.words).toContain("projectiles");
    expect(second.words).toContain("Torque");
    bundle.current = [bundle.physics("v1")];
    bundle.version.value = "bundle-1";
  });

  it("leaves a class with no matching syllabus alone, and does not bring back a folder its owner trashed", async () => {
    const t = setupTest();
    const history = await seed(t, "History HL");
    await t.mutation(internal.workspaceSyllabus.ensure, { workspaceId: history.workspaceId, className: "History HL" });
    const none = await state(t, history.workspaceId);
    expect(none.workspace.syllabus).toBeUndefined();
    expect(none.count).toBe(0);

    const physics = await seed(t, "Physics HL");
    await t.mutation(internal.workspaceSyllabus.ensure, { workspaceId: physics.workspaceId, className: "Physics HL" });
    const placed = await state(t, physics.workspaceId);
    await t.run(async (ctx) => {
      await ctx.db.patch(placed.folder!._id, { deletedAt: Date.now() });
      for (const node of placed.nodes) await ctx.db.patch(node._id, { deletedAt: Date.now() });
    });
    bundle.current = [bundle.physics("v3")];
    await t.mutation(internal.workspaceSyllabus.ensure, { workspaceId: physics.workspaceId, className: "Physics HL" });
    const after = await state(t, physics.workspaceId);
    expect(after.count).toBe(placed.count);
    expect(after.folder!.deletedAt).toBeDefined();
    bundle.current = [bundle.physics("v1")];
  });
});
