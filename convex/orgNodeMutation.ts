import { syncTaskWorkProjection } from "./calendarTaskWork";
import {
  customCtx,
  customMutation,
} from "convex-helpers/server/customFunctions";
import { Triggers } from "convex-helpers/server/triggers";
import type { DataModel } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  internalMutation as rawInternalMutation,
  mutation as rawMutation,
} from "./functions";
import { tallyOrgNodeChange } from "./orgNodeTallies";
import {
  deleteResultCardSummary,
  projectResultCardRunSummary,
  projectRunTabSummary,
  RESULT_CARD_SUMMARY_READ_MODEL_VERSION,
  RUN_TAB_PROJECTION_VERSION,
  upsertResultCardSummary,
} from "./spectraRunProjection";
import { deleteArtifactSummary, upsertArtifactSummary } from "./orgTreeShared";
import { artifactsInPlace, bumpArtifacts, pushPolicyChange } from "./authorityShared";
import { sharedFoldersAbove } from "./placeAccess";
import { forgetPlace } from "./placeForgetting";
import { homeChanged, joinedSpace, linkedInWork, placedSomewhere, sendOnline } from "./placeOnlineShared";
import { enqueueNativeOutbox } from "./nativeOutbox";
import { noteCloudChange } from "./cloudSyncShared";
import { settleForCopy } from "./agreedConflicts";
import { isSyncableNativeFormat } from "../shared/native-formats";
import { syncAnalyticsRun } from "./analyticsReadModels";
import {
  plannerReminderSourceChanged,
  plannerReminderSourceGeneration,
} from "./plannerReminders";
import {
  timetableReminderSourceChanged,
  timetableReminderSourceGeneration,
  timetableReminderUserStateChanged,
  timetableReminderUserStateGeneration,
} from "./timetableReminders";
import { reconcileDurablePayloadOwners, durablePayloadReferences } from "./durablePayloadOwnership";
import {
  deleteCalendarArtifactReadModels,
  syncCalendarMigrationFromMigration,
  syncCalendarMigrationReadModel,
  syncPlannerTaskReadModels,
  syncPlannerTaskScheduleState,
  syncPlannerTaskSourceProjection,
  upsertCalendarItemReadModel,
  deleteCalendarItemReadModel,
  stampCalendar,
  stampForClassChoice,
  stampForSchoolRecord,
} from "./calendarReadModels";
import { applySemanticTrigger, SEMANTIC_TRIGGERS } from "./semanticSources";
import { syncSchoolRecordSummary } from "./schoolRecordSummaries";
import { syncExternalRecordHead, unsettleForProjection } from "./externalRecordHeads";
import { needsYouForBridgeWrite, needsYouForCloudBinding, needsYouForConflict, needsYouForFolderOp, needsYouForNativeOutbox } from "./needsYou";
import { sourceDeleteRestored } from "./sourceDeletesShared";
import { forgetWithThread } from "./agentForgetting";
import { stampLibraryChange } from "./libraryIndexShared";
import { tuckEmptiedSyncedRoot } from "./syncedRootTuck";
import { contentSize, payloadSize, setNodeSize } from "./nodeSize";
import { noteArtifactNews, noteItemNews, noteNews } from "./backgroundWork";
import { WRITING_SETTLE_MS } from "../shared/background-work";

const triggers = new Triggers<DataModel>();
triggers.register("externalRecords", async (ctx, change) => {
  await syncSchoolRecordSummary({ db: ctx.innerDb }, change.id, change.oldDoc, change.newDoc);
  await syncExternalRecordHead(ctx.innerDb, change.id, change.oldDoc, change.newDoc);
  await stampForSchoolRecord({ db: ctx.innerDb }, change.oldDoc, change.newDoc);
});
triggers.register("managebacClassSelections", async (ctx, change) => {
  await stampForClassChoice({ db: ctx.innerDb }, change.oldDoc, change.newDoc);
});
// What someone attached to a lesson shows on the lesson.
triggers.register("outsideItemLinks", async (ctx, change) => {
  const link = change.newDoc ?? change.oldDoc;
  if (link?.key.startsWith("lesson:")) await stampCalendar({ db: ctx.innerDb }, link.accountId);
});
triggers.register("externalProjections", async (ctx, change) => {
  await unsettleForProjection(ctx.innerDb, change.oldDoc, change.newDoc);
});
for (const table of ["spectraArtifacts", "spectraArtifactVersions", "artifactSnapshotObjects", "artifactImportJobs", "changeGroups", "workReplicas", "bridgeWriteRequests", "syncConflicts", "collaborationUpdates", "collaborationSnapshots"] as const) {
  triggers.register(table, async (ctx, change) => {
    if (change.oldDoc && change.newDoc && JSON.stringify([...durablePayloadReferences(change.oldDoc)].sort()) === JSON.stringify([...durablePayloadReferences(change.newDoc)].sort())) return;
    await reconcileDurablePayloadOwners({ ...ctx, db: ctx.innerDb }, table, String(change.id), change.newDoc);
  });
}
// Needs you is raised and cleared by its causes, so the list never drifts from them (needsYou.ts).
triggers.register("syncConflicts", async (ctx, change) => {
  await needsYouForConflict({ db: ctx.innerDb }, change.id, change.oldDoc, change.newDoc);
});
triggers.register("workReplicas", async (ctx, change) => {
  await settleForCopy(ctx, change.oldDoc, change.newDoc);
  const copy = change.newDoc;
  if (copy?.kind === "cloud" && copy.payloadRef && copy.payloadRef !== change.oldDoc?.payloadRef)
    await setNodeSize(ctx.innerDb, copy.workId, await payloadSize(ctx.innerDb, copy.payloadRef));
});
triggers.register("cloudBindings", async (ctx, change) => {
  await needsYouForCloudBinding({ db: ctx.innerDb }, change.id, change.oldDoc, change.newDoc);
});
triggers.register("bridgeFolderOps", async (ctx, change) => {
  await needsYouForFolderOp({ db: ctx.innerDb }, change.id, change.oldDoc, change.newDoc);
});
triggers.register("nativeOutbox", async (ctx, change) => {
  await needsYouForNativeOutbox({ db: ctx.innerDb }, change.id, change.oldDoc, change.newDoc);
});
triggers.register("bridgeWriteRequests", async (ctx, change) => {
  await needsYouForBridgeWrite({ db: ctx.innerDb }, change.id, change.oldDoc, change.newDoc);
});

function projectedRunChanged(
  previous: Parameters<typeof projectRunTabSummary>[0] | null | undefined,
  next: Parameters<typeof projectRunTabSummary>[0],
  card: boolean,
) {
  if (!previous) return true;
  const previousProjection = card
    ? projectResultCardRunSummary(previous)
    : projectRunTabSummary(previous);
  const nextProjection = card
    ? projectResultCardRunSummary(next)
    : projectRunTabSummary(next);
  // Lease and heartbeat maintenance are intentionally not observable in the
  // compact tab/card projections. Do not reopen dependent rows for them.
  const withoutHeartbeat = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return value;
    const copy = { ...(value as Record<string, unknown>) };
    delete copy.updatedAt;
    return copy;
  };
  return (
    JSON.stringify(withoutHeartbeat(previousProjection)) !==
    JSON.stringify(withoutHeartbeat(nextProjection))
  );
}
// Workspace tallies move only when a node starts or stops being a live card there (orgNodeTallies.ts).
triggers.register("orgNodes", async (ctx, change) => {
  await tallyOrgNodeChange(ctx.innerDb, change.oldDoc, change.newDoc);
});

// Every change to a Library row is stamped, and a removal leaves a marker, so a
// device's index catches up with one query (libraryIndex.ts).
triggers.register("orgNodes", async (ctx, change) => {
  await stampLibraryChange({ db: ctx.innerDb }, change.id, change.oldDoc, change.newDoc);
});

// Emptied synced folders: moving the last thing out of a synced folder's top
// leaves no empty shell in the Library. The folder is tucked (still synced,
// still in Connections, still opened by its link) until something lands at its
// top again. Trashing is not moving: a folder emptied into the Trash stays.
triggers.register("orgNodes", async (ctx, change) => {
  await tuckEmptiedSyncedRoot(ctx.innerDb, change.oldDoc, change.newDoc);
});

// A work restored from the Trash settles the notice that said its source deleted it.
triggers.register("orgNodes", async (ctx, change) => {
  const node = change.newDoc;
  if (node?.kind !== "work" || !node.sourceId || change.oldDoc?.deletedAt === undefined || node.deletedAt !== undefined) return;
  const id = ctx.innerDb.normalizeId("spectraArtifacts", node.sourceId);
  if (id) await sourceDeleteRestored({ db: ctx.innerDb }, id);
});

// Moved out of a shared folder, kept private in one or put in Trash: who can
// open it changed, and whoever has it open hears of it now (placeAccess.ts).
triggers.register("orgNodes", async (ctx, change) => {
  const { oldDoc, newDoc } = change;
  const node = newDoc ?? oldDoc;
  if (!oldDoc || !node || (node.kind !== "work" && node.kind !== "folder")) return;
  const db = { ...ctx, db: ctx.innerDb };
  if (!newDoc) {
    if (oldDoc.kind === "folder" && oldDoc.sharedAt !== undefined) await forgetPlace(db, "folder", oldDoc._id);
    return;
  }
  if (oldDoc.parentId === newDoc.parentId && oldDoc.deletedAt === newDoc.deletedAt && (oldDoc.accessProjection === false) === (newDoc.accessProjection === false)) return;
  const shared = new Set([...(await sharedFoldersAbove(db, oldDoc.parentId, node.accountId)), ...(await sharedFoldersAbove(db, newDoc.parentId, node.accountId))].map((folder) => folder._id));
  if (newDoc.sharedAt !== undefined) shared.add(newDoc._id);
  if (!shared.size) return;
  const artifactId = node.kind === "work" && node.sourceId ? ctx.innerDb.normalizeId("spectraArtifacts", node.sourceId) : null;
  await bumpArtifacts(db, node.kind === "folder" ? await artifactsInPlace(db, "folder", node._id) : artifactId ? [artifactId] : [], node.accountId);
  await pushPolicyChange(db, [], [...shared].map((id) => `folder:${id}`));
});

// In a shared place now, whoever put it there: what is kept on a computer goes
// online for the others (placeOnlineShared.ts).
triggers.register("orgNodes", async (ctx, change) => {
  await placedSomewhere({ db: ctx.innerDb, scheduler: ctx.scheduler }, change.oldDoc, change.newDoc);
});
triggers.register("workUnits", async (ctx, change) => {
  await linkedInWork({ db: ctx.innerDb, scheduler: ctx.scheduler }, change.oldDoc, change.newDoc);
});
triggers.register("sharedPlaceItems", async (ctx, change) => {
  if (change.newDoc && !change.oldDoc) await sendOnline({ db: ctx.innerDb }, [change.newDoc.artifactId]);
});
triggers.register("accessGrants", async (ctx, change) => {
  await joinedSpace({ db: ctx.innerDb, scheduler: ctx.scheduler }, change.oldDoc, change.newDoc);
});
triggers.register("spectraArtifacts", async (ctx, change) => {
  await homeChanged({ db: ctx.innerDb, scheduler: ctx.scheduler }, change.id, change.oldDoc, change.newDoc);
});

// Trashing or restoring a task's place takes its calendar entry with it.
triggers.register("orgNodes", async (ctx, change) => {
  const node = change.newDoc ?? change.oldDoc;
  if (node?.kind !== "work" || !node.sourceId || change.oldDoc?.deletedAt === change.newDoc?.deletedAt) return;
  const id = ctx.innerDb.normalizeId("spectraArtifacts", node.sourceId);
  const artifact = id ? await ctx.innerDb.get(id) : null;
  if (artifact?.blueprintKey === "planner_task") await syncTaskWorkProjection({ db: ctx.innerDb }, artifact);
});

/** Test-only I/O counters for heartbeat short-circuit proofs (W9-02 / F3). */
export const runProjectionTriggerIo = {
  tabCollects: 0,
  cardSummaryCollects: 0,
  reset() {
    this.tabCollects = 0;
    this.cardSummaryCollects = 0;
  },
};

triggers.register("spectraAiRuns", async (ctx, change) => {
  await syncAnalyticsRun({ db: ctx.innerDb }, change.id, change.oldDoc, change.newDoc);
  if (!change.newDoc) return;
  const updateTabs = projectedRunChanged(change.oldDoc, change.newDoc, false);
  const updateCards = projectedRunChanged(change.oldDoc, change.newDoc, true) ||
    change.oldDoc?.ownerAccountId !== change.newDoc.ownerAccountId ||
    change.oldDoc?.schoolId !== change.newDoc.schoolId;
  const runSummary = projectRunTabSummary(change.newDoc);
  if (updateTabs) {
    runProjectionTriggerIo.tabCollects += 1;
    const tabs = await ctx.innerDb
      .query("spectraRunTabs")
      .withIndex("by_run", (q) => q.eq("runId", change.id))
      .collect();
    await Promise.all(
      tabs
        .filter(
          (tab) =>
            tab.projectionVersion !== RUN_TAB_PROJECTION_VERSION ||
            tab.artifactId !== change.newDoc!.artifactId ||
            JSON.stringify(tab.runSummary) !== JSON.stringify(runSummary),
        )
        .map((tab) =>
          ctx.innerDb.patch(tab._id, {
            projectionVersion: RUN_TAB_PROJECTION_VERSION,
            artifactId: change.newDoc!.artifactId,
            runSummary,
            updatedAt: Math.max(tab.updatedAt, change.newDoc!.updatedAt),
          }),
        ),
    );
  }
  // Run lifecycle writes are frequent and may only touch heartbeat/lease
  // fields. Update the already-compact card rows directly; reading canonical
  // cards here reopened evidence/provenance payloads on every run change and
  // also bypassed the result-card trigger.
  if (updateCards) {
    runProjectionTriggerIo.cardSummaryCollects += 1;
    const cardRunSummary = projectResultCardRunSummary(change.newDoc);
    const cardSummaries = await ctx.innerDb
      .query("spectraResultCardSummaries")
      .withIndex("by_run", (q) => q.eq("runId", change.id))
      .collect();
    await Promise.all(
      cardSummaries
        .filter(
          (card) =>
            card.readModelVersion !== RESULT_CARD_SUMMARY_READ_MODEL_VERSION ||
            card.ownerAccountId !== change.newDoc!.ownerAccountId ||
            card.schoolId !== change.newDoc!.schoolId ||
            JSON.stringify(card.runSummary) !== JSON.stringify(cardRunSummary),
        )
        .map((card) =>
          ctx.innerDb.patch(card._id, {
            readModelVersion: RESULT_CARD_SUMMARY_READ_MODEL_VERSION,
            ownerAccountId: change.newDoc!.ownerAccountId,
            schoolId: change.newDoc!.schoolId,
            runSummary: cardRunSummary,
            updatedAt: Math.max(card.updatedAt, change.newDoc!.updatedAt),
          }),
        ),
    );
  }
});

triggers.register("spectraThreads", async (ctx, change) => {
  await forgetWithThread({ ...ctx, db: ctx.innerDb }, change.oldDoc, change.newDoc);
  if (!change.newDoc) return;
  const threadTitle = change.newDoc.title.slice(0, 120);
  if (change.oldDoc?.title.slice(0, 120) === threadTitle) return;
  const tabs = await ctx.innerDb
    .query("spectraRunTabs")
    .withIndex("by_thread", (q) => q.eq("threadId", change.id))
    .collect();
  await Promise.all(
    tabs.filter(tab => tab.threadTitle !== threadTitle).map((tab) =>
      ctx.innerDb.patch(tab._id, {
        threadTitle,
      }),
    ),
  );
});

triggers.register("spectraResultCards", async (ctx, change) => {
  if (change.newDoc)
    await upsertResultCardSummary({ db: ctx.innerDb }, change.newDoc);
  else await deleteResultCardSummary({ db: ctx.innerDb }, change.id);
});

triggers.register("spectraArtifacts", async (ctx, change) => {
  // The changed document is already present in the mutation transaction.  Use
  // it directly so every create/import/edit/checkpoint/rename/native
  // promotion/deletion seam maintains the compact authority row without a
  // second payload-bearing database read.  Physical deletion removes the
  // summary in the same transaction; a deleted tombstone remains authoritative
  // until the retention coordinator removes it.
  if (change.newDoc) {
    await upsertArtifactSummary({ db: ctx.innerDb }, change.newDoc);
    // On its way in it has no row yet: placing it gives the row its size.
    if (change.oldDoc) {
      const size = contentSize(change.newDoc);
      if (size !== contentSize(change.oldDoc)) await setNodeSize(ctx.innerDb, change.id, size);
    }
  } else {
    await deleteArtifactSummary({ db: ctx.innerDb }, change.id);
  }
  // Spectra's copy of a Word, Excel or PowerPoint file or a OneNote page
  // changed: the computer's copy follows even when no studio tab is open.
  if (
    change.newDoc &&
    change.oldDoc &&
    change.newDoc.status !== "deleted" &&
    change.newDoc.contentHash !== change.oldDoc.contentHash &&
    isSyncableNativeFormat(change.newDoc.nativeFormat)
  )
    await enqueueNativeOutbox(
      { db: ctx.innerDb, scheduler: ctx.scheduler },
      change.id,
      "materialize",
    );
  await noteArtifactNews({ db: ctx.innerDb, scheduler: ctx.scheduler }, change.oldDoc, change.newDoc);
  // A work linked to Notion or Google: each link owes the remote this change.
  if (change.oldDoc?.cloudBound) {
    if (!change.newDoc || change.newDoc.status === "deleted") {
      if (change.oldDoc.status !== "deleted")
        await ctx.scheduler.runAfter(0, internal.cloudSync.workDeleted, { workId: change.id });
    } else if (
      change.newDoc.cloudBound &&
      (change.newDoc.contentHash !== change.oldDoc.contentHash || change.newDoc.title !== change.oldDoc.title ||
        // A work on a computer changes there; Convex sees the edit as its stamp (a touch without an edit adds 1).
        (change.newDoc.storageHome === "device" && change.newDoc.updatedAt > change.oldDoc.updatedAt + 1))
    )
      await noteCloudChange({ db: ctx.innerDb, scheduler: ctx.scheduler }, change.id);
  }
  if (plannerReminderSourceChanged(change.oldDoc, change.newDoc)) {
    await ctx.scheduler.runAfter(
      0,
      internal.plannerReminders.reconcileArtifact,
      {
        artifactId: change.id,
        expectedSourceGeneration: plannerReminderSourceGeneration(
          change.newDoc,
        ),
      },
    );
  }
  if (timetableReminderSourceChanged(change.oldDoc, change.newDoc)) {
    await ctx.scheduler.runAfter(
      0,
      internal.timetableReminders.reconcileArtifact,
      {
        artifactId: change.id,
        expectedSourceGeneration: timetableReminderSourceGeneration(
          change.newDoc,
        ),
      },
    );
  }
  if (change.newDoc?.blueprintKey === "planner_task") {
    // The task's own calendar item first, so the plan list knows it has a day.
    await syncTaskWorkProjection({ db: ctx.innerDb }, change.newDoc);
    await syncPlannerTaskReadModels({ db: ctx.innerDb }, change.newDoc);
  }
  if (!change.newDoc && change.oldDoc?.blueprintKey === "planner_task")
    await syncTaskWorkProjection({ db: ctx.innerDb }, { ...change.oldDoc, status: "deleted" });
  if (change.newDoc?.blueprintKey === "timetable")
    await syncCalendarMigrationReadModel({ db: ctx.innerDb }, change.newDoc);
  if (!change.newDoc && change.oldDoc)
    await deleteCalendarArtifactReadModels(
      { db: ctx.innerDb },
      change.oldDoc._id,
    );
});

// What someone is finishing, or how far it is, changed: worth working ahead on once it settles.
triggers.register("workUnits", async (ctx, change) => {
  const unit = change.newDoc;
  if (unit && !unit.code && !unit.fixture && !unit.removedAt && unit.status === "active" && unit.updatedAt !== change.oldDoc?.updatedAt)
    await noteNews({ db: ctx.innerDb, scheduler: ctx.scheduler }, unit.ownerAccountId, "prepare", { settleMs: WRITING_SETTLE_MS, untilQuiet: true });
});

triggers.register("calendarItems", async (ctx, change) => {
  await noteItemNews({ db: ctx.innerDb, scheduler: ctx.scheduler }, change.oldDoc, change.newDoc);
  if (change.newDoc)
    await upsertCalendarItemReadModel({ db: ctx.innerDb }, change.newDoc);
  else await deleteCalendarItemReadModel({ db: ctx.innerDb }, change.id);
  const source = change.newDoc ?? change.oldDoc;
  if (source) await syncPlannerTaskScheduleState({ db: ctx.innerDb }, source);
});

triggers.register("calendarMigrations", async (ctx, change) => {
  const migration = change.newDoc ?? change.oldDoc;
  if (migration)
    await syncCalendarMigrationFromMigration({ db: ctx.innerDb }, migration);
});

triggers.register("externalProjections", async (ctx, change) => {
  if (change.newDoc)
    await syncPlannerTaskSourceProjection({ db: ctx.innerDb }, change.newDoc);
});

triggers.register("artifactUserStates", async (ctx, change) => {
  if (!timetableReminderUserStateChanged(change.oldDoc, change.newDoc)) return;
  const source = change.newDoc ?? change.oldDoc;
  if (!source) return;
  const artifact = await ctx.innerDb.get(source.artifactId);
  await ctx.scheduler.runAfter(
    0,
    internal.timetableReminders.reconcileUserState,
    {
      artifactId: source.artifactId,
      accountId: source.accountId,
      expectedArtifactSourceGeneration:
        timetableReminderSourceGeneration(artifact),
      expectedStateSourceGeneration: timetableReminderUserStateGeneration(
        change.newDoc,
      ),
      offset: 0,
    },
  );
});

// Semantic index: saves of every registered source touch one debounced queue row
// (convex/semanticSources.ts); embedding happens later in an action.
for (const trigger of SEMANTIC_TRIGGERS) {
  triggers.register(trigger.table, async (ctx, change) => {
    await applySemanticTrigger({ db: ctx.innerDb, scheduler: ctx.scheduler }, trigger, change.oldDoc, change.newDoc);
  });
}

export const mutation = customMutation(rawMutation, customCtx(triggers.wrapDB));

export const internalMutation = customMutation(
  rawInternalMutation,
  customCtx(triggers.wrapDB),
);
