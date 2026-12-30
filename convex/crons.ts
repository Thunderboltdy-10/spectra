import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// The frequent jobs (runs left stale, announcements, lifecycle jobs, briefs,
// lost wake-ups, semantic upkeep, calendar links) start from one heartbeat,
// on the clock, and only when they have work (heartbeat.ts).
crons.cron("heartbeat", "*/5 * * * *", internal.heartbeat.beat, {});

crons.interval(
  "sweep-replica-truth",
  { minutes: 15 },
  internal.replicas.sweepReplicaTruth,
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
// Jobs a run asked the person's device to do (deviceJobs.ts), an hour after.
crons.interval(
  "sweep-device-jobs",
  { hours: 1 },
  internal.deviceJobs.sweep,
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
// New bytes go straight to R2. What is still in Convex storage moves only when
// Pablo runs the one-off move (docs/RUNBOOK.md, "One-off jobs"), never on a timer.
// Push subscriptions that end within a day are renewed; lapsed ones come back with a catch-up (03, "Channels").
crons.interval(
  "renew-provider-channels",
  { hours: 6 },
  internal.providerChannels.renew,
  {},
);
export default crons;
