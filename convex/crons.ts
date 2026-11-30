import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "reconcile-stale-spectra-runs",
  { minutes: 5 },
  internal.spectraRuns.reconcileStaleRuns,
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
// Model prices for AI cost (06, "AI"): Artificial Analysis, then OpenRouter.
crons.daily(
  "refresh-model-prices",
  { hourUTC: 0, minuteUTC: 30 },
  internal.aiCost.refreshPrices,
);
// The one retention sweeper (retention.ts): run compaction, version thinning,
// the 30-day Trash, left-behind claims, expired records and memory upkeep.
crons.daily(
  "nightly-sweeper",
  { hourUTC: 3, minuteUTC: 10 },
  internal.sweeper.night,
  {},
);
// Who used ten times the median yesterday: computers by calls, accounts by model tokens.
crons.daily(
  "cost-canary",
  { hourUTC: 5, minuteUTC: 15 },
  internal.costCanary.run,
  {},
);
// File bytes still in Convex storage go to R2 a budgeted few at a time (blobMover.ts).
crons.interval(
  "move-bytes-to-r2",
  { minutes: 15 },
  internal.blobMover.move,
  {},
);
// Push subscriptions that end within a day are renewed; lapsed ones come back with a catch-up (03, "Channels").
crons.interval(
  "renew-provider-channels",
  { hours: 6 },
  internal.providerChannels.renew,
  {},
);
// Calendar links (webcal and .ics) are fetched again every 6 hours for people still around (04, "Layers").
crons.interval(
  "refresh-calendar-links",
  { minutes: 30 },
  internal.calendarLayers.refreshLinks,
  {},
);
export default crons;
