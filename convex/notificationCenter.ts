import { query } from "./functions";
import { v } from "convex/values";
import { loadIncomingShareInvitations } from "./authority";
import { loadArtifactCommentNotifications } from "./artifactComments";
import { getAuthenticatedActor } from "./identityShared";
import { loadPlannerReminderNotifications } from "./plannerReminders";
import { loadTimetableReminderNotifications } from "./timetableReminders";
import { loadAnnouncementNotifications } from "./administration";
import { loadSourceDeleteNotices } from "./sourceDeletes";
import { loadSentCopyNotices } from "./sentCopies";
import { loadAssignmentNotices } from "./assignments";

export const listMine = query({
  args: {
    unreadOnly: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor)
      throw new Error(
        "AUTH_NO_SCHOOL: An active school membership is required.",
      );
    const [comments, planner, timetable, invitations, messages, sourceDeletes, sent, assigned] = await Promise.all([
      loadArtifactCommentNotifications(ctx, actor, args),
      loadPlannerReminderNotifications(ctx, actor, args),
      loadTimetableReminderNotifications(ctx, actor, args),
      loadIncomingShareInvitations(ctx, actor),
      loadAnnouncementNotifications(ctx, actor.accountId, args),
      loadSourceDeleteNotices(ctx, actor.accountId, args),
      loadSentCopyNotices(ctx, actor),
      loadAssignmentNotices(ctx, actor),
    ]);
    // Sharing notices are derived from the rows themselves: they settle when
    // the copy is opened, the hand-ins are seen or the returned work is read.
    const sharing = [
      ...sent.map((item) => ({ ...item, kind: "copy" as const })),
      ...assigned.map((item) => ({ ...item, kind: "assignment" as const })),
    ].sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
    return { comments, planner, timetable, invitations, messages, sourceDeletes, sharing };
  },
});
