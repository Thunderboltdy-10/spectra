import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "reconcile-stale-spectra-runs",
  { minutes: 5 },
  internal.spectraRuns.reconcileStaleRuns,
  {},
);
// The catalog's artifact summaries catch up by themselves after a deploy (Agents can't list until they have).
crons.interval(
  "continue-catalog-summary-backfill",
  { minutes: 30 },
  internal.spectraArtifacts.continueSummaryBackfill,
  {},
);
// Workspace and folder counts rebuild by themselves after their key changes.
crons.interval(
  "continue-org-node-count-rebuild",
  { minutes: 30 },
  internal.orgNodeAggregates.continueCountRebuild,
  {},
);
crons.interval(
  "continue-school-record-summary-backfill",
  { minutes: 30 },
  internal.schoolRecordSummaries.continueBackfill,
  {},
);
// Auto school syncs whose own wake-up failed run without waiting for a visit.
crons.interval(
  "wake-overdue-school-syncs",
  { minutes: 15 },
  internal.managebac.wakeOverdueSyncs,
  {},
);
crons.interval(
  "sweep-stale-bridge-work",
  { minutes: 15 },
  internal.bridgeSync.sweepStaleBridgeWork,
  {},
);
crons.interval(
  "sweep-replica-truth",
  { minutes: 15 },
  internal.replicas.sweepReplicaTruth,
  {},
);
// Word, Excel and PowerPoint sends whose wake-up was lost run again.
crons.interval(
  "sweep-native-outbox",
  { minutes: 15 },
  internal.nativeOutbox.sweep,
  {},
);
// Notion and Google links whose wake-up was lost run again.
crons.interval(
  "sweep-cloud-sync",
  { minutes: 15 },
  internal.cloudSync.sweep,
  {},
);
// Google push channels used this week are renewed; pages gone for a month are unlinked.
crons.daily(
  "cloud-sync-daily",
  { hourUTC: 4, minuteUTC: 20 },
  internal.cloudSync.daily,
  {},
);
// Unfinished uploads go after an hour, attached files' bytes after two weeks.
crons.interval(
  "sweep-run-attachments",
  { hours: 1 },
  internal.runAttachmentSweep.sweep,
  {},
);
crons.interval(
  "free-finished-bridge-write-bases",
  { hours: 1 },
  internal.bridgeWriteBase.sweepFinishedBases,
  {},
);
crons.interval(
  "move-bridge-write-bases",
  { hours: 6 },
  internal.bridgeWriteBase.moveInlineBasesMigration,
  {},
);
crons.interval(
  "move-replica-projection-bases",
  { hours: 6 },
  internal.replicas.moveProjectionBasesMigration,
  {},
);
crons.interval(
  "compact-replica-fidelity-maps",
  { hours: 6 },
  internal.replicas.compactReplicaFidelityMigration,
  {},
);
crons.interval(
  "reconcile-legacy-replica-truth",
  { hours: 6 },
  internal.replicas.reconcileReplicaTruthMigration,
  {},
);
crons.interval(
  "safety-sweep-planner-reminders",
  { hours: 1 },
  internal.plannerReminders.safetySweep,
  {},
);
crons.interval(
  "safety-sweep-timetable-reminders",
  { hours: 1 },
  internal.timetableReminders.safetySweep,
  {},
);
crons.daily(
  "finish-analytics-read-models",
  { hourUTC: 2, minuteUTC: 40 },
  internal.analytics.advanceReadModels,
  {},
);
crons.daily(
  "maintain-artifact-snapshots",
  { hourUTC: 2, minuteUTC: 20 },
  internal.artifactSnapshots.maintain,
  {},
);
crons.interval(
  "deliver-school-announcements",
  { minutes: 5 },
  internal.administration.processScheduledAnnouncements,
  {},
);
crons.interval(
  "advance-school-lifecycle-jobs",
  { minutes: 10 },
  internal.administration.processLifecycleJobs,
  {},
);
crons.interval(
  "resume-account-erasures",
  { minutes: 15 },
  internal.accountErasure.resumeStalled,
  {},
);
crons.interval(
  "build-school-lifecycle-exports",
  { minutes: 10 },
  internal.administration.processLifecycleExports,
  {},
);
crons.interval(
  "maintain-semantic-index",
  { minutes: 30 },
  internal.semanticIndex.maintain,
  {},
);
crons.interval(
  "dispatch-morning-briefs",
  { minutes: 10 },
  internal.dailyBriefs.dispatchDue,
  {},
);
crons.daily(
  "sweep-expired-school-tasks",
  { hourUTC: 3, minuteUTC: 10 },
  internal.managebac.sweepExpiredTasks,
  {},
);
crons.daily(
  "sweep-collaboration-history",
  { hourUTC: 3, minuteUTC: 30 },
  internal.collaborationRetention.sweep,
  {},
);
crons.interval(
  "purge-expired-secret-nonces",
  { hours: 1 },
  internal.secretStore.purgeExpiredNonces,
  {},
);
crons.interval(
  "purge-bridge-discovery-digests",
  { hours: 6 },
  internal.bridgeSync.purgeDiscoveryDigests,
  {},
);
crons.interval(
  "sweep-staged-uploads",
  { hours: 1 },
  internal.stagedUploads.sweep,
  {},
);
// Who used ten times the median yesterday: computers by calls, accounts by model tokens.
crons.daily(
  "cost-canary",
  { hourUTC: 5, minuteUTC: 15 },
  internal.costCanary.run,
  {},
);
export default crons;
