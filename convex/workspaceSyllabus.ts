import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./orgNodeMutation";
import { createFolderNode, ensureWorkspaceNode, findNodesForSource, placeSourceNode, trashNode } from "./orgTreeShared";
import { buildArtifactTextIndex, defaultArtifactContent, defaultArtifactSchemaVersion } from "./spectraShared";
import { guideForCourse, type SyllabusPart } from "./syllabusContent";
import {
  syllabusById,
  syllabusForClass,
  syllabusVariant,
  type BundledSyllabus,
  type SyllabusLevel,
} from "../shared/syllabus";
import { SYLLABUS_BUNDLE_VERSION } from "../shared/syllabus/catalog.generated";

/*
 * A workspace that follows a course keeps its course documents in a Syllabus
 * folder pinned at the top: the syllabus itself, the assessment pages with the
 * internal assessment and its criteria, and the glossary of command terms.
 * A ManageBac class finds its course from the class's name; a workspace
 * someone makes picks one. They are read-only and their words are not copied
 * into them: whoever opens one reads the one shared copy of the official guide
 * (convex/syllabusContent.ts), so a student's first sync stores a few small
 * rows per class, not documents. A new syllabus version or a changed course
 * updates those rows in place. What the owner puts in the trash (a document
 * or the whole folder) is not brought back.
 */

const level = v.optional(v.union(v.literal("SL"), v.literal("HL")));
const PAGE = 100;
/** Bumped when the folder's layout changes, so every workspace is checked again once. */
const LAYOUT = "folder-4";
const STAMP = `${SYLLABUS_BUNDLE_VERSION}|${LAYOUT}`;
const FOLDER_NAME = "Syllabus";
/** Course documents were once dated 1 ms after 1970 to stay out of Recent; any date before 2001 is that. */
const EPOCH_FLOOR = Date.UTC(2001, 0, 1);

type Choice = { entry: BundledSyllabus; level?: SyllabusLevel };

function partTitle(choice: Choice, part: SyllabusPart, internal: boolean) {
  const course = `${choice.entry.title}${choice.level ? ` ${choice.level}` : ""}`;
  if (part === "assessment") return `${course} assessment${internal ? " and IA" : ""}`;
  if (part === "reference") return `${course} command terms and glossary`;
  return `${course} syllabus`;
}

function partSummary(choice: Choice, part: SyllabusPart) {
  if (part === "assessment") return "Papers, internal assessment and marking criteria, from the official guide";
  if (part === "reference") return "Command terms and subject terms, from the official guide";
  return [choice.entry.programme, choice.entry.firstAssessment ? `first assessment ${choice.entry.firstAssessment}` : null]
    .filter(Boolean)
    .join(", ");
}

/** The owner's live placement of a work, or whether they trashed it. */
async function placementOf(ctx: MutationCtx, workspace: Doc<"spectraWorkspaces">, artifactId: Id<"spectraArtifacts"> | undefined) {
  const artifact = artifactId ? await ctx.db.get(artifactId) : null;
  if (!artifact || artifact.status === "deleted") return { artifact: null, node: null, removed: Boolean(artifactId) };
  const nodes = (await findNodesForSource(ctx, "work", String(artifact._id))).filter(
    (node) => node.accountId === workspace.ownerAccountId,
  );
  const node = nodes.find((candidate) => candidate.deletedAt === undefined) ?? null;
  return { artifact, node, removed: nodes.length > 0 && !node };
}

/** The workspace's Syllabus folder: the one it has, a new one, or null when its owner trashed it. */
async function folderOf(ctx: MutationCtx, workspace: Doc<"spectraWorkspaces"> & { schoolId: Id<"schools"> }) {
  const known = workspace.syllabus?.folderId ? await ctx.db.get(workspace.syllabus.folderId) : null;
  if (known && known.accountId === workspace.ownerAccountId) {
    if (known.deletedAt !== undefined) return null;
    return known;
  }
  const home = await ensureWorkspaceNode(ctx, workspace);
  const folder = await createFolderNode(ctx, {
    accountId: workspace.ownerAccountId,
    schoolId: workspace.schoolId,
    name: FOLDER_NAME,
    parentId: home._id,
  });
  await ctx.db.patch(folder._id, { pinned: true });
  return folder;
}

async function createPart(
  ctx: MutationCtx,
  workspace: Doc<"spectraWorkspaces"> & { schoolId: Id<"schools"> },
  choice: Choice,
  part: SyllabusPart,
  title: string,
) {
  const now = Date.now();
  const summary = partSummary(choice, part);
  // A placeholder: the words are read from the shared guide (syllabusContent.ts).
  const content = defaultArtifactContent("document");
  const tags = ["syllabus"];
  return await ctx.db.insert("spectraArtifacts", {
    ownerAccountId: workspace.ownerAccountId,
    schoolId: workspace.schoolId,
    blueprintKey: "document",
    schemaVersion: defaultArtifactSchemaVersion("document"),
    title,
    summary,
    content,
    textIndex: buildArtifactTextIndex({ title, summary, content: { blocks: [] }, tags }),
    tags,
    status: "active",
    syllabus: { id: choice.entry.id, ...(choice.level ? { level: choice.level } : {}), version: choice.entry.version, part },
    createdFrom: { source: "workspace", workspaceId: workspace._id, contextSummary: "Course syllabus" },
    createdAt: now,
    updatedAt: now,
  } as never);
}

/** One course document: kept up to date in place, filed in the folder, or made. Null when its owner trashed it. */
async function ensurePart(
  ctx: MutationCtx,
  workspace: Doc<"spectraWorkspaces"> & { schoolId: Id<"schools"> },
  folder: Doc<"orgNodes">,
  choice: Choice,
  part: SyllabusPart,
  title: string,
  current: Id<"spectraArtifacts"> | undefined,
) {
  let placed = await placementOf(ctx, workspace, current);
  if (placed.removed) return { id: current, removed: true };
  // One moved onto a computer before course documents were shared holds its
  // own copy there: a fresh row takes its place, and the old one leaves the folder.
  if (placed.artifact?.storageHome === "device") {
    if (placed.node) await trashNode(ctx, placed.node);
    placed = { artifact: null, node: null, removed: false };
  }
  // Filed by Spectra, not worked on: dated when the account began, so it
  // never crowds what the person did lately and never reads as 1970.
  const account = await ctx.db.get(workspace.ownerAccountId);
  const filedAt = account?._creationTime ?? workspace._creationTime;
  const quiet = (at: number | undefined) => (at !== undefined && at > EPOCH_FLOOR ? Math.min(at, filedAt) : filedAt);
  let artifactId = placed.artifact?._id;
  if (placed.artifact) {
    const syllabus = { id: choice.entry.id, ...(choice.level ? { level: choice.level } : {}), version: choice.entry.version, part };
    if (JSON.stringify(placed.artifact.syllabus) !== JSON.stringify(syllabus) || placed.artifact.title !== title) {
      const summary = partSummary(choice, part);
      await ctx.db.patch(placed.artifact._id, {
        syllabus,
        title,
        summary,
        textIndex: buildArtifactTextIndex({ title, summary, content: { blocks: [] }, tags: placed.artifact.tags }),
        updatedAt: Date.now(),
      });
    }
  } else {
    artifactId = await createPart(ctx, workspace, choice, part, title);
  }
  const inFolder = placed.node?.parentId === folder._id;
  if (!inFolder || placed.node?.name !== title) {
    const node = await placeSourceNode(ctx, {
      accountId: workspace.ownerAccountId,
      schoolId: workspace.schoolId,
      kind: "work",
      sourceId: artifactId!,
      name: title,
      target: { parentId: folder._id },
      placedByAccountId: workspace.ownerAccountId,
      mayShare: true,
      typeKey: "document",
      pinned: false,
    });
    await ctx.db.patch(node._id, { activityAt: Math.min(quiet(node.activityAt), quiet(placed.node?.activityAt)) });
  } else if (placed.node && !(placed.node.activityAt! > EPOCH_FLOOR)) {
    // Filed before it was dated this way.
    await ctx.db.patch(placed.node._id, { activityAt: filedAt });
  }
  return { id: artifactId, removed: false };
}

/** Brings one workspace's Syllabus folder in line with its choice, the bundle and the stored guide. */
export async function ensureWorkspaceSyllabus(
  ctx: MutationCtx,
  workspaceId: Id<"spectraWorkspaces">,
  choose?: { syllabusId?: string; level?: SyllabusLevel; className?: string },
) {
  const workspace = await ctx.db.get(workspaceId);
  if (!workspace || workspace.status !== "active" || !workspace.schoolId) return { changed: false };
  if (!choose?.syllabusId && !choose?.className && workspace.syllabusBundle === STAMP) return { changed: false };
  const settled = async (patch: Partial<Doc<"spectraWorkspaces">> = {}) => {
    if (Object.keys(patch).length || workspace.syllabusBundle !== STAMP)
      await ctx.db.patch(workspace._id, { ...patch, syllabusBundle: STAMP });
  };
  const current = workspace.syllabus;
  let className = choose?.className;
  // The projected title is deliberately human-readable and loses the cohort
  // prefix (2527HistHL1). Read the original source only on a syllabus check.
  if (!choose?.syllabusId && workspace.starterKey === "managebac-class" && workspace.sourceContext?.sourceRecordId) {
    const source = await ctx.db.get(workspace.sourceContext.sourceRecordId);
    const normalized = source?.normalized as Record<string, unknown> | undefined;
    const raw = normalized?.name ?? normalized?.title;
    if (typeof raw === "string" && raw.trim()) className = raw;
  }
  const matched = className ? syllabusForClass(className) : null;
  let picked: { id: string; level?: SyllabusLevel } | null = null;
  if (choose?.syllabusId) picked = { id: choose.syllabusId, level: choose.level };
  else if (matched) picked = { id: matched.entry.id, level: matched.level ?? undefined };
  else if (current) picked = { id: current.id, level: current.level };
  const entry = picked ? syllabusById(picked.id) : null;
  // No syllabus fits, or its file was taken out: whatever is there stays.
  if (!picked || !entry) {
    await settled();
    return { changed: false };
  }
  const variant = syllabusVariant(entry, picked.level);
  const choice: Choice = { entry, level: variant.key === "all" ? undefined : variant.key };
  const sameChoice = current?.id === entry.id && current.level === choice.level;
  // The workspace carries the version and layout it was last brought to.
  // Unchanged checks read nothing else and write nothing.
  if (sameChoice && current.version === entry.version && current.folderId && workspace.syllabusBundle === STAMP) {
    return { changed: false };
  }
  const school = workspace as Doc<"spectraWorkspaces"> & { schoolId: Id<"schools"> };
  // A syllabus made before the folder, trashed by its owner: they did not want it.
  if (!current?.folderId && current?.artifactId && (await placementOf(ctx, workspace, current.artifactId)).removed) {
    await settled();
    return { changed: false };
  }
  const folder = await folderOf(ctx, school);
  if (!folder) {
    await settled({ syllabus: { ...current!, id: entry.id, ...(choice.level ? { level: choice.level } : { level: undefined }), version: entry.version } });
    return { changed: false };
  }
  const guide = await guideForCourse(ctx, entry.id);
  const areas = new Set(guide?.outline.map((item) => item.area) ?? []);
  const internal = Boolean(guide?.outline.some((item) => item.area === "assessment" && /internal assessment/i.test(item.title)));
  const syllabus = await ensurePart(ctx, school, folder, choice, "syllabus", partTitle(choice, "syllabus", internal), current?.artifactId);
  const parts: { assessment?: Id<"spectraArtifacts">; reference?: Id<"spectraArtifacts"> } = {};
  for (const part of ["assessment", "reference"] as const) {
    if (!areas.has(part)) continue;
    const made = await ensurePart(ctx, school, folder, choice, part, partTitle(choice, part, internal), current?.parts?.[part]);
    if (made.id) parts[part] = made.id;
  }
  await settled({
    syllabus: {
      id: entry.id,
      ...(choice.level ? { level: choice.level } : {}),
      ...(syllabus.id ? { artifactId: syllabus.id } : {}),
      version: entry.version,
      folderId: folder._id,
      parts,
    },
  });
  return { changed: true, artifactId: syllabus.id, folderId: folder._id };
}

export const ensure = internalMutation({
  args: {
    workspaceId: v.id("spectraWorkspaces"),
    syllabusId: v.optional(v.string()),
    level,
    className: v.optional(v.string()),
  },
  handler: async (ctx, args) =>
    ensureWorkspaceSyllabus(ctx, args.workspaceId, {
      syllabusId: args.syllabusId,
      level: args.level,
      className: args.className,
    }),
});

/**
 * After new syllabi are bundled and deployed, or the folder's layout changes:
 * brings every workspace that has one up to date, a page at a time.
 *   npx convex run workspaceSyllabus:refreshAll
 */
export const refreshAll = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("spectraWorkspaces")
      .paginate({ cursor: args.cursor ?? null, numItems: PAGE });
    let scheduled = 0;
    for (const workspace of page.page) {
      if (workspace.status !== "active" || workspace.syllabusBundle === STAMP) continue;
      const className = workspace.starterKey === "managebac-class" ? (workspace.sourceContext?.projectedTitle ?? workspace.title) : undefined;
      if (!workspace.syllabus && !className) continue;
      await ctx.scheduler.runAfter(0, internal.workspaceSyllabus.ensure, { workspaceId: workspace._id, className });
      scheduled += 1;
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.workspaceSyllabus.refreshAll, { cursor: page.continueCursor });
    return { scheduled, done: page.isDone };
  },
});

/**
 * Syllabus artifacts made before the words were shared still hold a full copy;
 * this empties them, a page at a time (reads fill the words in from the guide).
 *   npx convex run workspaceSyllabus:slimStored
 */
export const slimStored = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("spectraArtifacts").paginate({ cursor: args.cursor ?? null, numItems: PAGE });
    let slimmed = 0;
    const empty = defaultArtifactContent("document");
    for (const artifact of page.page) {
      if (!artifact.syllabus || artifact.storageHome === "device") continue;
      if (JSON.stringify(artifact.content) === JSON.stringify(empty)) continue;
      await ctx.db.patch(artifact._id, {
        content: empty,
        textIndex: buildArtifactTextIndex({ title: artifact.title, summary: artifact.summary, content: { blocks: [] }, tags: artifact.tags }),
      });
      slimmed += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.workspaceSyllabus.slimStored, { cursor: page.continueCursor });
    return { slimmed, done: page.isDone };
  },
});
