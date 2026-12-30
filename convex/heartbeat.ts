/**
 * One cron instead of twelve. Every five minutes (on the clock) the heartbeat
 * asks each frequent job whether it has work, with one indexed read, and starts
 * only the ones that do, each still at its own pace. The jobs were crons that
 * ran on every tick to find nothing almost every time; a function call each.
 *
 * A probe lives beside its job and is never narrower than what the job reads,
 * so work a job would find is never skipped. Daily and hourly crons stay in
 * crons.ts.
 */
import type { FunctionReference } from "convex/server";
import { internal } from "./_generated/api";
import type { QueryCtx } from "./_generated/server";
import { internalMutation } from "./functions";
import { staleRunsDue } from "./spectraRuns";
import { lifecycleJobsDue, scheduledAnnouncementsDue } from "./administration";
import { briefsDue } from "./dailyBriefs";
import { overdueSyncsDue } from "./managebac";
import { staleBridgeWorkDue } from "./bridgeSync";
import { outboxSweepDue } from "./nativeOutbox";
import { cloudSweepDue } from "./cloudSync";
import { stalledErasuresDue } from "./accountErasure";
import { semanticUpkeepDue } from "./semanticIndex";
import { calendarLinksDue } from "./calendarLayers";
import { calendarsDue } from "./calendarWatch";
import { inboxesDue } from "./mailStore";
import { backgroundDue } from "./backgroundWork";
import { schedulesDue } from "./schedules";
import { helpersDue } from "./helpers";

export const HEARTBEAT_MS = 5 * 60_000;

type Job = {
  /** How often the job may run, in minutes: a multiple of the heartbeat's five. */
  every: 5 | 10 | 15 | 30;
  due: (ctx: Pick<QueryCtx, "db">, now: number) => Promise<boolean>;
  /** Called with no arguments. */
  run: FunctionReference<"mutation" | "action", "internal">;
};

export const HEARTBEAT_JOB_NAMES = [
  "reconcile-stale-spectra-runs", "deliver-school-announcements", "advance-school-lifecycle-jobs", "build-school-lifecycle-exports",
  "dispatch-morning-briefs", "wake-overdue-school-syncs", "sweep-stale-bridge-work", "sweep-native-outbox", "sweep-cloud-sync",
  "resume-account-erasures", "maintain-semantic-index", "refresh-calendar-links", "sweep-background-work",
  "check-calendars", "check-inboxes", "sweep-schedules", "start-waiting-helpers",
] as const;
export type HeartbeatJob = (typeof HEARTBEAT_JOB_NAMES)[number];

/**
 * Named as the crons they replaced (retention.ts refers to them by name).
 * Typed by hand: a type inferred from `internal` would make this module's
 * type depend on the API's, which is built from it.
 */
export const HEARTBEAT_JOBS: Record<HeartbeatJob, Job> = {
  "reconcile-stale-spectra-runs": { every: 5, due: staleRunsDue, run: internal.spectraRuns.reconcileStaleRuns },
  "deliver-school-announcements": { every: 5, due: scheduledAnnouncementsDue, run: internal.administration.processScheduledAnnouncements },
  "advance-school-lifecycle-jobs": { every: 10, due: lifecycleJobsDue, run: internal.administration.processLifecycleJobs },
  "build-school-lifecycle-exports": { every: 10, due: lifecycleJobsDue, run: internal.administration.processLifecycleExports },
  "dispatch-morning-briefs": { every: 10, due: briefsDue, run: internal.dailyBriefs.dispatchDue },
  // Auto school syncs whose own wake-up failed run without waiting for a visit.
  "wake-overdue-school-syncs": { every: 15, due: overdueSyncsDue, run: internal.managebac.wakeOverdueSyncs },
  "sweep-stale-bridge-work": { every: 15, due: staleBridgeWorkDue, run: internal.bridgeSync.sweepStaleBridgeWork },
  // Word, Excel and PowerPoint sends whose wake-up was lost run again.
  "sweep-native-outbox": { every: 15, due: outboxSweepDue, run: internal.nativeOutbox.sweep },
  // Notion and Google links whose wake-up was lost run again.
  "sweep-cloud-sync": { every: 15, due: cloudSweepDue, run: internal.cloudSync.sweep },
  "resume-account-erasures": { every: 15, due: stalledErasuresDue, run: internal.accountErasure.resumeStalled },
  "maintain-semantic-index": { every: 30, due: semanticUpkeepDue, run: internal.semanticIndex.maintain },
  // Calendar links (webcal and .ics) are fetched again every 6 hours for people still around (04, "Layers").
  "refresh-calendar-links": { every: 30, due: calendarLinksDue, run: internal.calendarLayers.refreshLinks },
  // Suggestions, working ahead and mail whose wake-up was lost run again.
  "sweep-background-work": { every: 5, due: backgroundDue, run: internal.backgroundWork.sweep },
  // Calendars nothing was heard of for a while: no pushes there, or one that never came.
  "check-calendars": { every: 10, due: calendarsDue, run: internal.calendarWatch.check },
  // Inboxes whose provider says nothing (Gmail), or whose push got lost, are read again.
  "check-inboxes": { every: 10, due: inboxesDue, run: internal.mailStore.checkInboxes },
  // Schedules whose wake-up or run was lost, and one-offs whose time is up.
  "sweep-schedules": { every: 5, due: schedulesDue, run: internal.schedules.sweep },
  // Helpers whose turn came without their hearing of it.
  "start-waiting-helpers": { every: 5, due: helpersDue, run: internal.helpers.sweep },
};

/**
 * The jobs whose turn this beat is. The beat is placed on its five-minute
 * slot, so a few seconds' lateness does not move a job to another slot.
 */
export function jobsOnBeat(now: number): HeartbeatJob[] {
  const slotMinutes = Math.round(now / HEARTBEAT_MS) * (HEARTBEAT_MS / 60_000);
  return HEARTBEAT_JOB_NAMES.filter((job) => slotMinutes % HEARTBEAT_JOBS[job].every === 0);
}

export const beat = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ started: HeartbeatJob[] }> => {
    const now = Date.now();
    const started: HeartbeatJob[] = [];
    for (const job of jobsOnBeat(now)) {
      const spec = HEARTBEAT_JOBS[job];
      if (!(await spec.due(ctx, now))) continue;
      await ctx.scheduler.runAfter(0, spec.run, {});
      started.push(job);
    }
    return { started };
  },
});
