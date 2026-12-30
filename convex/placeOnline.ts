import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation } from "./orgNodeMutation";
import { othersCanOpen } from "./placeMembers";
import { sendOnline } from "./placeOnlineShared";

/** Rows of the Library read in one go. */
const AT_ONCE = 500;
/** No Library folder holds more folders than this under it. */
const FOLDERS = 2_000;

/**
 * Looks through a folder or a space that was just shared, or moved into a
 * shared folder, for what is kept on a computer. A part at a time, so a large
 * one never holds anybody up.
 */
export const look = internalMutation({
  args: {
    accountId: v.id("accounts"),
    folders: v.optional(v.array(v.id("orgNodes"))),
    spaceId: v.optional(v.id("spectraWorkspaces")),
    artifactId: v.optional(v.id("spectraArtifacts")),
    cursor: v.optional(v.union(v.string(), v.null())),
    seen: v.optional(v.number()),
  },
  handler: async (ctx, { accountId, folders, spaceId, artifactId, cursor = null, seen = 0 }) => {
    if (artifactId) {
      const artifact = await ctx.db.get(artifactId);
      if (artifact && artifact.status !== "deleted" && (await othersCanOpen(ctx, artifact))) await sendOnline(ctx, [artifactId]);
      return null;
    }
    const found: Id<"spectraArtifacts">[] = [];
    const take = (sourceId: string | undefined) => {
      const id = sourceId ? ctx.db.normalizeId("spectraArtifacts", sourceId) : null;
      if (id) found.push(id);
    };
    if (spaceId) {
      const page = await ctx.db.query("orgNodes").withIndex("by_account_workspace", (q) => q.eq("accountId", accountId).eq("workspaceContextId", spaceId)).paginate({ cursor, numItems: AT_ONCE });
      // In a space only what was shared with it is anybody else's to open.
      for (const node of page.page) if (node.kind === "work" && node.deletedAt === undefined && node.accessProjection === true) take(node.sourceId);
      await sendOnline(ctx, found);
      if (!page.isDone) await ctx.scheduler.runAfter(0, internal.placeOnline.look, { accountId, spaceId, cursor: page.continueCursor });
      return null;
    }
    const [folderId, ...rest] = folders ?? [];
    const folder = folderId && (await ctx.db.get(folderId));
    if (!folderId) return null;
    let next = cursor;
    if (folder && folder.accountId === accountId && folder.deletedAt === undefined && folder.accessProjection !== false) {
      const page = await ctx.db.query("orgNodes").withIndex("by_account_parent_order", (q) => q.eq("accountId", accountId).eq("parentId", folderId)).paginate({ cursor, numItems: AT_ONCE });
      for (const node of page.page) {
        if (node.deletedAt !== undefined || node.accessProjection === false) continue;
        if (node.kind === "work") take(node.sourceId);
        else if (node.kind === "folder" && seen + rest.length < FOLDERS) rest.push(node._id);
      }
      next = page.isDone ? null : page.continueCursor;
    } else next = null;
    await sendOnline(ctx, found);
    const left = next ? [folderId, ...rest] : rest;
    if (left.length) await ctx.scheduler.runAfter(0, internal.placeOnline.look, { accountId, folders: left, cursor: next, seen: next ? seen : seen + 1 });
    return null;
  },
});
