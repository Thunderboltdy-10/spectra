import { query } from "./functions";
import type { Id } from "./_generated/dataModel";
import { requireSpectraActor } from "./spectraShared";
import { artifactCard } from "./orgTreeShared";

/*
 * The course documents a person's classes carry: each class workspace's
 * syllabus, assessment and IA guide, and command terms (workspaceSyllabus).
 * Making an agent offers these as sources, so a marking agent can read the
 * official criteria without anyone finding and uploading the PDF.
 */

const PART_ORDER = { assessment: 0, syllabus: 1, reference: 2 } as const;

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const workspaces = await ctx.db
      .query("spectraWorkspaces")
      .withIndex("by_account_status_activity", (q) => q.eq("ownerAccountId", actor._id).eq("status", "active"))
      .order("desc")
      .take(240);
    const rows: Array<{
      artifactId: Id<"spectraArtifacts">;
      title: string;
      part: keyof typeof PART_ORDER;
      courseId: string;
      level?: "SL" | "HL";
      workspaceTitle: string;
    }> = [];
    const seen = new Set<string>();
    for (const workspace of workspaces) {
      const syllabus = workspace.syllabus;
      if (!syllabus?.artifactId) continue;
      const parts = [["syllabus", syllabus.artifactId], ["assessment", syllabus.parts?.assessment], ["reference", syllabus.parts?.reference]] as const;
      for (const [part, id] of parts) {
        if (!id || seen.has(id)) continue;
        seen.add(id);
        // A guide is a long document: its card names it without reading it.
        const artifact = await artifactCard(ctx, id);
        if (!artifact?.syllabus || artifact.status !== "active" || artifact.ownerAccountId !== actor._id) continue;
        rows.push({
          artifactId: artifact._id,
          title: artifact.title,
          part,
          courseId: artifact.syllabus.id,
          ...(artifact.syllabus.level ? { level: artifact.syllabus.level } : {}),
          workspaceTitle: workspace.title,
        });
      }
    }
    return rows.sort((left, right) => PART_ORDER[left.part] - PART_ORDER[right.part] || left.title.localeCompare(right.title));
  },
});
