import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { vUiObservation, vUiObserverInterests } from "./spectraUiObservationSchema";
import { providerProjectionIntent, providerProjectionReceipt } from "./managebacProjectionContract";
import { EMBEDDING_DIMENSIONS } from "./embeddingDimensions";
import { vMeteredCost, vTokenKinds } from "./aiCostSchema";
import { agentSessionTables, threadAgentFields } from "./agentSessionSchema";
import { aiModelTables, threadModelFields } from "./aiModelsSchema";
import { codeTables, vCodeProject } from "./codeSchema";
import { activityCountTables } from "./activityCountsSchema";
import { backgroundTables } from "./backgroundWorkSchema";
import { mailWorkTables } from "./mailWorkSchema";
import { finishedWorkTables } from "./finishedWorkSchema";
import { scheduleTables } from "./schedulesSchema";
import { deviceJobTables } from "./deviceJobsSchema";
import { vDeviceProgram } from "./devicePrograms";
import { briefSettledValidator, briefSuggestionValidator, weekReviewFields } from "./dailyBriefSchema";
import { vProposalApplied, vProposalStep } from "./proposalSchema";
import { suggestedChange, suggestedSource } from "./suggestedEditSchema";
import { workArrangement, workReceipts, workUnitFields } from "./workUnitSchema";
import { vAside } from "./asideShared";
import { vSemanticKind as semanticIndexedKind } from "./semanticKeys";
import { vSchoolSyncKind, vSchoolSyncMode, vSchoolSyncState, vSchoolSyncTrigger } from "./schoolSyncSchema";
import {
  artifactEmbedContainerTypeValidator,
  artifactEmbedContextPolicyValidator,
  artifactEmbedInteractionValidator,
  artifactEmbedModeValidator,
  artifactEmbedVersionPolicyValidator,
} from "../shared/artifact-embed";

/** How a memory topic is read and where it came from (shared/memory-files.ts). */
const memoryTopicPlacement = {
  load: v.optional(v.union(v.literal("always"), v.literal("place"), v.literal("ask"))),
  placeIds: v.optional(v.array(v.string())),
  source: v.optional(v.union(v.literal("spectra"), v.literal("you"), v.literal("passport"))),
  origin: v.optional(v.string()),
};

const externalRecordAudience = v.union(
  v.literal("mapped_user"), v.literal("class_members"),
  v.literal("authorized_staff"), v.literal("school"),
);
const externalRecordSourceState = v.union(
  v.literal("available"), v.literal("changed"), v.literal("temporarily_unavailable"),
  v.literal("missing"), v.literal("removed"),
);

export default defineSchema({
  ...codeTables,
  ...activityCountTables,
  ...agentSessionTables,
  ...aiModelTables,
  ...deviceJobTables,
  ...backgroundTables,
  ...mailWorkTables,
  ...finishedWorkTables,
  ...scheduleTables,
  schools: defineTable({
    name: v.string(),
    slug: v.string(),
    verifiedDomains: v.array(v.string()),
    locale: v.optional(v.string()),
    accentColor: v.optional(v.string()),
    logoUrl: v.optional(v.string()),
    academicYearStart: v.optional(v.string()),
    academicYearEnd: v.optional(v.string()),
    accessibilityDefaults: v.optional(
      v.object({
        reducedMotion: v.boolean(),
        increasedContrast: v.boolean(),
        largerText: v.boolean(),
      }),
    ),
    status: v.union(
      v.literal("active"),
      v.literal("suspended"),
      v.literal("archived"),
    ),
    timezone: v.string(),
    policyVersion: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_status", ["status"]),

  accounts: defineTable({
    /** The sign-in tickets lately given to Spectra for desktop: what began with one is no proof (signInTickets.ts). */
    signInTickets: v.optional(v.array(v.object({ from: v.number(), until: v.number() }))),
    /** Where new work is kept. Unset until they've been asked. */
    workStorage: v.optional(v.union(v.literal("device_backup"), v.literal("device_only"), v.literal("cloud"))),
    workBackupEveryHours: v.optional(v.number()),
    /** When workStorage last went from one choice to another; the next switch waits a week from it. */
    workStorageChangedAt: v.optional(v.number()),
    /** What they said after setting up Spectra for desktop: one computer or several. It decides what is recommended. */
    workComputers: v.optional(v.union(v.literal("one"), v.literal("several"))),
    clerkId: v.string(),
    email: v.string(),
    emailVerified: v.boolean(),
    name: v.string(),
    avatarUrl: v.optional(v.string()),
    /** The AI apps the person said they use (ChatGPT, Claude, Gemini, ...), asked on the passport; read by platform operators. */
    aiApps: v.optional(v.array(v.string())),
    aiAppsAt: v.optional(v.number()),
    status: v.union(v.literal("active"), v.literal("deactivated")),
    lastSeenAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_clerk_id", ["clerkId"])
    .index("by_email", ["email"])
    .index("by_status", ["status"])
    .index("by_status_last_seen", ["status", "lastSeenAt"]),

  accountPreferences: defineTable({
    accountId: v.id("accounts"),
    scope: v.union(
      v.literal("account"),
      v.literal("workspace"),
      v.literal("work_type"),
      v.literal("device"),
    ),
    scopeKey: v.string(),
    values: v.any(),
    schemaVersion: v.number(),
    migrationNotes: v.optional(v.array(v.string())),
    updatedAt: v.number(),
  })
    .index("by_account", ["accountId"])
    .index("by_account_scope_key", ["accountId", "scope", "scopeKey"]),

  /** Home's daily brief (HOME.md, "The daily brief"): one row per account, today's only, replaced each day. */
  dailyBriefs: defineTable({
    accountId: v.id("accounts"),
    /** The reader's local day, "YYYY-MM-DD". */
    day: v.string(),
    state: v.union(v.literal("writing"), v.literal("ready"), v.literal("failed")),
    claimedAt: v.number(),
    recap: v.optional(v.string()),
    /** What matters next; the part of the brief that's always there. */
    ahead: v.optional(v.string()),
    /** Written on Mondays until December 2026; the review took its place. */
    week: v.optional(v.string()),
    /** Kept from Sunday through Monday, across the claim between them; `closedAt` once they put it away. */
    review: v.optional(v.object({ ...weekReviewFields, closedAt: v.optional(v.number()) })),
    suggestions: v.optional(v.array(briefSuggestionValidator)),
    /** What memory says is done or not theirs, from the lists the brief read. */
    settled: v.optional(briefSettledValidator),
    /** The last day's brief, kept on the page until this day's is ready. */
    previous: v.optional(
      v.object({
        day: v.string(),
        recap: v.optional(v.string()),
        ahead: v.optional(v.string()),
        week: v.optional(v.string()),
        suggestions: v.optional(v.array(briefSuggestionValidator)),
        settled: v.optional(briefSettledValidator),
      }),
    ),
    updatedAt: v.number(),
  }).index("by_account", ["accountId"]),

  /**
   * What a person is trying to finish (docs/product/WORK.md). Private to its
   * owner even when what it links is shared.
   */
  workUnits: defineTable({
    ownerAccountId: v.id("accounts"),
    schoolId: v.id("schools"),
    ...workUnitFields,
    /** Edits carry the revision they were made against. */
    revision: v.number(),
    /** Synthetic work for testing; the only work an outside assistant can reach for now. */
    fixture: v.boolean(),
    /** How it was left: what was open beside what. Private, and never a change to the work itself. */
    arrangement: v.optional(workArrangement),
    /** The one chat everything about it is said in (convex/workChats.ts). */
    mainThreadId: v.optional(v.id("spectraThreads")),
    /** Suggested for it and turned down. */
    notFor: v.optional(v.array(v.id("spectraArtifacts"))),
    /** The press or request that started it, so a repeat finds the same one. */
    startKey: v.optional(v.string()),
    /** It is a code project: listed on the Code page, never among the works (convex/codeProjects.ts). */
    code: v.optional(vCodeProject),
    /** Shared with other people since then (convex/sharedPlaces.ts). */
    sharedAt: v.optional(v.number()),
    /** Its owner saw what the others did until then. */
    seenAt: v.optional(v.number()),
    /** Taken away by its owner; it can come back until `threadsEndAt`. */
    removedAt: v.optional(v.number()),
    /** Finished or taken away: when its conversations are deleted, and a work taken away with them (`sweepEndedWorks`). Never its artifacts. */
    threadsEndAt: v.optional(v.number()),
    /** The last edits made through an assistant, so a repeat answers the same. */
    receipts: v.optional(workReceipts),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner_updated", ["ownerAccountId", "updatedAt"])
    .index("by_owner_code", ["ownerAccountId", "code.artifactId"])
    .index("by_threads_end", ["threadsEndAt"]),

  /** One person's suggested edits in one artifact: how many wait, and when Spectra last worked ahead there. */
  suggestedEditSets: defineTable({
    ownerAccountId: v.id("accounts"),
    schoolId: v.id("schools"),
    artifactId: v.id("spectraArtifacts"),
    waiting: v.number(),
    why: v.optional(v.string()),
    source: suggestedSource,
    /** Up to when Spectra has read it and its work, working ahead. */
    preparedAt: v.optional(v.number()),
    /** What it read then, as a mark: the same again needs no AI. */
    preparedMark: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_artifact_owner", ["artifactId", "ownerAccountId"])
    .index("by_owner_waiting", ["ownerAccountId", "waiting"]),

  /** A change waiting in an artifact for its person to accept or decline. */
  suggestedEdits: defineTable({
    setId: v.id("suggestedEditSets"),
    ownerAccountId: v.id("accounts"),
    artifactId: v.id("spectraArtifacts"),
    ...suggestedChange,
    order: v.number(),
    status: v.union(v.literal("waiting"), v.literal("accepted"), v.literal("declined")),
    createdAt: v.number(),
  })
    .index("by_set_status", ["setId", "status"])
    .index("by_artifact", ["artifactId"])
    .index("by_owner", ["ownerAccountId"]),

  /** Something Spectra would make or tidy. Nothing changes until the person accepts it. */
  proposals: defineTable({
    ownerAccountId: v.id("accounts"),
    schoolId: v.id("schools"),
    /** One line on why. */
    why: v.optional(v.string()),
    /** setup: what ChatGPT or Claude already knew, offered the first time Spectra was used there. */
    source: v.union(v.literal("chat"), v.literal("look"), v.literal("setup")),
    /** The assistant a setup came from. */
    assistantName: v.optional(v.string()),
    /** The thread it was made in, where its card shows. */
    threadId: v.optional(v.string()),
    /** The reply it was made in. */
    runId: v.optional(v.string()),
    steps: v.array(vProposalStep),
    /** What it is about, so the same thing isn't offered twice. */
    evidence: v.array(v.string()),
    status: v.union(v.literal("offered"), v.literal("accepted"), v.literal("declined"), v.literal("replaced")),
    applied: v.optional(vProposalApplied),
    createdAt: v.number(),
  }).index("by_owner_created", ["ownerAccountId", "createdAt"]),

  /** When Spectra last looked through something new for works and workspaces, so it never does it twice or all day (contextLooks.ts). */
  contextLooks: defineTable({
    ownerAccountId: v.id("accounts"),
    at: v.number(),
    /** The day it counts, and how many looks nobody asked for it has had. */
    day: v.string(),
    count: v.number(),
    /** What the last one read, as a mark: the same again needs no look. */
    mark: v.optional(v.string()),
  }).index("by_owner", ["ownerAccountId"]),

  /** An outside assistant's permission to act for a person. Its tokens name this row, so ending it ends them. */
  assistantGrants: defineTable({
    ownerAccountId: v.id("accounts"),
    schoolId: v.id("schools"),
    clientName: v.string(),
    assistantName: v.string(),
    scopes: v.array(v.string()),
    /** The sign-in code this grant came from, used once. */
    codeId: v.string(),
    codeUsedAt: v.optional(v.number()),
    /** Refresh tokens carry this number; using one moves it on. */
    refreshGeneration: v.number(),
    refreshedAt: v.optional(v.number()),
    /** Tickets that opened a view, each used once. */
    usedTickets: v.optional(v.array(v.object({ id: v.string(), expiresAt: v.number() }))),
    /** When it first drew what it knows about them, or they put that away. Passes on to its next connection. */
    setUpAt: v.optional(v.number()),
    /** The visits on which it was reminded to, and the last one. */
    setUpAsks: v.optional(v.number()),
    setUpAskedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    expiresAt: v.number(),
    createdAt: v.number(),
  }).index("by_owner_created", ["ownerAccountId", "createdAt"]),

  /** One thing an outside assistant asked for: claimed once by its key, then its receipt. */
  assistantEdits: defineTable({
    ownerAccountId: v.id("accounts"),
    grantId: v.id("assistantGrants"),
    key: v.string(),
    digest: v.string(),
    /** The one artifact it changes, when it is an edit. */
    artifactId: v.optional(v.id("spectraArtifacts")),
    runId: v.id("spectraAiRuns"),
    /** waiting: the person has to answer or allow it first. */
    state: v.union(v.literal("running"), v.literal("waiting"), v.literal("saved"), v.literal("failed")),
    receipt: v.optional(v.string()),
    /** Taken back since, or itself the taking back: the next undo looks further back. */
    undone: v.optional(v.boolean()),
    createdAt: v.number(),
    settledAt: v.optional(v.number()),
  })
    .index("by_owner_key", ["ownerAccountId", "key"])
    .index("by_run", ["runId"])
    .index("by_owner_created", ["ownerAccountId", "createdAt"]),

  /** When each student wakes, so the morning brief is written before then. */
  briefSchedules: defineTable({
    accountId: v.id("accounts"),
    clerkId: v.string(),
    /** "HH:MM" in `timeZone`. */
    wakeTime: v.string(),
    timeZone: v.string(),
    /** The next instant the brief is written: a little before waking. */
    nextAt: v.number(),
    /** When the reader last opened Home; a schedule left alone for days rests until they come back. */
    seenAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_account", ["accountId"])
    .index("by_next", ["nextAt"]),

  schoolMemberships: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    role: v.union(
      v.literal("student"),
      v.literal("teacher"),
      v.literal("school_admin"),
    ),
    status: v.union(
      v.literal("active"),
      v.literal("invited"),
      v.literal("suspended"),
      v.literal("ended"),
    ),
    joinedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account", ["accountId"])
    .index("by_account_status", ["accountId", "status"])
    .index("by_school", ["schoolId"])
    .index("by_school_role", ["schoolId", "role"])
    .index("by_school_status", ["schoolId", "status"]),

  membershipInvitations: defineTable({
    schoolId: v.id("schools"),
    email: v.string(),
    role: v.union(
      v.literal("student"),
      v.literal("teacher"),
      v.literal("school_admin"),
    ),
    tokenHash: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("accepted"),
      v.literal("revoked"),
      v.literal("expired"),
    ),
    invitedByAccountId: v.id("accounts"),
    expiresAt: v.number(),
    acceptedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_school_status", ["schoolId", "status"])
    .index("by_school_email_status", ["schoolId", "email", "status"])
    .index("by_email_status", ["email", "status"]),

  schoolGroups: defineTable({
    schoolId: v.id("schools"),
    name: v.string(),
    description: v.optional(v.string()),
    type: v.union(
      v.literal("class"),
      v.literal("department"),
      v.literal("programme"),
      v.literal("custom"),
    ),
    source: v.union(v.literal("manual"), v.literal("managebac")),
    sourceKey: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("archived")),
    createdByAccountId: v.id("accounts"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_status", ["schoolId", "status"]),

  schoolGroupMembers: defineTable({
    schoolId: v.id("schools"),
    groupId: v.id("schoolGroups"),
    accountId: v.id("accounts"),
    /** Leaders can assign work and add or remove people (11-sharing.md). "manager" is the old name for a leader, read as one. */
    role: v.union(v.literal("member"), v.literal("leader"), v.literal("manager")),
    createdByAccountId: v.id("accounts"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_group", ["groupId", "createdAt"])
    .index("by_account", ["accountId", "createdAt"])
    // School export pages through one school's rows instead of every tenant's.
    .index("by_school", ["schoolId", "createdAt"]),

  schoolAnnouncements: defineTable({
    schoolId: v.id("schools"),
    title: v.string(),
    body: v.string(),
    targetKind: v.union(
      v.literal("school"),
      v.literal("roles"),
      v.literal("groups"),
      // Named people, by account id: a message to one person or a few.
      v.literal("people"),
    ),
    /** Who it is from: the school's admins (unset), or Spectra itself, sent by the platform's operator. */
    origin: v.optional(v.union(v.literal("school"), v.literal("platform"))),
    /** One platform message lands in each school it went to; this ties those copies together. */
    platformMessageKey: v.optional(v.string()),
    targetIds: v.array(v.string()),
    audienceSnapshotCount: v.number(),
    status: v.union(
      v.literal("draft"),
      v.literal("scheduled"),
      v.literal("sending"),
      v.literal("sent"),
      v.literal("cancelled"),
    ),
    scheduledAt: v.optional(v.number()),
    sentAt: v.optional(v.number()),
    cancelledAt: v.optional(v.number()),
    createdByAccountId: v.id("accounts"),
    updatedByAccountId: v.id("accounts"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_status", ["schoolId", "status"])
    .index("by_status_scheduled", ["status", "scheduledAt"])
    .index("by_school_created", ["schoolId", "createdAt"])
    .index("by_platform_message", ["platformMessageKey", "createdAt"]),

  schoolAnnouncementDeliveries: defineTable({
    schoolId: v.id("schools"),
    announcementId: v.id("schoolAnnouncements"),
    accountId: v.id("accounts"),
    status: v.union(
      v.literal("pending"),
      v.literal("delivered"),
      v.literal("failed"),
      v.literal("read"),
    ),
    failureCode: v.optional(v.string()),
    deliveredAt: v.optional(v.number()),
    readAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_announcement", ["announcementId", "status"])
    .index("by_account_status", ["accountId", "status", "createdAt"])
    .index("by_school_created", ["schoolId", "createdAt"]),

  feedbackReports: defineTable({
    schoolId: v.optional(v.id("schools")),
    reporterAccountId: v.id("accounts"),
    category: v.union(
      v.literal("feature_request"),
      v.literal("improvement"),
      v.literal("issue"),
      v.literal("content_accuracy"),
      v.literal("performance"),
      v.literal("integration"),
      v.literal("other"),
    ),
    sentiment: v.union(
      v.literal("positive"),
      v.literal("neutral"),
      v.literal("negative"),
    ),
    subject: v.string(),
    message: v.string(),
    // What the reporter was looking at: a screenshot taken as they opened
    // the feedback form, and the page it came from.
    screenshotStorageId: v.optional(v.id("_storage")),
    pagePath: v.optional(v.string()),
    // Files the reporter added themselves: pictures, recordings, documents.
    attachments: v.optional(
      v.array(
        v.object({
          storageId: v.id("_storage"),
          name: v.string(),
          mediaType: v.string(),
          bytes: v.number(),
        }),
      ),
    ),
    status: v.union(
      v.literal("new"),
      v.literal("triaged"),
      v.literal("in_progress"),
      v.literal("resolved"),
      v.literal("closed"),
    ),
    visibility: v.literal("reporter_and_responders"),
    assignedAccountId: v.optional(v.id("accounts")),
    responderScope: v.optional(
      v.union(v.literal("school"), v.literal("platform")),
    ),
    response: v.optional(v.string()),
    respondedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_screenshot", ["screenshotStorageId"])
    .index("by_school_status", ["schoolId", "status", "createdAt"])
    .index("by_reporter_created", ["reporterAccountId", "createdAt"])
    .index("by_status_created", ["status", "createdAt"])
    .index("by_created", ["createdAt"]),

  // Walkthrough requests from the landing page's close, and people who signed
  // in with no school, one per email address, read by the platform team in
  // the superadmin's Requests.
  landingRequests: defineTable({
    email: v.string(),
    name: v.string(),
    school: v.string(),
    role: v.string(),
    message: v.string(),
    usesManageBac: v.boolean(),
    // "sign_in": someone signed in to Spectra with no school to join. Absent
    // on requests from the landing form.
    source: v.optional(v.literal("sign_in")),
    // When this address last signed in without a school, landing or not.
    signedInAt: v.optional(v.number()),
    status: v.union(v.literal("new"), v.literal("answered"), v.literal("closed")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_email", ["email"])
    .index("by_status_created", ["status", "createdAt"]),

  // Letters about Spectra a visitor sent to someone at their school from the
  // landing page. Only a keyed hash of the address, so nobody gets two.
  landingInvites: defineTable({
    address: v.string(),
    sentAt: v.number(),
  })
    .index("by_address", ["address"])
    .index("by_sent", ["sentAt"]),

  schoolRequests: defineTable({
    schoolId: v.optional(v.id("schools")),
    requestedByAccountId: v.id("accounts"),
    type: v.union(
      v.literal("seat_change"),
      v.literal("integration"),
      v.literal("export"),
      v.literal("support"),
      v.literal("offboarding"),
      v.literal("other"),
      v.literal("limit"),
    ),
    /** "Ask for more" (09): which limit, and for whom when it is one person. */
    limitAsk: v.optional(
      v.object({
        limit: v.union(v.literal("ai_month"), v.literal("storage")),
        accountId: v.optional(v.id("accounts")),
      }),
    ),
    subject: v.string(),
    detail: v.string(),
    priority: v.union(
      v.literal("low"),
      v.literal("normal"),
      v.literal("high"),
      v.literal("urgent"),
    ),
    status: v.union(
      v.literal("open"),
      v.literal("acknowledged"),
      v.literal("in_progress"),
      v.literal("resolved"),
      v.literal("closed"),
    ),
    responseDueAt: v.optional(v.number()),
    assignedAccountId: v.optional(v.id("accounts")),
    response: v.optional(v.string()),
    respondedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_status", ["schoolId", "status", "createdAt"])
    .index("by_status_priority", ["status", "priority", "createdAt"]),

  platformIncidents: defineTable({
    title: v.string(),
    summary: v.string(),
    affectedServices: v.array(v.string()),
    severity: v.union(
      v.literal("minor"),
      v.literal("major"),
      v.literal("critical"),
    ),
    status: v.union(
      v.literal("investigating"),
      v.literal("identified"),
      v.literal("monitoring"),
      v.literal("resolved"),
    ),
    createdByAccountId: v.id("accounts"),
    resolvedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status_updated", ["status", "updatedAt"]),

  // The platform emergency stop: one row per scope. A stopped scope refuses
  // new work until an operator resumes it; sign-in and the operator console
  // never depend on it.
  platformControls: defineTable({
    scope: v.union(v.literal("ai"), v.literal("background")),
    stopped: v.boolean(),
    reason: v.optional(v.string()),
    updatedByAccountId: v.id("accounts"),
    updatedAt: v.number(),
  }).index("by_scope", ["scope"]),

  /** Whether the first model behind Spectra AI answers now: one row (convex/modelBackends.ts). */
  modelBackends: defineTable({
    /** A mark of the key in use: with another key everything starts again. */
    key: v.string(),
    open: v.boolean(),
    reason: v.optional(v.string()),
    status: v.optional(v.number()),
    /** Failures in a row; each doubles the wait. */
    failures: v.number(),
    /** Since when it is left alone, and when it is tried again. */
    since: v.optional(v.number()),
    until: v.optional(v.number()),
    /** One worker is trying it now. */
    tryingUntil: v.optional(v.number()),
    /** Requests it didn't take, which close it only when several come together. */
    refusals: v.optional(v.object({ from: v.number(), count: v.number() })),
    updatedAt: v.number(),
  }),

  /** Calls each computer made to Spectra in a day, from its health reports (convex/costCanary.ts). */
  bridgeDailyCalls: defineTable({
    deviceId: v.id("bridgeDevices"),
    accountId: v.id("accounts"),
    day: v.string(),
    calls: v.number(),
    /** Files it sent, wrote or reported today; unknown before Spectra for desktop 0.3.0. */
    work: v.optional(v.number()),
    /** Its most-called functions today, most first. */
    callsByPath: v.optional(v.array(v.object({ path: v.string(), calls: v.number() }))),
    /** Bytes this computer sent up today, against its daily budget (docs/workspace/02-sync.md). */
    uploadBytes: v.optional(v.number()),
    /** The person sent the rest today anyway (Sync now). */
    uploadsLifted: v.optional(v.boolean()),
    /** Bytes of files Spectra had never kept before (a first import): never held by the day's budget. */
    newFileBytes: v.optional(v.number()),
  })
    .index("by_device_day", ["deviceId", "day"])
    .index("by_day", ["day"])
    .index("by_account", ["accountId"]),

  // Cloud connector syncs one account asked for in a day (Notion, Google), for the canary.
  connectorDailySends: defineTable({
    accountId: v.id("accounts"),
    day: v.string(),
    sends: v.number(),
  })
    .index("by_account_day", ["accountId", "day"])
    .index("by_day", ["day"]),

  /** What the daily cost canary found: use that its own work does not explain (convex/costCanary.ts). */
  costCanaryReports: defineTable({
    day: v.string(),
    lines: v.array(v.object({
      kind: v.union(v.literal("bridge_calls"), v.literal("model_tokens"), v.literal("connector_sends"), v.literal("job_runs")),
      /** Whose use it was; absent for a background job, which is nobody's. */
      accountId: v.optional(v.id("accounts")),
      /** job_runs: the background job, its failures and the last error. */
      job: v.optional(v.string()),
      failures: v.optional(v.number()),
      lastError: v.optional(v.string()),
      deviceId: v.optional(v.id("bridgeDevices")),
      quantity: v.number(),
      /** What the work explains: calls for a computer, the allowance or daily budget otherwise. */
      expected: v.optional(v.number()),
      /** Files the computer moved that day, when it says. */
      work: v.optional(v.number()),
      callsByPath: v.optional(v.array(v.object({ path: v.string(), calls: v.number() }))),
      /** Reports before 2026-12-06 compared against the median. */
      median: v.optional(v.number()),
    })),
    computers: v.number(),
    accounts: v.number(),
    /** The day's busiest background jobs, for the morning email. */
    jobs: v.optional(v.array(v.object({ name: v.string(), runs: v.number(), failures: v.number() }))),
    createdAt: v.number(),
  }).index("by_day", ["day"]),

  /** Which Spectra for desktop versions may sync (convex/bridgeGate.ts). One row. */
  bridgeReleasePolicy: defineTable({
    key: v.literal("bridge"),
    minimumVersion: v.optional(v.string()),
    blockedVersions: v.array(v.string()),
    updatedByAccountId: v.id("accounts"),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  schoolLifecycleJobs: defineTable({
    schoolId: v.id("schools"),
    type: v.union(
      v.literal("activate"),
      v.literal("suspend"),
      v.literal("export"),
      v.literal("offboard"),
      v.literal("purge"),
    ),
    status: v.union(
      v.literal("draft"),
      v.literal("awaiting_approval"),
      v.literal("queued"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
    requestedByAccountId: v.id("accounts"),
    approvedByAccountIds: v.array(v.id("accounts")),
    reason: v.string(),
    typedConfirmation: v.optional(v.string()),
    impact: v.object({
      // Set when the artifact count stopped at its read budget: it is a floor.
      artifactsAtLeast: v.optional(v.boolean()),
      activeMembers: v.number(),
      artifacts: v.number(),
      workspaces: v.number(),
      integrations: v.number(),
    }),
    // A version 2 export stores its manifest here and its rows in `schoolExportParts`.
    exportStorageId: v.optional(v.id("_storage")),
    // A resumable export position. A school is exported in bounded pages
    // across several actions, and the position only advances with a committed part.
    exportProgress: v.optional(
      v.object({
        position: v.union(
          v.object({
            section: v.number(),
            range: v.number(),
            cursor: v.union(v.string(), v.null()),
            // Nested sections page their parents, then each parent's rows.
            parentCursor: v.optional(v.union(v.string(), v.null())),
            parentsDone: v.optional(v.boolean()),
            pendingParents: v.optional(v.array(v.string())),
          }),
          v.null(),
        ),
        parts: v.number(),
        rows: v.number(),
        bytes: v.number(),
        leaseId: v.string(),
        leaseExpiresAt: v.number(),
        takeovers: v.number(),
      }),
    ),
    prerequisiteExportJobId: v.optional(v.id("schoolLifecycleJobs")),
    reversibleUntil: v.optional(v.number()),
    errorSummary: v.optional(v.string()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_created", ["schoolId", "createdAt"])
    .index("by_status_created", ["status", "createdAt"]),

  schoolExportParts: defineTable({
    jobId: v.id("schoolLifecycleJobs"),
    schoolId: v.id("schools"),
    index: v.number(),
    section: v.string(),
    rows: v.number(),
    bytes: v.number(),
    storageId: v.id("_storage"),
    createdAt: v.number(),
  }).index("by_job_index", ["jobId", "index"]),

  schoolPurgeProgress: defineTable({
    jobId: v.id("schoolLifecycleJobs"),
    schoolId: v.id("schools"),
    stage: v.union(
      v.literal("freeze"),
      v.literal("dependent_rows"),
      v.literal("school_rows"),
      v.literal("finalize"),
      v.literal("completed"),
    ),
    tableIndex: v.number(),
    cursor: v.optional(v.string()),
    deletedRows: v.number(),
    deletedStorageObjects: v.number(),
    irreversibleAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_job", ["jobId"])
    .index("by_stage_updated", ["stage", "updatedAt"]),

  // One resumable erasure per account (convex/accountErasure.ts). The row
  // outlives the erasure as the idempotency key for repeated IdP events.
  accountErasureJobs: defineTable({
    accountId: v.id("accounts"),
    trigger: v.literal("identity_deleted"),
    stage: v.union(
      v.literal("works"),
      v.literal("await_works"),
      v.literal("account_rows"),
      v.literal("placements"),
      v.literal("workspaces"),
      v.literal("finalize"),
      v.literal("completed"),
      // Restarted too often without progress; parked for an operator, who
      // resumes it at `resumeStage` (accountErasure:resumeNeedsAttention).
      v.literal("failed_needs_attention"),
    ),
    step: v.number(),
    tableIndex: v.number(),
    cursor: v.optional(v.string()),
    // Cron restarts since the job last made progress (backoff and alerting).
    stalledRestarts: v.optional(v.number()),
    resumeStage: v.optional(v.union(
      v.literal("works"),
      v.literal("await_works"),
      v.literal("account_rows"),
      v.literal("placements"),
      v.literal("workspaces"),
      v.literal("finalize"),
    )),
    needsAttentionAt: v.optional(v.number()),
    keptWorks: v.number(),
    deletedWorks: v.number(),
    // Works whose own deletion job ended failed or retained (pinned elsewhere).
    retainedWorks: v.number(),
    deletedRows: v.number(),
    deletedStorageObjects: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_account", ["accountId"])
    .index("by_stage_updated", ["stage", "updatedAt"]),

  schoolOnboardingSagas: defineTable({
    idempotencyKey: v.string(),
    schoolId: v.id("schools"),
    initialAdminEmail: v.string(),
    status: v.union(
      v.literal("reserved"),
      v.literal("invited"),
      v.literal("ready"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
    completedSteps: v.array(
      v.union(
        v.literal("identity_reserved"),
        v.literal("capability_charter_applied"),
        v.literal("limits_created"),
        v.literal("admin_invited"),
      ),
    ),
    invitationId: v.optional(v.id("membershipInvitations")),
    errorSummary: v.optional(v.string()),
    createdByAccountId: v.id("accounts"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_idempotency", ["idempotencyKey"])
    .index("by_school", ["schoolId"]),

  operatorSchoolSessions: defineTable({
    operatorAccountId: v.id("accounts"),
    schoolId: v.id("schools"),
    label: v.string(),
    reason: v.string(),
    mode: v.union(v.literal("inspect"), v.literal("manage")),
    createdAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_operator", ["operatorAccountId", "createdAt"])
    .index("by_operator_active", ["operatorAccountId", "expiresAt"])
    .index("by_school", ["schoolId", "createdAt"]),

  accessGrants: defineTable({
    schoolId: v.optional(v.id("schools")),
    resourceType: v.union(
      v.literal("workspace"),
      v.literal("artifact"),
      v.literal("agent"),
      v.literal("folder"),
      v.literal("work"),
    ),
    resourceId: v.string(),
    principalType: v.union(
      v.literal("account"),
      v.literal("school"),
      v.literal("public"),
    ),
    principalId: v.optional(v.string()),
    level: v.union(v.literal("read"), v.literal("modify")),
    capabilities: v.array(
      v.union(
        v.literal("read"),
        v.literal("modify"),
        v.literal("share"),
        v.literal("delete"),
        v.literal("restore"),
        v.literal("use"),
        v.literal("comment"),
        v.literal("publish"),
      ),
    ),
    source: v.union(v.literal("direct"), v.literal("workspace_inheritance")),
    inheritedFromWorkspaceId: v.optional(v.id("spectraWorkspaces")),
    expiresAt: v.optional(v.number()),
    createdByAccountId: v.id("accounts"),
    revokedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_resource", ["resourceType", "resourceId"])
    .index("by_principal", ["principalType", "principalId"])
    .index("by_resource_principal_live_expiry", [
      "resourceType", "resourceId", "principalType", "principalId",
      "source", "revokedAt", "expiresAt",
    ])
    .index("by_principal_resource_source", [
      "principalType",
      "principalId",
      "resourceType",
      "source",
    ])
    .index("by_school", ["schoolId", "resourceType"])
    .index("by_school_principal_source_revoked", [
      "schoolId", "principalType", "principalId", "source", "revokedAt",
    ])
    .index("by_inherited_workspace", ["inheritedFromWorkspaceId"]),

  shareInvitations: defineTable({
    schoolId: v.id("schools"),
    resourceType: v.union(
      v.literal("workspace"),
      v.literal("artifact"),
      v.literal("agent"),
      v.literal("folder"),
      v.literal("work"),
    ),
    resourceId: v.string(),
    inviterAccountId: v.id("accounts"),
    inviteeAccountId: v.id("accounts"),
    level: v.union(v.literal("read"), v.literal("modify")),
    status: v.union(
      v.literal("pending"),
      v.literal("accepted"),
      v.literal("declined"),
      v.literal("revoked"),
      v.literal("expired"),
    ),
    message: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    grantId: v.optional(v.id("accessGrants")),
    createdAt: v.number(),
    updatedAt: v.number(),
    respondedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("by_invitee_status", ["inviteeAccountId", "status", "createdAt"])
    .index("by_inviter_status", ["inviterAccountId", "status", "createdAt"])
    .index("by_resource_inviter_status", [
      "resourceType",
      "resourceId",
      "inviterAccountId",
      "status",
    ])
    .index("by_resource", ["resourceType", "resourceId", "createdAt"])
    .index("by_resource_invitee", [
      "resourceType",
      "resourceId",
      "inviteeAccountId",
    ]),

  /**
   * An artifact of somebody a folder, a work or a space is shared with, put in
   * it by them for everybody in it (convex/placeAccess.ts). It stays in their own
   * Library; what its owner puts there needs no row.
   */
  sharedPlaceItems: defineTable({
    placeType: v.union(v.literal("folder"), v.literal("work"), v.literal("space")),
    placeId: v.string(),
    artifactId: v.id("spectraArtifacts"),
    /** Whose artifact it is, and who put it there. */
    accountId: v.id("accounts"),
    createdAt: v.number(),
  })
    .index("by_place", ["placeType", "placeId", "createdAt"])
    .index("by_artifact", ["artifactId"])
    .index("by_account", ["accountId"]),

  /** What a shared work is for one of the people it is shared with: their own chat and how they left it. Its owner's are on the work. */
  workMembers: defineTable({
    workUnitId: v.id("workUnits"),
    accountId: v.id("accounts"),
    mainThreadId: v.optional(v.id("spectraThreads")),
    arrangement: v.optional(workArrangement),
    seenAt: v.optional(v.number()),
    /** As on the work itself: the last edits they made through an assistant. */
    receipts: v.optional(workReceipts),
    joinedAt: v.number(),
  })
    .index("by_work", ["workUnitId", "accountId"])
    .index("by_account", ["accountId", "joinedAt"]),

  /** What was changed in a shared work, and by whom. Only the changes themselves: nothing said in anybody's chat. */
  workLog: defineTable({
    workUnitId: v.id("workUnits"),
    accountId: v.id("accounts"),
    /** Their Spectra did it for them. */
    byAi: v.optional(v.boolean()),
    kind: v.string(),
    text: v.optional(v.string()),
    artifactId: v.optional(v.id("spectraArtifacts")),
    at: v.number(),
  })
    .index("by_work", ["workUnitId", "at"])
    .index("by_account", ["accountId"]),

  artifactAccessOverrides: defineTable({
    schoolId: v.optional(v.id("schools")),
    artifactId: v.id("spectraArtifacts"),
    accountId: v.id("accounts"),
    effect: v.union(v.literal("deny"), v.literal("restrict")),
    maxLevel: v.optional(v.union(v.literal("read"), v.literal("modify"))),
    createdByAccountId: v.id("accounts"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_artifact_account", ["artifactId", "accountId"])
    .index("by_account", ["accountId"]),

  resourcePolicies: defineTable({
    resourceType: v.union(
      v.literal("workspace"),
      v.literal("artifact"),
      v.literal("agent"),
    ),
    resourceId: v.string(),
    schoolId: v.optional(v.id("schools")),
    version: v.number(),
    publicEnabled: v.boolean(),
    updatedByAccountId: v.id("accounts"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_resource", ["resourceType", "resourceId"])
    .index("by_school", ["schoolId", "updatedAt"]),

  publicLinks: defineTable({
    resourceType: v.union(
      v.literal("workspace"),
      v.literal("artifact"),
      v.literal("agent"),
    ),
    resourceId: v.string(),
    schoolId: v.optional(v.id("schools")),
    tokenHash: v.string(),
    level: v.literal("read"),
    domainRestriction: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    createdByAccountId: v.id("accounts"),
    // A link Spectra AI made: its address is derived from this step, so the
    // run's owner can fetch it again from Share. Only the hash is stored.
    aiOrigin: v.optional(
      v.object({
        runId: v.id("spectraAiRuns"),
        operationId: v.id("spectraOperations"),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_resource", ["resourceType", "resourceId"]),

  auditEvents: defineTable({
    schoolId: v.optional(v.id("schools")),
    actorAccountId: v.id("accounts"),
    operatorSessionId: v.optional(v.id("operatorSchoolSessions")),
    action: v.string(),
    targetType: v.string(),
    targetId: v.optional(v.string()),
    metadata: v.optional(
      v.record(
        v.string(),
        v.union(v.string(), v.number(), v.boolean(), v.null()),
      ),
    ),
    requestId: v.optional(v.string()),
    retentionClass: v.union(
      v.literal("operational"),
      v.literal("security"),
      v.literal("legal"),
    ),
    createdAt: v.number(),
  })
    .index("by_school_created", ["schoolId", "createdAt"])
    .index("by_action_created", ["action", "createdAt"]),

  meterEvents: defineTable({
    schoolId: v.optional(v.id("schools")),
    accountId: v.optional(v.id("accounts")),
    category: v.union(
      v.literal("storage_bytes"),
      v.literal("bandwidth_bytes"),
      v.literal("model_input_tokens"),
      v.literal("model_output_tokens"),
      v.literal("render_milliseconds"),
      v.literal("collaboration_bytes"),
    ),
    quantity: v.number(),
    sourceType: v.string(),
    sourceId: v.optional(v.string()),
    idempotencyKey: v.string(),
    dimensions: v.optional(
      v.record(v.string(), v.union(v.string(), v.number(), v.boolean())),
    ),
    occurredAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_idempotency", ["idempotencyKey"])
    .index("by_school_created", ["schoolId", "createdAt"])
    .index("by_account_created", ["accountId", "createdAt"])
    .index("by_school_category_occurred", ["schoolId", "category", "occurredAt"]),

  /** Legacy: no longer written (meters are log lines, 06); kept until retention removes it. */
  usageMeters: defineTable({
    schoolId: v.optional(v.id("schools")),
    accountId: v.optional(v.id("accounts")),
    category: v.union(
      v.literal("storage_bytes"),
      v.literal("bandwidth_bytes"),
      v.literal("model_input_tokens"),
      v.literal("model_output_tokens"),
      v.literal("render_milliseconds"),
      v.literal("collaboration_bytes"),
    ),
    day: v.string(),
    dimensionsKey: v.string(),
    quantity: v.number(),
    dimensions: v.optional(
      v.record(v.string(), v.union(v.string(), v.number(), v.boolean())),
    ),
    updatedAt: v.number(),
  })
    .index("by_school_day", ["schoolId", "day"])
    .index("by_account_day", ["accountId", "day"])
    .index("by_day", ["day"]),

  // One row per school, limit category and period ("day:2026-09-28",
  // "month:2026-09", "total"), kept by recordMeterEvent so AI admission
  // reads a school's usage in O(1) instead of summing usageMeters.
  schoolUsageTotals: defineTable({
    schoolId: v.id("schools"),
    category: v.union(v.literal("model_tokens"), v.literal("storage_bytes")),
    periodKey: v.string(),
    quantity: v.number(),
    updatedAt: v.number(),
  }).index("by_school_period", ["schoolId", "category", "periodKey"]),

  /**
   * Model prices, one row per model and day, from Artificial Analysis with
   * OpenRouter's list as the fallback (06, "AI"). Dollars per million tokens.
   */
  modelPrices: defineTable({
    key: v.string(),
    model: v.string(),
    day: v.string(),
    source: v.union(v.literal("artificial_analysis"), v.literal("openrouter")),
    input: v.number(),
    cachedInput: v.optional(v.number()),
    output: v.number(),
    reasoning: v.optional(v.number()),
    fetchedAt: v.number(),
    /** Kept 13 months. */
    expiresAt: v.number(),
  })
    .index("by_key_day", ["key", "day"])
    .index("by_day", ["day"])
    .index("by_expires", ["expiresAt"]),

  /**
   * One row per person per month: what their AI cost Spectra, priced at each
   * day's cached prices, and their own subscriptions' use apart (06, "AI").
   * The allowance check reads only this row.
   */
  aiUsageMonth: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    month: v.string(),
    costMicros: v.number(),
    /** OpenRouter's own figure for the same calls: a check. */
    reportedCostMicros: v.number(),
    tokens: vTokenKinds,
    /** What the person's own subscriptions would have cost; never counted toward Spectra's costs. */
    ownCostMicros: v.number(),
    ownTokens: vTokenKinds,
    runs: v.number(),
    /** The one 80% warning was given. */
    warnedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_account_month", ["accountId", "month"])
    .index("by_month", ["month"])
    .index("by_school_month", ["schoolId", "month"]),

  /** Whether a person is using Spectra: eight weeks of days, one number each (shared/activity.ts). */
  // What the nightly sweeper removed or compacted, per night and task (sweeper.ts).
  sweeperNights: defineTable({
    night: v.string(),
    task: v.string(),
    passes: v.number(),
    removed: v.record(v.string(), v.number()),
    compacted: v.record(v.string(), v.number()),
    /** The task used its budget: it continues the next night. */
    more: v.boolean(),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_night_task", ["night", "task"])
    .index("by_started", ["startedAt"]),

  accountActivity: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    seenAt: v.number(),
    day: v.number(),
    days: v.array(v.number()),
  })
    .index("by_account", ["accountId"])
    .index("by_seen", ["seenAt"]),

  operationalCounters: defineTable({
    schoolId: v.optional(v.id("schools")),
    day: v.string(),
    category: v.union(
      v.literal("artifact_created"),
      v.literal("thread_message"),
      v.literal("ai_run_started"),
      v.literal("ai_run_failed"),
      v.literal("workspace_created"),
      v.literal("workspace_imported"),
      v.literal("agent_invocation"),
    ),
    dimension: v.string(),
    quantity: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_day", ["schoolId", "day"])
    .index("by_day", ["day"])
    .index("by_counter", ["schoolId", "day", "category", "dimension"]),

  limitPolicies: defineTable({
    schoolId: v.optional(v.id("schools")),
    scope: v.union(v.literal("platform_default"), v.literal("school")),
    rules: v.array(
      v.object({
        category: v.union(
          v.literal("storage_bytes"),
          v.literal("bandwidth_bytes"),
          v.literal("model_tokens"),
          v.literal("render_milliseconds"),
          v.literal("collaboration_bytes"),
        ),
        period: v.union(
          v.literal("day"),
          v.literal("month"),
          v.literal("total"),
        ),
        warningAt: v.optional(v.number()),
        maximum: v.number(),
      }),
    ),
    enforcement: v.union(
      v.literal("disabled"),
      v.literal("simulate"),
      v.literal("enforced"),
    ),
    updatedByAccountId: v.id("accounts"),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_scope_school", ["scope", "schoolId"]),

  /**
   * Overrides of the two hard limits, AI each month and storage (09, "Limits"),
   * for everyone, a school or a person, now or until a date. The defaults live
   * in shared/limits.ts. `endsAt` is when it stops: its `until`, the moment
   * someone ended it, or NO_END. Ended ones are removed after 30 days.
   */
  limitOverrides: defineTable({
    scope: v.union(v.literal("everyone"), v.literal("school"), v.literal("person")),
    schoolId: v.optional(v.id("schools")),
    accountId: v.optional(v.id("accounts")),
    limit: v.union(v.literal("ai_month"), v.literal("storage"), v.literal("helpers_thread"), v.literal("helpers_project")),
    /** Millionths of a dollar for AI, bytes for storage, how many for helpers. */
    value: v.number(),
    /** The end its setter chose: midnight after that day, in the school's time zone. */
    until: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    endedByAccountId: v.optional(v.id("accounts")),
    endsAt: v.number(),
    setByAccountId: v.id("accounts"),
    setAt: v.number(),
  })
    .index("by_person", ["accountId", "limit", "endsAt"])
    .index("by_school", ["schoolId", "scope", "limit", "endsAt"])
    .index("by_scope", ["scope", "limit", "endsAt"])
    .index("by_ends", ["endsAt"]),

  /** Each person's bytes kept in Spectra, for the storage limit: one row per person. */
  personStorage: defineTable({
    accountId: v.id("accounts"),
    bytes: v.number(),
    updatedAt: v.number(),
  }).index("by_account", ["accountId"]),

  /** When a person's Code page last had prices looked up (aiUsage.ts), so a loop can't ask outside over and over. */
  priceAsks: defineTable({
    accountId: v.id("accounts"),
    askedAt: v.number(),
  }).index("by_account", ["accountId"]),

  secretRecords: defineTable({
    schoolId: v.optional(v.id("schools")),
    purpose: v.string(),
    ciphertext: v.string(),
    nonce: v.string(),
    authTag: v.string(),
    algorithm: v.literal("aes-256-gcm"),
    keyVersion: v.number(),
    fingerprint: v.string(),
    status: v.union(
      v.literal("active"),
      v.literal("rotated"),
      v.literal("revoked"),
    ),
    label: v.string(),
    createdByAccountId: v.id("accounts"),
    createdAt: v.number(),
    rotatedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("by_school_purpose", ["schoolId", "purpose"])
    .index("by_status", ["status"]),

  secretBridgeNonces: defineTable({
    nonce: v.string(),
    operation: v.string(),
    accountId: v.id("accounts"),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_nonce", ["nonce"])
    .index("by_expiry", ["expiresAt"]),

  schoolIntegrations: defineTable({
    schoolId: v.id("schools"),
    provider: v.literal("managebac"),
    baseUrl: v.string(),
    /** The school's own ManageBac site, learnt from the links in its tasks: the API never names it. */
    portalOrigin: v.optional(v.string()),
    referenceUrl: v.optional(v.string()),
    authHeaderName: v.string(),
    authScheme: v.union(v.literal("raw"), v.literal("bearer")),
    status: v.union(
      v.literal("disconnected"),
      v.literal("validating"),
      v.literal("connected"),
      v.literal("degraded"),
      v.literal("blocked"),
      v.literal("revoked"),
    ),
    tokenMode: v.literal("read_only"),
    secretPurpose: v.string(),
    credentialFingerprint: v.optional(v.string()),
    providerVersion: v.optional(v.string()),
    manifestVersion: v.number(),
    manifestSourceHash: v.optional(v.string()),
    capabilityCoverage: v.object({
      discovered: v.number(),
      verifiedReadable: v.number(),
      unverified: v.number(),
      failed: v.number(),
      quarantined: v.number(),
    }),
    syncPolicy: v.object({
      frequencyMinutes: v.number(),
      autoCreateClasses: v.boolean(),
      autoImportTasks: v.boolean(),
      autoApplySafeUpdates: v.boolean(),
      conflictMode: v.union(v.literal("review"), v.literal("ask_me")),
    }),
    freshnessSlaMinutes: v.number(),
    requestBudgetPerMinute: v.number(),
    bootstrapVersion: v.number(),
    lastValidatedAt: v.optional(v.number()),
    lastSyncAt: v.optional(v.number()),
    nextSyncAt: v.optional(v.number()),
    blockedReason: v.optional(v.string()),
    /** When a sync last looked at the school's own calendar (managebac:saveSchoolDays). */
    schoolDaysReadAt: v.optional(v.number()),
    /** Looks at a key ManageBac refused (managebac:lookAtRefusedKey): when the next one is, and how many found it still refused. */
    keyLook: v.optional(v.object({ at: v.number(), refused: v.number() })),
    rotationDueAt: v.optional(v.number()),
    createdByAccountId: v.id("accounts"),
    updatedByAccountId: v.id("accounts"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_provider", ["schoolId", "provider"])
    .index("by_status_next_sync", ["status", "nextSyncAt"]),

  integrationCapabilities: defineTable({
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    category: v.string(),
    name: v.string(),
    recordType: v.string(),
    method: v.literal("GET"),
    path: v.string(),
    purpose: v.string(),
    scope: v.union(
      v.literal("personal"),
      v.literal("class"),
      v.literal("school"),
    ),
    minimumRole: v.union(
      v.literal("student"),
      v.literal("teacher"),
      v.literal("school_admin"),
    ),
    pagination: v.union(
      v.literal("none"),
      v.literal("page"),
      v.literal("cursor"),
      v.literal("unknown"),
    ),
    changeStrategy: v.union(
      v.literal("full_reconciliation"),
      v.literal("modified_since"),
      v.literal("cursor"),
      v.literal("unknown"),
    ),
    freshnessSlaMinutes: v.number(),
    contractVersion: v.string(),
    responseSchemaHash: v.optional(v.string()),
    permissionState: v.union(
      v.literal("read_only"),
      v.literal("not_enabled"),
      v.literal("unverified"),
    ),
    verificationStatus: v.union(
      v.literal("verified"),
      v.literal("failed"),
      v.literal("quarantined"),
      v.literal("unverified"),
    ),
    routeSource: v.union(
      v.literal("tenant_reference"),
      v.literal("api_manager"),
      v.literal("manual_verified"),
    ),
    personalIdParameter: v.optional(v.string()),
    normalization: v.any(),
    lastVerifiedAt: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    lastErrorCode: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_integration", ["integrationId"])
    .index("by_school_status", ["schoolId", "verificationStatus"]),

  externalIdentityMappings: defineTable({
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    accountId: v.id("accounts"),
    providerUserId: v.optional(v.string()),
    providerUserIdHash: v.optional(v.string()),
    verifiedEmailHash: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("verified"),
      v.literal("no_match"),
      v.literal("ambiguous"),
      v.literal("revoked"),
    ),
    evidenceCapabilityId: v.optional(v.id("integrationCapabilities")),
    /** The student's year group from the identity lookup; CAS is read per year group. */
    providerYearGroupId: v.optional(v.string()),
    matchCount: v.number(),
    resolvedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_integration_account", ["integrationId", "accountId"])
    .index("by_school_status", ["schoolId", "status"]),

  /**
   * A person's explicit ManageBac class scope. This is deliberately separate
   * from the provider membership rows: a membership is evidence of access,
   * while this row is the user's planning choice. One row per account,
   * integration, class and academic period makes add/remove idempotent and
   * prevents a same-named provider class from crossing account or rollover
   * boundaries.
   */
  managebacClassSelections: defineTable({
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    accountId: v.id("accounts"),
    providerClassId: v.string(),
    providerRecordKey: v.string(),
    academicPeriodKey: v.optional(v.string()),
    selected: v.boolean(),
    retention: v.union(
      v.literal("keep_in_spectra"),
      v.literal("archive_projection"),
    ),
    selectionRevision: v.number(),
    selectedAt: v.optional(v.number()),
    deselectedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_integration", ["accountId", "integrationId"])
    .index("by_integration_account_class", [
      "integrationId",
      "accountId",
      "providerClassId",
    ]),

  externalRecords: defineTable({
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    providerRecordId: v.string(),
    providerRecordKey: v.string(),
    /** Canonical identity; legacy rows may be backfilled lazily. */
    sourceIdentityKey: v.optional(v.string()),
    recordType: v.string(),
    classification: v.union(
      v.literal("personal"),
      v.literal("class"),
      v.literal("school"),
      v.literal("public_resource"),
    ),
    audienceScope: externalRecordAudience,
    mappedAccountId: v.optional(v.id("accounts")),
    providerClassId: v.optional(v.string()),
    academicPeriodKey: v.optional(v.string()),
    /** The student's kind of data this personal record belongs to (shared/school-sync.ts).
     * Set at commit; preferences, purges and the School API read by it. */
    syncKind: v.optional(vSchoolSyncKind),
    normalized: v.any(),
    payloadVersion: v.string(),
    sourceHash: v.string(),
    sourceState: v.optional(externalRecordSourceState),
    sourceStateAt: v.optional(v.number()),
    sourceStateReason: v.optional(v.string()),
    sourceModifiedAt: v.optional(v.number()),
    provenanceUrl: v.optional(v.string()),
    tombstone: v.boolean(),
    tombstonedAt: v.optional(v.number()),
    /** Tasks only: when Spectra stops keeping it (shared/school-sync.ts, PAST_TASK_KEEP_MS). */
    expiresAt: v.optional(v.number()),
    fetchedAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_type_expiry", ["recordType", "expiresAt"])
    .index("by_integration_key", ["integrationId", "providerRecordKey", "sourceIdentityKey"])
    .index("by_source_identity", ["integrationId", "sourceIdentityKey"])
    .index("by_integration_type", ["integrationId", "recordType"])
    .index("by_account_type", ["mappedAccountId", "recordType"])
    .index("by_visibility_membership", ["integrationId", "providerClassId", "academicPeriodKey", "mappedAccountId", "recordType"])
    .index("by_class_type", ["providerClassId", "recordType"])
    .index("by_integration_class_type_account", ["integrationId", "providerClassId", "recordType", "mappedAccountId"])
    .index("by_account_kind_class", ["mappedAccountId", "syncKind", "providerClassId"])
    .index("by_school_updated", ["schoolId", "updatedAt"]),

  schoolRecordSummaries: defineTable({
    recordId: v.id("externalRecords"),
    recordCreatedAt: v.number(),
    mappedAccountId: v.id("accounts"),
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    syncKind: vSchoolSyncKind,
    recordType: v.string(),
    providerClassId: v.optional(v.string()),
    academicPeriodKey: v.optional(v.string()),
    providerRecordId: v.string(),
    audienceScope: externalRecordAudience,
    sourceState: v.optional(externalRecordSourceState),
    tombstone: v.boolean(),
    provenanceUrl: v.optional(v.string()),
    normalized: v.any(),
  })
    .index("by_record", ["recordId"])
    .index("by_account_kind_class_created", ["mappedAccountId", "syncKind", "providerClassId", "recordCreatedAt"]),

  // A record's small part, kept by a trigger: what a sync page compares (see externalRecordHeads.ts).
  externalRecordHeads: defineTable({
    recordId: v.id("externalRecords"),
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    sourceIdentityKey: v.optional(v.string()),
    sourceHash: v.string(),
    tombstone: v.boolean(),
    syncKind: v.optional(vSchoolSyncKind),
    sourceState: v.optional(externalRecordSourceState),
    sourceStateAt: v.optional(v.number()),
    sourceStateReason: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    settled: v.array(v.object({ account: v.string(), sourceHash: v.string(), at: v.number() })),
  })
    .index("by_record", ["recordId"])
    .index("by_source_identity", ["integrationId", "sourceIdentityKey"]),

  externalRecordRelations: defineTable({
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    sourceRecordId: v.id("externalRecords"),
    targetRecordId: v.id("externalRecords"),
    relationType: v.union(
      v.literal("belongs_to_class"),
      v.literal("assigned_to"),
      v.literal("scheduled_as"),
      v.literal("resource_for"),
      v.literal("assessment_for"),
      v.literal("deadline_for"),
      v.literal("derived_from"),
    ),
    createdAt: v.number(),
  })
    .index("by_source", ["sourceRecordId"])
    .index("by_target", ["targetRecordId"])
    .index("by_integration", ["integrationId"]),

  /**
   * Durable ledger for the bounded legacy identity migration. A duplicate is
   * recorded instead of deleted so existing overlays and projections remain
   * recoverable while an administrator resolves the provenance link.
   */
  externalRecordIdentityMigrations: defineTable({
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    legacyRecordId: v.id("externalRecords"),
    canonicalKey: v.string(),
    status: v.union(v.literal("linked"), v.literal("duplicate")),
    survivorRecordId: v.optional(v.id("externalRecords")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_legacy_record", ["legacyRecordId"]),

  externalRecordOverlays: defineTable({
    recordId: v.id("externalRecords"),
    schoolId: v.id("schools"),
    accountId: v.id("accounts"),
    notes: v.optional(v.string()),
    completion: v.optional(v.boolean()),
    reminders: v.optional(v.array(v.number())),
    tags: v.array(v.string()),
    alternativeStartAt: v.optional(v.number()),
    alternativeEndAt: v.optional(v.number()),
    placementWorkspaceId: v.optional(v.id("spectraWorkspaces")),
    linkedArtifactIds: v.array(v.id("spectraArtifacts")),
    sourceHashAtEdit: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_record_account", ["recordId", "accountId"])
    .index("by_account_updated", ["accountId", "updatedAt"])
    // School export pages through one school's rows instead of every tenant's.
    .index("by_school", ["schoolId", "updatedAt"]),

  schoolSyncBootstraps: defineTable({
    accountId: v.id("accounts"),
    integrationId: v.id("schoolIntegrations"),
    setupVersion: v.optional(v.number()),
    attemptCount: v.number(),
    lastAttemptAt: v.number(),
    nextAttemptAt: v.number(),
    completedAt: v.optional(v.number()),
    classesListedAt: v.optional(v.number()),
    classSelectionConfirmedAt: v.optional(v.number()),
  }).index("by_account_integration", ["accountId", "integrationId"]),

  externalSyncRuns: defineTable({
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    accountId: v.optional(v.id("accounts")),
    kind: v.union(
      v.literal("validation"),
      v.literal("identity"),
      v.literal("bootstrap"),
      v.literal("scheduled"),
      v.literal("manual"),
      v.literal("reconciliation"),
    ),
    status: v.union(
      v.literal("queued"),
      v.literal("leased"),
      v.literal("running"),
      v.literal("awaiting_review"),
      v.literal("completed"),
      v.literal("partial"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
    trigger: v.union(
      v.literal("user"),
      v.literal("school_admin"),
      v.literal("schedule"),
      v.literal("bootstrap"),
      v.literal("retry"),
      v.literal("ai"),
    ),
    bootstrapVersion: v.optional(v.number()),
    stage: v.string(),
    capabilityIds: v.array(v.id("integrationCapabilities")),
    currentCapabilityId: v.optional(v.id("integrationCapabilities")),
    cursorState: v.optional(v.any()),
    /** Staged provider projection work; the run stays running until it drains. */
    projectionWorkRemaining: v.optional(v.number()),
    projectionIngestionComplete: v.optional(v.boolean()),
    counts: v.object({
      fetched: v.number(),
      created: v.number(),
      updated: v.number(),
      unchanged: v.number(),
      tombstoned: v.number(),
      projected: v.number(),
      skipped: v.number(),
      quarantined: v.number(),
      conflicts: v.number(),
      errors: v.number(),
    }),
    leaseOwner: v.optional(v.string()),
    /** Fences late provider responses from an expired/replaced worker. */
    leaseToken: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    /** Snapshot of the account's class selection at claim time. */
    selectionRevision: v.optional(v.number()),
    /** What a scheduled pass read, for the next one to compare (managebac:checkUnchangedPass). */
    passDigest: v.optional(v.string()),
    /** The student's kind of data this job syncs. A school-wide reconciliation has none. */
    syncKind: v.optional(vSchoolSyncKind),
    /** Optional class scope carried by class-specific sync runs. */
    providerClassId: v.optional(v.string()),
    academicPeriodKey: v.optional(v.string()),
    attemptCount: v.number(),
    nextAttemptAt: v.number(),
    /** Where the pass last stopped, and how often in a row it stopped there again (managebac:suspendSync). */
    stalled: v.optional(v.object({ place: v.string(), times: v.number() })),
    errorCode: v.optional(v.string()),
    errorSummary: v.optional(v.string()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_integration_created", ["integrationId", "createdAt"])
    .index("by_account_created", ["accountId", "createdAt"])
    .index("by_account_integration_kind_created", ["accountId", "integrationId", "kind", "createdAt"])
    .index("by_integration_account_kind_status", ["integrationId", "accountId", "syncKind", "status"])
    .index("by_integration_status", ["integrationId", "status"])
    .index("by_school_created", ["schoolId", "createdAt"])
    // Finished runs past their two weeks (schoolSyncRuns.ts).
    .index("by_status_updated", ["status", "updatedAt"]),

  externalSyncCapabilityRuns: defineTable({
    syncRunId: v.id("externalSyncRuns"),
    integrationId: v.id("schoolIntegrations"),
    capabilityId: v.id("integrationCapabilities"),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("partial"),
      v.literal("failed"),
      v.literal("quarantined"),
      v.literal("skipped"),
    ),
    pageCount: v.number(),
    recordCount: v.number(),
    cursor: v.optional(v.string()),
    retryAfterAt: v.optional(v.number()),
    schemaHash: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    errorSummary: v.optional(v.string()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_sync_run", ["syncRunId"]),

  /**
   * One row per record a sync pass saw, written with the page that saw it.
   * A pass can span several requests, so the reconciliation that removes
   * records the provider no longer lists reads these rows instead of a key
   * set carried by one request. Deleted when the pass closes.
   */
  externalSyncSeenKeys: defineTable({
    syncRunId: v.id("externalSyncRuns"),
    schoolId: v.id("schools"),
    sourceIdentityKey: v.string(),
    providerRecordKey: v.string(),
  })
    .index("by_run_identity", ["syncRunId", "sourceIdentityKey"])
    .index("by_run_provider", ["syncRunId", "providerRecordKey"])
    .index("by_school", ["schoolId"]),

  externalSyncConflicts: defineTable({
    /** An accepted resolution still applying: rebase/keep to canonical rooms,
     * or any resolution across a school-wide record's projections in batches. */
    projectionResolution: v.optional(
      v.union(
        v.literal("rebase"),
        v.literal("keep_overlay"),
        v.literal("detach"),
        v.literal("archive_projection"),
        v.literal("link_existing"),
      ),
    ),
    projectionWorkRemaining: v.optional(v.number()),
    syncRunId: v.id("externalSyncRuns"),
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    accountId: v.optional(v.id("accounts")),
    recordId: v.id("externalRecords"),
    projectionType: v.union(
      v.literal("workspace"),
      v.literal("planner_task"),
      v.literal("timetable_event"),
      v.literal("resource"),
      v.literal("link"),
    ),
    projectionId: v.optional(v.string()),
    kind: v.union(
      v.literal("source_changed"),
      v.literal("source_removed"),
      v.literal("duplicate_projection"),
      v.literal("changed_due_date"),
      v.literal("ambiguous_relation"),
      v.literal("customization_overlap"),
    ),
    oldSource: v.any(),
    newSource: v.any(),
    overlay: v.optional(v.any()),
    affectedLinks: v.array(v.string()),
    suggestedActions: v.array(v.string()),
    status: v.union(
      v.literal("open"),
      v.literal("resolved"),
      v.literal("dismissed"),
    ),
    resolution: v.optional(
      v.union(
        v.literal("rebase"),
        v.literal("keep_overlay"),
        v.literal("detach"),
        v.literal("archive_projection"),
        v.literal("link_existing"),
      ),
    ),
    resolvedByAccountId: v.optional(v.id("accounts")),
    resolvedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_integration_status", ["integrationId", "status"])
    .index("by_account_status", ["accountId", "status"])
    .index("by_record_status", ["recordId", "status"])
    // A run an open conflict resolves through stays (schoolSyncRuns.ts).
    .index("by_run_status", ["syncRunId", "status"]),

  externalQuarantineRecords: defineTable({
    syncRunId: v.id("externalSyncRuns"),
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    capabilityId: v.id("integrationCapabilities"),
    providerRecordKeyHash: v.string(),
    payloadHash: v.string(),
    sanitizedSample: v.optional(v.any()),
    reasonCode: v.string(),
    contractVersion: v.string(),
    status: v.union(
      v.literal("open"),
      v.literal("reprocessed"),
      v.literal("dismissed"),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_integration_status", ["integrationId", "status"])
    .index("by_sync_run", ["syncRunId"]),

  externalProjections: defineTable({
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    recordId: v.id("externalRecords"),
    accountId: v.optional(v.id("accounts")),
    projectionType: v.union(
      v.literal("workspace"),
      v.literal("planner_task"),
      v.literal("timetable_event"),
      v.literal("resource"),
      v.literal("link"),
    ),
    projectionId: v.string(),
    providerKey: v.string(),
    sourceHash: v.string(),
    pendingProvider: v.optional(providerProjectionIntent),
    providerReceipt: v.optional(providerProjectionReceipt),
    overlayHash: v.optional(v.string()),
    /** A timetable slot's lessons exist up to `through` for this version of the slot. */
    lessonWindow: v.optional(v.object({ hash: v.string(), through: v.string() })),
    /** What ManageBac last changed in this task, until the student has seen it. */
    change: v.optional(v.union(
      v.object({ at: v.number(), kind: v.literal("removed") }),
      v.object({ at: v.number(), kind: v.literal("changed"), fields: v.array(v.union(
        v.object({ field: v.literal("due"), before: v.optional(v.number()), after: v.optional(v.number()) }),
        v.object({ field: v.literal("title"), before: v.string(), after: v.string() }),
        v.object({ field: v.literal("description"), before: v.optional(v.string()), after: v.optional(v.string()) }),
      )) }),
    )),
    state: v.union(
      v.literal("active"),
      v.literal("detached"),
      v.literal("tombstoned"),
      v.literal("conflicted"),
    ),
    bootstrapVersion: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_record_type", ["recordId", "projectionType"])
    .index("by_provider_key", ["integrationId", "providerKey"])
    .index("by_projection", ["projectionType", "projectionId"])
    .index("by_account_updated", ["accountId", "updatedAt"])
    /** A personal sync reads its own projections of a widely shared source. */
    .index("by_account_record", ["accountId", "recordId"])
    .index("by_account_change", ["accountId", "change.at"]),

  /**
   * School tasks becoming items (taskMoves.ts): one row per person, so the
   * move runs once, with what it did and until when it can be undone.
   */
  taskMoves: defineTable({
    accountId: v.id("accounts"),
    state: v.union(v.literal("running"), v.literal("done"), v.literal("undoing"), v.literal("undone"), v.literal("settled")),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    undoUntil: v.optional(v.number()),
    removed: v.number(),
    plans: v.number(),
    noticedAt: v.optional(v.number()),
    /** Which move: school tasks (none), or tasks the person made by hand ("hand"). */
    round: v.optional(v.literal("hand")),
  })
    .index("by_account", ["accountId"])
    .index("by_state_undo", ["state", "undoUntil"]),

  /** The saved list of what a task move changed, for 30 days of undo. */
  taskMoveChanges: defineTable({
    moveId: v.id("taskMoves"),
    accountId: v.id("accounts"),
    artifactId: v.id("spectraArtifacts"),
    /** The school task, for school tasks. */
    recordId: v.optional(v.id("externalRecords")),
    /** The calendar row a hand-made task became ("row"). */
    itemId: v.optional(v.id("calendarItems")),
    action: v.union(v.literal("removed"), v.literal("plan"), v.literal("row")),
    oldTitle: v.string(),
    oldNodeName: v.optional(v.string()),
    oldParentId: v.optional(v.id("orgNodes")),
    /** The projection a removed work had, put back on undo. */
    projection: v.optional(v.any()),
  })
    .index("by_move", ["moveId"])
    .index("by_account", ["accountId"]),

  /**
   * Account-scoped receipt for an explicit provider-resource download. The
   * provider record id never comes from a URL, and a source revision is never
   * overwritten by a later import. This ledger is also the retry/replay seam.
   */
  managebacResourceImports: defineTable({
    integrationId: v.id("schoolIntegrations"),
    schoolId: v.id("schools"),
    accountId: v.id("accounts"),
    sourceRecordId: v.id("externalRecords"),
    sourceHash: v.string(),
    requestKey: v.string(),
    status: v.union(
      v.literal("started"),
      v.literal("importing"),
      v.literal("imported"),
      v.literal("failed"),
    ),
    artifactId: v.optional(v.id("spectraArtifacts")),
    contentHash: v.optional(v.string()),
    bytes: v.optional(v.number()),
    mimeType: v.optional(v.string()),
    nativeFormat: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    errorSummary: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_source", ["accountId", "sourceRecordId", "sourceHash"])
    .index("by_account_source_record", ["accountId", "sourceRecordId"])
    .index("by_account_request", ["accountId", "requestKey"])
    .index("by_school_updated", ["schoolId", "updatedAt"]),

  /**
   * A student's mode for one kind of School data (docs/product/SCHOOL.md). No row means the
   * kind's default. Background sync reads these; nothing syncs for Off.
   */
  schoolSyncPreferences: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    integrationId: v.id("schoolIntegrations"),
    kind: vSchoolSyncKind,
    mode: vSchoolSyncMode,
    updatedAt: v.number(),
  })
    .index("by_account_integration_kind", ["accountId", "integrationId", "kind"])
    .index("by_school", ["schoolId"]),

  /** One class's mode for one kind, overriding the student's mode for that kind. */
  schoolSyncClassOverrides: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    integrationId: v.id("schoolIntegrations"),
    providerClassId: v.string(),
    kind: vSchoolSyncKind,
    mode: vSchoolSyncMode,
    updatedAt: v.number(),
  })
    .index("by_account_integration_kind_class", ["accountId", "integrationId", "kind", "providerClassId"])
    .index("by_school", ["schoolId"]),

  /**
   * Where one student's sync job for one kind stands: last and next run, and the last problem
   * in plain words. `dueAt` is when the background worker should run it next.
   */
  schoolSyncStates: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    integrationId: v.id("schoolIntegrations"),
    kind: vSchoolSyncKind,
    state: vSchoolSyncState,
    dueAt: v.optional(v.number()),
    dueTrigger: v.optional(vSchoolSyncTrigger),
    /** Past tasks only: the one class and due-date range a queued request brings back. */
    dueWindow: v.optional(v.object({ classId: v.string(), from: v.number(), to: v.number() })),
    lastRunAt: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    lastSyncRunId: v.optional(v.id("externalSyncRuns")),
    errorCode: v.optional(v.string()),
    errorSummary: v.optional(v.string()),
    /** Failed runs in a row; each waits twice as long as the last (managebac:failSync). */
    failureStreak: v.optional(v.number()),
    /** What the last completed pass read; a scheduled pass that reads the same finishes without writing. */
    passDigest: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_account_integration_kind", ["accountId", "integrationId", "kind"])
    .index("by_due", ["dueAt"])
    .index("by_school", ["schoolId"]),

  /**
   * A file one student keeps from School: a dropbox submission fetched on demand, or CAS
   * evidence they added. Readable only by that student. Bytes live in storage once per
   * student and content hash.
   */
  schoolFiles: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    integrationId: v.id("schoolIntegrations"),
    /** The submission or CAS experience it belongs to. */
    sourceRecordId: v.id("externalRecords"),
    origin: v.union(v.literal("dropbox"), v.literal("cas_evidence")),
    providerFileId: v.optional(v.string()),
    filename: v.string(),
    mimeType: v.string(),
    state: v.union(v.literal("listed"), v.literal("fetching"), v.literal("cached"), v.literal("failed")),
    bytes: v.optional(v.number()),
    /** SHA-256 of the bytes, hex. */
    contentHash: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")),
    /** Text extracted for search, bounded. */
    extractedText: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    errorSummary: v.optional(v.string()),
    fetchedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_source", ["accountId", "sourceRecordId"])
    .index("by_account_hash", ["accountId", "contentHash"])
    .index("by_account_updated", ["accountId", "updatedAt"])
    .index("by_storage", ["storageId"])
    .index("by_school", ["schoolId"]),

  /** A CAS reflection written in Spectra. ManageBac's API can't store it (CAS_WRITE_BACK). */
  casReflections: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    experienceRecordId: v.id("externalRecords"),
    body: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_experience", ["accountId", "experienceRecordId"])
    .index("by_school", ["schoolId"]),

  /** Which of the seven CAS learning outcomes one experience meets, tagged by the student. */
  casOutcomeTags: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    experienceRecordId: v.id("externalRecords"),
    outcomes: v.array(v.number()),
    updatedAt: v.number(),
  })
    .index("by_account_experience", ["accountId", "experienceRecordId"])
    .index("by_school", ["schoolId"]),

  calendarItems: defineTable({
    ownerAccountId: v.id("accounts"),
    /** Optional: a person without a school, or whose membership ended, keeps a calendar (docs/workspace/04). */
    schoolId: v.optional(v.id("schools")),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    kind: v.union(
      v.literal("official_event"),
      v.literal("official_deadline"),
      v.literal("task"),
      v.literal("scheduled_work_block"),
      v.literal("personal_event"),
      v.literal("milestone"),
      v.literal("reminder"),
    ),
    title: v.string(),
    notes: v.optional(v.string()),
    startAt: v.optional(v.number()),
    endAt: v.optional(v.number()),
    allDay: v.boolean(),
    timezone: v.string(),
    timePrecision: v.union(
      v.literal("exact"),
      v.literal("verified_period"),
      v.literal("date_only"),
      v.literal("unknown"),
    ),
    status: v.union(
      v.literal("active"),
      v.literal("completed"),
      v.literal("cancelled"),
      v.literal("removed"),
    ),
    sourceLocked: v.boolean(),
    sourceProvider: v.optional(v.string()),
    sourceRecordId: v.optional(v.id("externalRecords")),
    sourceKey: v.optional(v.string()),
    /** Copied here from another app through ChatGPT or Claude: which one, when, and the words it had then. The item stays the person's own. */
    copiedFrom: v.optional(v.object({ app: v.string(), at: v.number(), title: v.string(), notes: v.optional(v.string()) })),
    sourceHash: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceFreshAt: v.optional(v.number()),
    sourceCapabilityState: v.optional(
      v.union(
        v.literal("available"),
        v.literal("refreshing"),
        v.literal("stale"),
        v.literal("partial"),
        v.literal("permission_denied"),
        v.literal("unsupported"),
        v.literal("schema_incompatible"),
        v.literal("unavailable"),
      ),
    ),
    location: v.optional(v.string()),
    teacher: v.optional(v.string()),
    classId: v.optional(v.string()),
    planArtifactId: v.optional(v.id("spectraArtifacts")),
    planTaskId: v.optional(v.string()),
    taskItemId: v.optional(v.id("calendarItems")),
    officialDeadlineItemId: v.optional(v.id("calendarItems")),
    /** Brought in from an imported calendar: an entry to see, never made into a task. */
    plain: v.optional(v.boolean()),
    linkedArtifactIds: v.array(v.id("spectraArtifacts")),
    recurrence: v.optional(v.string()),
    /** Shared by the events of one repeating lesson. Each is a real event, so one can move or go alone. */
    seriesId: v.optional(v.string()),
    legacyArtifactId: v.optional(v.id("spectraArtifacts")),
    legacyEventId: v.optional(v.string()),
    /** When a task was done: 30 days later the sweeper removes it (04, "How long things stay"). */
    completedAt: v.optional(v.number()),
    /** Caller-owned identity for retrying one scheduled work-block request. */
    idempotencyKey: v.optional(v.string()),
    /** Original request and source identity; canonical targets remain on the block. */
    scheduleScope: v.optional(v.object({
      requestTaskItemId: v.optional(v.id("calendarItems")),
      requestPlanTaskId: v.optional(v.string()),
      sourceRecordId: v.optional(v.id("externalRecords")),
    })),
    revision: v.number(),
    createdBy: v.union(
      v.literal("human"),
      v.literal("ai"),
      v.literal("source"),
      v.literal("migration"),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_start", ["ownerAccountId", "startAt"])
    .index("by_account_status", ["ownerAccountId", "status"])
    .index("by_account_kind", ["ownerAccountId", "kind"])
    .index("by_source_key", ["ownerAccountId", "sourceKey"])
    .index("by_source_record", ["sourceRecordId"])
    .index("by_plan_task", ["planArtifactId", "planTaskId"])
    .index("by_legacy_event", ["legacyArtifactId", "legacyEventId"])
    .index("by_schedule_idempotency", ["ownerAccountId", "idempotencyKey"])
    .index("by_account_series", ["ownerAccountId", "seriesId"])
    .index("by_status_completed", ["status", "completedAt"]),

  // Calendar discovery never needs the payload-bearing planner/timetable
  // artifact or the canonical calendar row. These two compact tables are
  // maintained by the same mutation trigger as their canonical writers.
  calendarItemReadModels: defineTable({
    readModelVersion: v.number(),
    itemId: v.id("calendarItems"),
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    kind: v.union(
      v.literal("official_event"),
      v.literal("official_deadline"),
      v.literal("task"),
      v.literal("scheduled_work_block"),
      v.literal("personal_event"),
      v.literal("milestone"),
      v.literal("reminder"),
    ),
    title: v.string(),
    notes: v.optional(v.string()),
    startAt: v.optional(v.number()),
    endAt: v.optional(v.number()),
    allDay: v.boolean(),
    timezone: v.string(),
    timePrecision: v.union(
      v.literal("exact"),
      v.literal("verified_period"),
      v.literal("date_only"),
      v.literal("unknown"),
    ),
    status: v.union(
      v.literal("active"),
      v.literal("completed"),
      v.literal("cancelled"),
      v.literal("removed"),
    ),
    sourceLocked: v.boolean(),
    sourceProvider: v.optional(v.string()),
    sourceRecordId: v.optional(v.id("externalRecords")),
    sourceKey: v.optional(v.string()),
    sourceHash: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceFreshAt: v.optional(v.number()),
    sourceCapabilityState: v.optional(
      v.union(
        v.literal("available"),
        v.literal("refreshing"),
        v.literal("stale"),
        v.literal("partial"),
        v.literal("permission_denied"),
        v.literal("unsupported"),
        v.literal("schema_incompatible"),
        v.literal("unavailable"),
      ),
    ),
    location: v.optional(v.string()),
    teacher: v.optional(v.string()),
    classId: v.optional(v.string()),
    seriesId: v.optional(v.string()),
    planArtifactId: v.optional(v.id("spectraArtifacts")),
    planTaskId: v.optional(v.string()),
    taskItemId: v.optional(v.id("calendarItems")),
    officialDeadlineItemId: v.optional(v.id("calendarItems")),
    linkedArtifactIds: v.array(v.id("spectraArtifacts")),
    recurrence: v.optional(v.string()),
    legacyArtifactId: v.optional(v.id("spectraArtifacts")),
    legacyEventId: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
    copiedFrom: v.optional(v.object({ app: v.string(), at: v.number() })),
    revision: v.number(),
    createdBy: v.union(
      v.literal("human"),
      v.literal("ai"),
      v.literal("source"),
      v.literal("migration"),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_item", ["itemId"])
    .index("by_account_status_title_item", ["ownerAccountId", "status", "title", "itemId"])
    .index("by_account_source_kind", ["ownerAccountId", "sourceRecordId", "kind"])
    .index("by_account_task_status", ["ownerAccountId", "taskItemId", "status"])
    .index("by_account_status_kind_updated_item", [
      "ownerAccountId",
      "status",
      "kind",
      "updatedAt",
      "itemId",
    ])
    .index("by_account_updated", ["ownerAccountId", "updatedAt"]),

  // One row per UTC day makes overlap discovery indexed and bounded. Very
  // long-running items also get a `__wide__` row so no date range is silently
  // truncated when a block spans more than the materialized horizon.
  calendarItemRangeBuckets: defineTable({
    readModelVersion: v.number(),
    itemId: v.id("calendarItems"),
    ownerAccountId: v.id("accounts"),
    status: v.union(
      v.literal("active"),
      v.literal("completed"),
      v.literal("cancelled"),
      v.literal("removed"),
    ),
    bucketKey: v.string(),
    startAt: v.optional(v.number()),
    endAt: v.optional(v.number()),
  })
    .index("by_account_status_bucket", [
      "ownerAccountId",
      "status",
      "bucketKey",
    ])
    .index("by_item_bucket", ["itemId", "bucketKey"]),

  calendarPlanTaskReadModels: defineTable({
    readModelVersion: v.number(),
    planArtifactId: v.id("spectraArtifacts"),
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    planUpdatedAt: v.number(),
    planTitle: v.string(),
    taskId: v.string(),
    title: v.string(),
    notes: v.optional(v.string()),
    dueAt: v.optional(v.number()),
    taskStatus: v.union(v.literal("active"), v.literal("completed")),
    scheduled: v.boolean(),
    planStatus: v.union(
      v.literal("active"),
      v.literal("draft"),
      v.literal("archived"),
      v.literal("deleted"),
    ),
    sourceRecordId: v.optional(v.id("externalRecords")),
    updatedAt: v.number(),
  })
    .index("by_plan_task", ["planArtifactId", "taskId"])
    .index("by_plan", ["planArtifactId"])
    .index("by_account_status", ["ownerAccountId", "planStatus", "taskStatus"])
    .index("by_account_plan_status_updated_task", [
      "ownerAccountId",
      "planStatus",
      "updatedAt",
      "planArtifactId",
      "taskId",
    ])
    .index("by_account_updated", ["ownerAccountId", "updatedAt"]),

  // Calendar migration state is a compact, resumable companion to the legacy
  // timetable artifact. It avoids reopening every timetable body on mount.
  calendarMigrationReadModels: defineTable({
    readModelVersion: v.number(),
    legacyArtifactId: v.id("spectraArtifacts"),
    ownerAccountId: v.id("accounts"),
    schoolId: v.id("schools"),
    artifactStatus: v.union(
      v.literal("active"),
      v.literal("draft"),
      v.literal("archived"),
      v.literal("deleted"),
    ),
    migrationStatus: v.union(
      v.literal("missing"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("partial"),
      v.literal("failed"),
    ),
    migratedCount: v.number(),
    skippedCount: v.number(),
    eventOffset: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_legacy_artifact", ["legacyArtifactId"])
    .index("by_account_status", [
      "ownerAccountId",
      "artifactStatus",
      "migrationStatus",
    ])
    .index("by_account_artifact_status_updated_legacy", [
      "ownerAccountId",
      "artifactStatus",
      "updatedAt",
      "legacyArtifactId",
    ])
    .index("by_account_updated", ["ownerAccountId", "updatedAt"]),

  calendarPeriodMaps: defineTable({
    schoolId: v.id("schools"),
    periodKey: v.string(),
    label: v.string(),
    startMinutes: v.number(),
    endMinutes: v.number(),
    timezone: v.string(),
    weekdays: v.array(v.number()),
    verifiedByAccountId: v.id("accounts"),
    verifiedAt: v.number(),
    source: v.union(v.literal("school_admin"), v.literal("provider_contract")),
    sourceVersion: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_school_period", ["schoolId", "periodKey"])
    .index("by_school_updated", ["schoolId", "updatedAt"]),

  /*
   * Calendars and task lists from outside Spectra, shown side by side as
   * layers (docs/workspace/04-calendar-tasks.md). A person's own: a Google or
   * Outlook calendar, a task list, or a calendar link. A school's: a link the
   * school admin adds, read by every member. Nothing is copied between them.
   */
  calendarLayers: defineTable({
    accountId: v.optional(v.id("accounts")),
    schoolId: v.optional(v.id("schools")),
    connectionId: v.optional(v.id("cloudConnections")),
    source: v.union(v.literal("google"), v.literal("microsoft"), v.literal("link")),
    kind: v.union(v.literal("calendar"), v.literal("tasks")),
    /** The provider's calendar or list id; for a link, a hash of its address. */
    providerId: v.string(),
    /** A calendar link's address. Never sent to the page whole. */
    url: v.optional(v.string()),
    name: v.string(),
    colour: v.string(),
    writable: v.boolean(),
    shown: v.boolean(),
    primary: v.optional(v.boolean()),
    hideDuplicates: v.optional(v.boolean()),
    showDeclined: v.optional(v.boolean()),
    /** Google's sync token or Graph's delta link: only what changed is fetched next. */
    cursor: v.optional(v.string()),
    fetchedAt: v.optional(v.number()),
    checkedAt: v.optional(v.number()),
    /** Set by a push or Sync now; the next fetch clears it. */
    changedAt: v.optional(v.number()),
    /** When it is read again if nothing says it moved (convex/calendarWatch.ts). None: hidden, or the person is away. */
    checkAt: v.optional(v.number()),
    /** Google or Outlook says when it moves, until then; and when they were last asked to. */
    watchedUntil: v.optional(v.number()),
    watchAskedAt: v.optional(v.number()),
    state: v.union(v.literal("ready"), v.literal("syncing"), v.literal("no_access"), v.literal("too_big"), v.literal("failed")),
    error: v.optional(v.string()),
    itemCount: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account", ["accountId", "createdAt"])
    .index("by_school", ["schoolId", "createdAt"])
    .index("by_connection", ["connectionId", "kind"])
    .index("by_source_checked", ["source", "checkedAt"])
    .index("by_check", ["checkAt"]),

  /*
   * A cache of outside events and tasks inside the window (30 days back, 180
   * ahead). Lean on purpose: no read models, no triggers. The page reads it by
   * layer and date and merges it with Spectra's own items in the browser.
   */
  outsideItems: defineTable({
    layerId: v.id("calendarLayers"),
    kind: v.union(v.literal("event"), v.literal("task")),
    providerId: v.string(),
    icalUid: v.optional(v.string()),
    title: v.string(),
    /** Events: start and end. All-day ones run from UTC midnight to UTC midnight. Tasks: none. */
    startAt: v.optional(v.number()),
    endAt: v.optional(v.number()),
    allDay: v.boolean(),
    timezone: v.optional(v.string()),
    location: v.optional(v.string()),
    description: v.optional(v.string()),
    status: v.optional(v.union(v.literal("confirmed"), v.literal("tentative"), v.literal("cancelled"))),
    declined: v.optional(v.boolean()),
    dueAt: v.optional(v.number()),
    doneAt: v.optional(v.number()),
    /** A repeating series, kept once; the browser expands it. */
    rule: v.optional(v.string()),
    exdates: v.optional(v.array(v.number())),
    seriesId: v.optional(v.string()),
    originalStartAt: v.optional(v.number()),
    /** Outlook gives each date of a series by itself; this is the series it belongs to. */
    masterId: v.optional(v.string()),
    /** Other people are invited: it is changed where they are told about it. */
    guests: v.optional(v.boolean()),
    repeats: v.boolean(),
    webUrl: v.optional(v.string()),
    version: v.optional(v.string()),
    /** After this (plus 30 days) the sweeper removes the row: an event's end, a series' last day, a done task's done time. */
    keepUntil: v.number(),
    updatedAt: v.number(),
  })
    .index("by_keep", ["keepUntil"])
    .index("by_layer_start", ["layerId", "startAt"])
    .index("by_layer_provider", ["layerId", "providerId"])
    .index("by_layer_repeats", ["layerId", "repeats"])
    .index("by_layer_done", ["layerId", "doneAt"]),

  /** Moves whenever something a person's calendar shows changes, so an unchanged calendar isn't read and sent again. */
  calendarStamps: defineTable({
    accountId: v.id("accounts"),
    stamp: v.number(),
  }).index("by_account", ["accountId"]),

  /*
   * What a person attaches to an outside event, task or a lesson: keyed by
   * the provider's identity (or the lesson's slot and date), so it outlives
   * the cached row leaving the window.
   */
  outsideItemLinks: defineTable({
    accountId: v.id("accounts"),
    key: v.string(),
    title: v.string(),
    workIds: v.array(v.id("spectraArtifacts")),
    note: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_account_key", ["accountId", "key"]),

  /*
   * A school year's days, copied from ManageBac's own calendar: which dates
   * have school, and each one's day of the timetable's cycle. One small row
   * per school year, more only when programmes keep different calendars.
   * Lessons are worked out from this and the timetable, never stored per date.
   */
  schoolDays: defineTable({
    schoolId: v.id("schools"),
    yearStartsOn: v.string(),
    yearEndsOn: v.string(),
    /** ManageBac's programmes this calendar is for, by code and by name ("diploma", "IB Diploma"). */
    programs: v.optional(v.array(v.string())),
    cycleLength: v.number(),
    /** The cycle day of each date from yearStartsOn on; 0 is a day without school (shared/school-days.ts). */
    days: v.optional(v.array(v.number())),
    readAt: v.number(),
    updatedAt: v.number(),
    // Set by hand until ManageBac's own calendar was read (December 2026). Nothing reads them; the first read replaces the row.
    terms: v.optional(v.array(v.object({ startsOn: v.string(), endsOn: v.string() }))),
    daysOff: v.optional(v.array(v.object({ startsOn: v.string(), endsOn: v.optional(v.string()), name: v.optional(v.string()), from: v.union(v.literal("admin"), v.literal("calendar")) }))),
    breakRule: v.optional(v.union(v.literal("continue"), v.literal("restart"))),
    corrections: v.optional(v.array(v.object({ weekOf: v.string(), week: v.number(), at: v.number() }))),
  }).index("by_school_year", ["schoolId", "yearStartsOn"]),

  /** The secret link that shows a person's Spectra events in another calendar. Reset makes a new one. */
  calendarFeeds: defineTable({
    accountId: v.id("accounts"),
    token: v.string(),
    createdAt: v.number(),
    readAt: v.optional(v.number()),
  })
    .index("by_token", ["token"])
    .index("by_account", ["accountId"]),

  calendarMigrations: defineTable({
    ownerAccountId: v.id("accounts"),
    schoolId: v.id("schools"),
    legacyArtifactId: v.id("spectraArtifacts"),
    version: v.number(),
    status: v.union(
      v.literal("running"),
      v.literal("completed"),
      v.literal("partial"),
      v.literal("failed"),
    ),
    migratedCount: v.number(),
    skippedCount: v.number(),
    errorSummary: v.optional(v.string()),
    eventOffset: v.optional(v.number()),
    startedAt: v.number(),
    completedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_legacy_artifact", ["legacyArtifactId"])
    .index("by_account_status", ["ownerAccountId", "status"]),

  spectraWorkspaces: defineTable({
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    title: v.string(),
    description: v.optional(v.string()),
    icon: v.optional(v.string()),
    color: v.optional(v.string()),
    /** The engraving chosen for its cover (shared/workspace-motifs.ts), and what its name was found to mean when nobody chose. */
    motif: v.optional(v.string()),
    motifGuess: v.optional(v.object({ name: v.string(), motif: v.optional(v.string()) })),
    starterKey: v.optional(v.string()),
    /** The course syllabus this workspace follows (shared/syllabus) and the read-only artifact that shows it. */
    syllabus: v.optional(v.object({
      id: v.string(),
      level: v.optional(v.union(v.literal("SL"), v.literal("HL"))),
      artifactId: v.optional(v.id("spectraArtifacts")),
      version: v.optional(v.string()),
      /** The pinned Syllabus folder the course documents are filed in. */
      folderId: v.optional(v.id("orgNodes")),
      /** The guide's assessment (with the internal assessment) and its command terms, beside the syllabus. */
      parts: v.optional(v.object({
        assessment: v.optional(v.id("spectraArtifacts")),
        reference: v.optional(v.id("spectraArtifacts")),
      })),
    })),
    /** SYLLABUS_BUNDLE_VERSION and folder layout last checked here, so a class sync skips the check when nothing changed. */
    syllabusBundle: v.optional(v.string()),
    // A class: the student's chosen kind for the workspace. Absent, a
    // workspace made for a ManageBac class is one and any other is not.
    isClass: v.optional(v.boolean()),
    sourceContext: v.optional(
      v.object({
        provider: v.string(),
        integrationId: v.id("schoolIntegrations"),
        sourceRecordId: v.id("externalRecords"),
        providerClassId: v.optional(v.string()),
        academicPeriodKey: v.optional(v.string()),
        sourceHash: v.string(),
        freshAt: v.number(),
        projectedTitle: v.optional(v.string()),
        capabilityState: v.union(
          v.literal("available"),
          v.literal("stale"),
          v.literal("partial"),
        ),
        availableCapabilities: v.array(v.string()),
        missingCapabilities: v.array(v.string()),
      }),
    ),
    aiState: v.optional(
      v.union(
        v.literal("creating"),
        v.literal("updating"),
        v.literal("edited"),
        v.literal("failed"),
      ),
    ),
    aiRunId: v.optional(v.id("spectraAiRuns")),
    aiExecutionId: v.optional(v.string()),
    aiPending: v.optional(v.boolean()),
    aiStateExpiresAt: v.optional(v.number()),
    aiPreview: v.optional(
      v.object({
        title: v.optional(v.string()),
        description: v.optional(v.string()),
        icon: v.optional(v.string()),
        color: v.optional(v.string()),
        startedAt: v.number(),
      }),
    ),
    permanentDeleteJobId: v.optional(v.id("workspaceDeletionJobs")),
    // New work filed here is shared with the workspace's people at once.
    // Absent: new work starts private and is shared one by one.
    shareNewWork: v.optional(v.boolean()),
    status: v.union(v.literal("active"), v.literal("archived")),
    defaultView: v.union(
      v.literal("cards"),
      // Legacy storage-only values. D30 forbids new writes and every read is
      // normalized by spectraWorkspaces.liveWorkspace. Remove these literals
      // only after the separately executed data migration has rewritten rows.
      v.literal("canvas"),
      v.literal("timeline"),
      v.literal("library"),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
    lastActivityAt: v.number(),
  })
    .index("by_account_status", ["ownerAccountId", "status"])
    .index("by_account_status_activity", [
      "ownerAccountId",
      "status",
      "lastActivityAt",
    ])
    .index("by_account_starter", ["ownerAccountId", "starterKey"])
    .index("by_school_status", ["schoolId", "status"])
    .index("by_school_starter_status", ["schoolId", "starterKey", "status"])
    .index("by_school_activity", ["schoolId", "lastActivityAt"])
    .index("by_school_status_activity", ["schoolId", "status", "lastActivityAt"])
    .index("by_account_activity", ["ownerAccountId", "lastActivityAt"])
    .index("by_ai_run", ["aiRunId"]),

  // A workspace someone shared with this account, shown inside one of the
  // account's own: a teacher's "Physics 11" inside the student's ManageBac
  // class. Each shared workspace shows in at most one place per account.
  workspaceLinks: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    workspaceId: v.id("spectraWorkspaces"),
    linkedWorkspaceId: v.id("spectraWorkspaces"),
    createdAt: v.number(),
  })
    .index("by_account_workspace", ["accountId", "workspaceId"])
    .index("by_account_linked", ["accountId", "linkedWorkspaceId"]),

  workspaceDeletionJobs: defineTable({
    workspaceId: v.id("spectraWorkspaces"),
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    requestedByAccountId: v.id("accounts"),
    phase: v.union(
      v.literal("detach_artifact_metadata"),
      v.literal("move_children"),
      v.literal("detach_threads"),
      v.literal("detach_runs"),
      v.literal("delete_memory_evidence"),
      v.literal("expire_memory_claims"),
      v.literal("finalize"),
      v.literal("complete"),
    ),
    cursor: v.optional(v.string()),
    movedChildCount: v.number(),
    detachedArtifactCount: v.number(),
    detachedThreadCount: v.number(),
    detachedRunCount: v.number(),
    deletedEvidenceCount: v.number(),
    expiredClaimCount: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_workspace", ["workspaceId", "createdAt"]),

  deviceBackups: defineTable({
    accountId: v.id("accounts"),
    storeId: v.string(),
    /** Convex storage: older computers, and backups made before the blob store. */
    storageId: v.optional(v.id("_storage")),
    /** The R2 key (`d/<accountId>/…`) the bytes are kept under. */
    blobKey: v.optional(v.string()),
    bytes: v.number(),
    works: v.number(),
    /** Holds every work rather than what changed since the last one. */
    full: v.boolean(),
    createdAt: v.number(),
    /** The computer's name when it was backed up, so a restore can say where from. */
    computerName: v.optional(v.string()),
    /** Stores whose works this backup carries edits for, after they moved there. */
    handOverTo: v.optional(v.array(v.string())),
  })
    .index("by_account", ["accountId", "createdAt"])
    .index("by_storage", ["storageId"])
    .index("by_account_store", ["accountId", "storeId", "createdAt"])
    .index("by_blob_key", ["blobKey"]),

  /** A code project's backup: packs of its files, in the order they were made. Its person's alone. */
  codeBackups: defineTable({
    accountId: v.id("accounts"),
    /** Its item in the Library. */
    artifactId: v.id("spectraArtifacts"),
    storageId: v.optional(v.id("_storage")),
    blobKey: v.optional(v.string()),
    bytes: v.number(),
    /** The first pack of everything; those before it aren't needed once one after it ends. */
    begins: v.boolean(),
    /** Carries the list of files: the packs up to here make a whole backup. */
    ends: v.boolean(),
    files: v.number(),
    computerName: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_account", ["accountId", "createdAt"])
    .index("by_storage", ["storageId"])
    .index("by_artifact", ["artifactId", "createdAt"])
    .index("by_blob_key", ["blobKey"]),

  /** Requests too large for the server's body limit, held in storage until it has read them. */
  stagedUploads: defineTable({
    accountId: v.id("accounts"),
    storageId: v.optional(v.id("_storage")),
    createdAt: v.number(),
  })
    .index("by_account", ["accountId"])
    .index("by_storage", ["storageId"])
    .index("by_created", ["createdAt"]),

  /** Works made online only because Spectra for desktop was away. They go to
   * the computer they were meant for as soon as it answers again. */
  deviceWorksAwaiting: defineTable({
    accountId: v.id("accounts"),
    artifactId: v.id("spectraArtifacts"),
    /** The computer it was made on, when that is known. */
    storeId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_account", ["accountId", "createdAt"])
    .index("by_artifact", ["artifactId"]),

  /** Kept on a computer and now in a shared place: that computer sends them
   * online for the others, at once or when it is on again (placeOnlineShared.ts). */
  deviceWorksShared: defineTable({
    accountId: v.id("accounts"),
    artifactId: v.id("spectraArtifacts"),
    /** The computer that holds it. */
    storeId: v.string(),
    createdAt: v.number(),
  })
    .index("by_account", ["accountId", "createdAt"])
    .index("by_account_store", ["accountId", "storeId", "createdAt"])
    .index("by_artifact", ["artifactId"]),

  /** Someone changed where their work is kept: what is on the other side follows. One per account. */
  deviceWorkMoves: defineTable({
    accountId: v.id("accounts"),
    to: v.union(v.literal("device"), v.literal("cloud")),
    /** The computer to move to; moving online, every computer sends what it holds. */
    storeId: v.optional(v.string()),
    /** Each change of mind. A computer still moving for an earlier one stops. */
    revision: v.number(),
    /** Nothing moves before this, so a choice undone straight away moves nothing. */
    startsAt: v.number(),
    state: v.union(v.literal("waiting"), v.literal("moving"), v.literal("done")),
    total: v.optional(v.number()),
    moved: v.number(),
    /** Can't move (shared, published). */
    stayed: v.number(),
    /** Too large for the Bridge: an open Spectra moves them. */
    left: v.number(),
    /** Open or just edited: moved once they are left alone. */
    later: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_account", ["accountId"]),

  spectraArtifacts: defineTable({
    /** Kept on a computer through Bridge rather than here. */
    storageHome: v.optional(v.literal("device")),
    /** Which computer's store has it. */
    storageStoreId: v.optional(v.string()),
    /** Its words reached that store once; from then on a missing copy is never re-seeded empty. */
    storageSeeded: v.optional(v.boolean()),
    /** Counts moves between a computer and the cloud: each move starts a fresh live history. */
    storageEpoch: v.optional(v.number()),
    /** When it last moved onto a computer: backups from before hold an earlier history. */
    storageMovedAt: v.optional(v.number()),
    // Set by a rename until the live document says something else.
    renamedFromTitle: v.optional(v.string()),
    /** An official course document (shared/syllabus and the stored IB guide). Read-only; its words are read from the shared copy. */
    syllabus: v.optional(v.object({
      id: v.string(),
      level: v.optional(v.union(v.literal("SL"), v.literal("HL"))),
      version: v.string(),
      /** Which course document: the syllabus (absent), the assessment pages, or the command terms and glossary. */
      part: v.optional(v.union(v.literal("syllabus"), v.literal("assessment"), v.literal("reference"))),
    })),
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    resourceClass: v.optional(
      v.union(
        v.literal("artifact"),
        v.literal("resource"),
        v.literal("thread_reference"),
      ),
    ),
    nativeFormat: v.optional(v.string()),
    compatibilityProfile: v.optional(
      v.union(
        v.literal("strict-native"),
        v.literal("enhanced"),
        v.literal("spectra-native"),
      ),
    ),
    blueprintKey: v.string(),
    title: v.string(),
    summary: v.optional(v.string()),
    content: v.any(),
    schemaVersion: v.optional(v.number()),
    contentHash: v.optional(v.string()),
    projectionPayloadRef: v.optional(v.string()),
    projectionPayloadDigest: v.optional(v.string()),
    pendingPayloadRef: v.optional(v.string()),
    pendingContentHash: v.optional(v.string()),
    pendingBaseRevision: v.optional(v.string()),
    protectedBaseContent: v.optional(v.any()),
    protectedBaseContentHash: v.optional(v.string()),
    protectedBaseTextIndex: v.optional(v.string()),
    protectedOriginal: v.optional(v.boolean()),
    currentVersionId: v.optional(v.id("spectraArtifactVersions")),
    syncState: v.optional(
      v.union(
        v.literal("synchronizing"),
        v.literal("synchronized"),
        v.literal("reconnecting"),
        v.literal("unsynchronized"),
        v.literal("conflict"),
        v.literal("permission_lost"),
      ),
    ),
    validity: v.optional(
      v.union(v.literal("valid"), v.literal("invalid"), v.literal("checking")),
    ),
    validityIssues: v.optional(
      v.array(
        v.object({
          code: v.string(),
          regionId: v.optional(v.string()),
          message: v.string(),
        }),
      ),
    ),
    /** Linked to a Notion page or a Google file: its edits flag those links (cloudBindings). */
    cloudBound: v.optional(v.boolean()),
    /** Legacy: the live frontier moved to `artifactLiveState`; read through `liveVectorOf`, written never. */
    liveStateVectorHash: v.optional(v.string()),
    lastSynchronizedAt: v.optional(v.number()),
    textIndex: v.optional(v.string()),
    tags: v.array(v.string()),
    status: v.union(
      v.literal("active"),
      v.literal("draft"),
      v.literal("archived"),
      v.literal("deleted"),
    ),
    deletionGeneration: v.optional(v.number()),
    deletionRequestedAt: v.optional(v.number()),
    aiState: v.optional(
      v.union(
        v.literal("creating"),
        v.literal("updating"),
        v.literal("edited"),
        v.literal("failed"),
      ),
    ),
    aiRunId: v.optional(v.id("spectraAiRuns")),
    aiExecutionId: v.optional(v.string()),
    aiProgress: v.optional(v.number()),
    aiStateExpiresAt: v.optional(v.number()),
    aiPreview: v.optional(
      v.object({
        title: v.optional(v.string()),
        summary: v.optional(v.string()),
        content: v.optional(v.any()),
        tags: v.optional(v.array(v.string())),
        changedPaths: v.optional(v.array(v.string())),
        effectTitle: v.optional(v.string()),
        effectDetail: v.optional(v.string()),
        effectActivity: v.optional(
          v.union(
            v.literal("create"),
            v.literal("edit"),
            v.literal("verify"),
            v.literal("other"),
          ),
        ),
        effectRegionHint: v.optional(v.string()),
        effectOperationIndex: v.optional(v.number()),
        startedAt: v.number(),
      }),
    ),
    aiEffects: v.optional(
      v.array(
        v.object({
          effectId: v.string(),
          runId: v.id("spectraAiRuns"),
          executionId: v.string(),
          operationIndex: v.optional(v.number()),
          title: v.string(),
          detail: v.optional(v.string()),
          activity: v.union(
            v.literal("create"),
            v.literal("edit"),
            v.literal("verify"),
            v.literal("other"),
          ),
          regionHint: v.optional(v.string()),
          regionIds: v.array(v.string()),
          changedPaths: v.array(v.string()),
          state: v.union(v.literal("active"), v.literal("settling")),
          startedAt: v.number(),
          updatedAt: v.number(),
          expiresAt: v.optional(v.number()),
        }),
      ),
    ),
    createdFrom: v.optional(
      v.object({
        source: v.union(
          v.literal("chat"),
          v.literal("workspace"),
          v.literal("artifact"),
          v.literal("manual"),
          v.literal("ai"),
        ),
        threadId: v.optional(v.id("spectraThreads")),
        runId: v.optional(v.id("spectraAiRuns")),
        workspaceId: v.optional(v.id("spectraWorkspaces")),
        operationId: v.optional(v.id("spectraOperations")),
        allocationContentDigest: v.optional(v.string()),
        sourceArtifactIds: v.optional(v.array(v.id("spectraArtifacts"))),
        sourceThreadIds: v.optional(v.array(v.id("spectraThreads"))),
        sourceAttachmentNames: v.optional(v.array(v.string())),
        sourceAttachmentIds: v.optional(v.array(v.string())),
        sourceBundle: v.optional(v.any()),
        contextSummary: v.optional(v.string()),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_status", ["ownerAccountId", "status"])
    .index("by_account_updated", ["ownerAccountId", "updatedAt"])
    .index("by_account_created", ["ownerAccountId", "createdAt"])
    .index("by_account_status_updated", [
      "ownerAccountId",
      "status",
      "updatedAt",
    ])
    .index("by_account_blueprint", ["ownerAccountId", "blueprintKey"])
    .index("by_pending_payload_ref", ["pendingPayloadRef"])
    .index("by_school_status", ["schoolId", "status", "updatedAt"])
    .index("by_ai_run", ["aiRunId"])
    .index("by_created_thread", ["createdFrom.threadId", "updatedAt"])
    .index("by_created_workspace", ["createdFrom.workspaceId"])
    .searchIndex("search_text", {
      searchField: "textIndex",
      filterFields: ["ownerAccountId", "blueprintKey", "status"],
    }),

  // Library/board reads must never hydrate the payload-bearing artifact row.
  // This bounded projection is maintained transactionally by the artifact and
  // organization write seams; `projection` is an explicit allowlist assembled
  // in orgTreeShared rather than a spread of the source document.
  spectraArtifactSummaries: defineTable({
    // Versioned authority/read metadata.  Legacy rows may omit these fields
    // until the bounded backfill has visited them; readers must use the
    // canonical row only for that mixed-record repair path.
    readModelVersion: v.optional(v.number()),
    artifactId: v.id("spectraArtifacts"),
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    blueprintKey: v.string(),
    status: v.union(
      v.literal("active"),
      v.literal("draft"),
      v.literal("archived"),
      v.literal("deleted"),
    ),
    updatedAt: v.number(),
    searchText: v.string(),
    createdAt: v.optional(v.number()),
    createdFromThreadId: v.optional(v.id("spectraThreads")),
    createdFromWorkspaceId: v.optional(v.id("spectraWorkspaces")),
    aiRunId: v.optional(v.id("spectraAiRuns")),
    currentVersionId: v.optional(v.id("spectraArtifactVersions")),
    contentHash: v.optional(v.string()),
    schemaVersion: v.optional(v.number()),
    deletionGeneration: v.optional(v.number()),
    projection: v.any(),
  })
    .index("by_artifact", ["artifactId"])
    .index("by_account_created", ["ownerAccountId", "createdAt"])
    .index("by_account_status_updated", [
      "ownerAccountId",
      "status",
      "updatedAt",
    ])
    .index("by_school_status_updated_id", ["schoolId", "status", "updatedAt", "artifactId"])
    .index("by_account_status_updated_id", ["ownerAccountId", "status", "updatedAt", "artifactId"])
    .index("by_account_blueprint_status_updated", [
      "ownerAccountId",
      "blueprintKey",
      "status",
      "updatedAt",
    ])
    // The catalog graph's owned stream for one type (the agent library), in
    // the same (updatedAt, artifactId) order as the untyped stream above.
    .index("by_account_blueprint_status_updated_id", [
      "ownerAccountId",
      "blueprintKey",
      "status",
      "updatedAt",
      "artifactId",
    ])
    .index("by_created_thread", ["createdFromThreadId", "updatedAt"])
    .index("by_ai_run", ["aiRunId", "updatedAt"]),

  // Revision facts are needed by synchronization/detail consumers but are not
  // part of the hot Library/board summary. Keeping them separate prevents a
  // content checkpoint from changing an undisplayed field on every list row.
  spectraArtifactRevisionFacts: defineTable({
    readModelVersion: v.number(),
    artifactId: v.id("spectraArtifacts"),
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    currentVersionId: v.optional(v.id("spectraArtifactVersions")),
    contentHash: v.optional(v.string()),
    schemaVersion: v.optional(v.number()),
    deletionGeneration: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_artifact", ["artifactId"]),

  bridgeDevices: defineTable({
    accountId: v.id("accounts"),
    payloadUploadCursor: v.optional(v.string()),
    installationId: v.optional(v.string()),
    name: v.string(),
    platform: v.string(),
    credentialHash: v.string(),
    protocolVersion: v.string(),
    appVersion: v.string(),
    pairedAt: v.number(),
    lastSeenAt: v.number(),
    // Last "Sync now" for everything on this account, so repeated presses wait.
    syncNowAt: v.optional(v.number()),
    state: v.union(
      v.literal("active"),
      v.literal("revoked"),
      v.literal("lost"),
    ),
    /**
     * What the Bridge last said about itself (bridge:reportHealth), so the
     * Devices page can show a computer it cannot reach locally. The problem
     * is a stable code ("folder-unavailable", "folder-error"); Spectra words it.
     */
    health: v.optional(v.object({
      paused: v.boolean(),
      folders: v.number(),
      problem: v.optional(v.string()),
      problemFolder: v.optional(v.string()),
      lastSyncAt: v.optional(v.number()),
      reportedAt: v.number(),
    })),
    /** When files older than Spectra's copy were last sent again. */
    filesCaughtUpAt: v.optional(v.number()),
    /** Where else this computer can sync from, besides folders, and whether
     * each is ready right now (absent from older Bridges: folders only). */
    providers: v.optional(v.array(v.object({
      key: v.literal("onenote"),
      available: v.boolean(),
      reason: v.optional(v.string()),
    }))),
    /** The Codex and Claude Code it has, and how an update of one goes (absent from older ones). */
    programs: v.optional(v.array(vDeviceProgram)),
    /** Whether it may get the person's GitHub key (githubComputers.ts): asked, and since when they said yes. It holds for one pairing. */
    github: v.optional(v.object({ pairedAt: v.number(), askedAt: v.number(), provedAt: v.optional(v.number()) })),
  })
    .index("by_account_installation", ["accountId", "installationId"])
    .index("by_account_state", ["accountId", "state"])
    .index("by_credential_hash", ["credentialHash"]),

  /** A desktop sign-in passed from the person's own browser: the Clerk
   * sign-in ticket sealed with a key only the desktop window and that browser
   * know. Taken once, gone within minutes. */
  desktopSignIns: defineTable({
    handoffId: v.string(),
    accountId: v.id("accounts"),
    sealed: v.string(),
    expiresAt: v.number(),
  })
    .index("by_handoff", ["handoffId"])
    .index("by_account", ["accountId"]),

  bridgePairingChallenges: defineTable({
    accountId: v.id("accounts"),
    challengeHash: v.string(),
    shortCode: v.string(),
    browserOrigin: v.string(),
    expiresAt: v.number(),
    confirmedAt: v.optional(v.number()),
    consumedAt: v.optional(v.number()),
  })
    .index("by_challenge_hash", ["challengeHash"])
    .index("by_account_expiry", ["accountId", "expiresAt"]),

  bridgeMounts: defineTable({
    accountId: v.id("accounts"),
    deviceId: v.id("bridgeDevices"),
    rootLabel: v.string(),
    // A basename only. Absolute paths remain on the device.
    selectedFile: v.optional(v.string()),
    // What the mount reads: a folder of files (absent) or a OneNote notebook.
    provider: v.optional(v.literal("onenote")),
    grantId: v.string(),
    rootKey: v.optional(v.string()),
    /** A notebook whose folder was deleted in the Library: this grant stops syncing. */
    removedInSpectraAt: v.optional(v.number()),
    /**
     * The owner turned on "Sync folders and deletes too" (02-sync.md): a file
     * deleted on the computer goes to Spectra's Trash, through the mass-change
     * guard. Absent, a folder behaves as it did before.
     */
    syncDeletes: v.optional(v.boolean()),
    rootOrgNodeId: v.optional(v.id("orgNodes")),
    policyId: v.optional(v.id("syncPolicies")),
    state: v.union(
      v.literal("active"),
      v.literal("detached"),
      v.literal("revoked"),
    ),
    fileCount: v.number(),
    lastScanAt: v.optional(v.number()),
    lastScanId: v.optional(v.string()),
    doubleSyncRisk: v.boolean(),
    // Where it is inside a cloud drive (OneDrive or the like), the same on
    // every computer whatever the path there, and the drive's account when the
    // computer can tell. Both are digests.
    cloudKey: v.optional(v.string()),
    cloudAccount: v.optional(v.string()),
    /** The place with the drive itself in it (a personal drive's account, a school drive's address), from newer Bridges. */
    driveKey: v.optional(v.string()),
    // Set by hand: this folder is the same one as that mount on another
    // computer (OneDrive or the like at a different path there), so their
    // files are one set of works with a copy on each computer.
    linkedToMountId: v.optional(v.id("bridgeMounts")),
    /** The source this folder is a route of (sources.ts): the same folder reached online shares it. */
    sourceId: v.optional(v.id("sources")),
    /** New, and maybe a OneDrive folder already synced online: its files wait for Microsoft's answer until then (sourcePlaces.ts). */
    placingUntil: v.optional(v.number()),
    /** Folders of source material it set aside, and what the person said about them (asideShared.ts). */
    aside: v.optional(vAside),
    /** The one pass over this folder's files that is running or was last to run, and when it started (bridgeSync.ts markMountFiles). */
    filesPass: v.optional(v.string()),
    filesPassAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_state", ["accountId", "state"])
    .index("by_source", ["sourceId"])
    .index("by_device_state", ["deviceId", "state"])
    .index("by_device_root_key", ["deviceId", "rootKey"])
    .index("by_device_grant", ["deviceId", "grantId"])
    .index("by_account_cloud_key", ["accountId", "cloudKey"])
    .index("by_linked_to", ["linkedToMountId"])
    .index("by_root_org_node", ["rootOrgNodeId"]),

  syncPolicies: defineTable({
    accountId: v.id("accounts"),
    scopeKind: v.union(
      v.literal("account"),
      v.literal("mount"),
      v.literal("workspace"),
      v.literal("folder"),
      v.literal("item"),
    ),
    scopeId: v.string(),
    preset: v.union(
      v.literal("spectra"),
      v.literal("device"),
      v.literal("both"),
      v.literal("linked"),
    ),
    contentDirection: v.union(
      v.literal("local-to-spectra"),
      v.literal("spectra-to-local"),
      v.literal("bidirectional"),
      v.literal("manual"),
    ),
    discovery: v.union(
      v.literal("auto"),
      v.literal("ask"),
      v.literal("explicit"),
    ),
    structure: v.union(
      v.literal("independent"),
      v.literal("mirror-to-disk"),
      v.literal("mirror-from-disk"),
      v.literal("mirror-both"),
      v.literal("ask"),
    ),
    cloudContent: v.union(
      v.literal("full"),
      v.literal("metadata-only"),
      v.literal("none"),
    ),
    localMirrorGrantId: v.optional(v.string()),
    includeGlobs: v.array(v.string()),
    excludeGlobs: v.array(v.string()),
    hasNewExclusionDefaults: v.optional(v.boolean()),
    timing: v.union(
      v.literal("continuous"),
      v.literal("on-save-open"),
      v.literal("manual"),
    ),
    protectedOriginal: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_account_scope", ["accountId", "scopeKind", "scopeId"]),

  syncPolicyChanges: defineTable({
    accountId: v.id("accounts"),
    scopeKind: v.union(
      v.literal("account"),
      v.literal("mount"),
      v.literal("workspace"),
      v.literal("folder"),
      v.literal("item"),
    ),
    scopeId: v.string(),
    action: v.union(v.literal("override"), v.literal("revert")),
    before: v.optional(v.any()),
    after: v.optional(v.any()),
    actorKind: v.union(
      v.literal("user"),
      v.literal("ai"),
      v.literal("migration"),
    ),
    idempotencyKey: v.string(),
    createdAt: v.number(),
  })
    .index("by_account_key", ["accountId", "idempotencyKey"])
    .index("by_scope_created", [
      "accountId",
      "scopeKind",
      "scopeId",
      "createdAt",
    ]),

  storageStrategyTransitions: defineTable({
    accountId: v.id("accounts"),
    workId: v.id("spectraArtifacts"),
    idempotencyKey: v.string(),
    fromPreset: v.union(
      v.literal("spectra"),
      v.literal("device"),
      v.literal("both"),
      v.literal("linked"),
    ),
    toPreset: v.union(
      v.literal("spectra"),
      v.literal("device"),
      v.literal("both"),
      v.literal("linked"),
    ),
    state: v.union(
      v.literal("pending"),
      v.literal("verified"),
      v.literal("failed"),
      v.literal("conflicted"),
      v.literal("cancelled"),
    ),
    before: v.any(),
    after: v.optional(v.any()),
    errorCode: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_key", ["accountId", "idempotencyKey"])
    .index("by_account_state", ["accountId", "state"])
    .index("by_work_created", ["workId", "createdAt"])
    .index("by_state_updated", ["state", "updatedAt"]),

  syncStructureDecisions: defineTable({
    accountId: v.id("accounts"),
    scopeKind: v.union(
      v.literal("account"),
      v.literal("mount"),
      v.literal("workspace"),
      v.literal("folder"),
      v.literal("item"),
    ),
    scopeId: v.string(),
    direction: v.union(
      v.literal("spectra-to-disk"),
      v.literal("disk-to-spectra"),
    ),
    action: v.union(v.literal("propagate"), v.literal("ignore")),
    /**
     * What the answer decides (02, "First-time questions"). Rows from before
     * it was recorded decide moves and renames, as they always did.
     */
    operation: v.optional(v.union(v.literal("delete"), v.literal("move-out"), v.literal("move-in"))),
    /** The answer as the person picked it ("keep-synced", "both"...); `action` is what the engine does with it. */
    answer: v.optional(v.string()),
    /** "Ask me each time": the question stays, and the answer isn't remembered. */
    ask: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_account_scope_direction", [
    "accountId",
    "scopeKind",
    "scopeId",
    "direction",
    "operation",
  ]),

  syncDiscoveryRequests: defineTable({
    accountId: v.id("accounts"),
    deviceId: v.id("bridgeDevices"),
    mountId: v.id("bridgeMounts"),
    localResourceId: v.string(),
    relativePath: v.string(),
    size: v.number(),
    contentHash: v.optional(v.string()),
    nativeFormat: v.string(),
    state: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("ignored"),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_mount_state", ["mountId", "state"])
    .index("by_device_resource", ["deviceId", "localResourceId"])
    // A file the person picked inside a synced folder, before Bridge has
    // reported it: found by its path when Bridge does.
    .index("by_mount_path", ["mountId", "relativePath"]),

  /** A Bridge's last answer for an unchanged discovery page, so an older
   * Bridge rescanning the same files costs one small read, not a pass over
   * every replica. Short-lived; any change to the files misses it. */
  bridgeDiscoveryDigests: defineTable({
    mountId: v.id("bridgeMounts"),
    digest: v.string(),
    registrations: v.array(v.any()),
    expiresAt: v.number(),
  })
    .index("by_mount_digest", ["mountId", "digest"])
    .index("by_expires", ["expiresAt"]),

  workReplicas: defineTable({
    accountId: v.id("accounts"),
    workId: v.id("spectraArtifacts"),
    kind: v.union(v.literal("cloud"), v.literal("local")),
    deviceId: v.optional(v.id("bridgeDevices")),
    mountId: v.optional(v.id("bridgeMounts")),
    localResourceId: v.optional(v.string()),
    relativePath: v.optional(v.string()),
    nativeFormat: v.string(),
    payloadRef: v.optional(v.string()),
    pendingPayloadRef: v.optional(v.string()),
    pendingContentHash: v.optional(v.string()),
    pendingBaseRevision: v.optional(v.string()),
    lastSeenScanId: v.optional(v.string()),
    protectedOriginal: v.optional(v.boolean()),
    preservedCarryVersion: v.optional(v.number()),
    fidelityMap: v.optional(v.any()),
    compatibilityProfile: v.optional(
      v.union(
        v.literal("strict-native"),
        v.literal("enhanced"),
        v.literal("spectra-native"),
      ),
    ),
    revision: v.string(),
    baseRevision: v.optional(v.string()),
    contentHash: v.optional(v.string()),
    projectionBasePayloadRef: v.optional(v.string()),
    projectionBaseRevision: v.optional(v.string()),
    projectionBaseContent: v.optional(v.any()),
    projectionBaseContentHash: v.optional(v.string()),
    projectionBaseTextIndex: v.optional(v.string()),
    projectionBaseFidelityMap: v.optional(v.any()),
    nativeReceipt: v.optional(v.any()),
    state: v.union(
      v.literal("current"),
      v.literal("ahead"),
      v.literal("behind"),
      v.literal("diverged"),
      v.literal("pending"),
      v.literal("error"),
      v.literal("unavailable"),
    ),
    lastVerifiedAt: v.optional(v.number()),
    retryAt: v.optional(v.number()),
    errorCode: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    errorAt: v.optional(v.number()),
    unavailableReason: v.optional(v.string()),
    // Where it stood when its folder's drive went away, to stand there again after.
    stateBefore: v.optional(v.string()),
    // Someone opened a work whose native content was never read (a OneNote
    // page family discovered without a payload): the Bridge reads it next.
    exportRequestedAt: v.optional(v.number()),
    // A visit asked for a page Spectra already has (`requestExport` refresh).
    exportRefreshedAt: v.optional(v.number()),
    // When someone last had the OneNote page open in Spectra. OneNote pages stay
    // on the computer: their content travels only around a visit.
    contentWantedAt: v.optional(v.number()),
    nativeObservationId: v.optional(v.id("syncOperations")),
    updatedAt: v.number(),
  })
    .index("by_work", ["workId"])
    .index("by_device_export", ["deviceId", "exportRequestedAt"])
    .index("by_account_state", ["accountId", "state"])
    .index("by_mount", ["mountId"])
    .index("by_mount_state", ["mountId", "state"])
    .index("by_device_resource", ["deviceId", "localResourceId"])
    .index("by_device_state", ["deviceId", "state"])
    .index("by_device_mount_path", ["deviceId", "mountId", "relativePath"])
    .index("by_account_content_hash", ["accountId", "contentHash"])
    .index("by_work_kind", ["workId", "kind"])
    .index("by_work_kind_account", ["workId", "kind", "accountId"])
    .index("by_payload_ref", ["payloadRef"])
    .index("by_pending_payload_ref", ["pendingPayloadRef"])
    .index("by_projection_base_payload_ref", ["projectionBasePayloadRef"])
    .index("by_state_updated", ["state", "updatedAt"]),

  syncOperations: defineTable({
    accountId: v.id("accounts"),
    workId: v.id("spectraArtifacts"),
    replicaId: v.optional(v.id("workReplicas")),
    idempotencyKey: v.string(),
    direction: v.union(
      v.literal("local-to-cloud"),
      v.literal("cloud-to-local"),
      v.literal("migration"),
      v.literal("external"),
    ),
    revisionBefore: v.optional(v.string()),
    revisionAfter: v.optional(v.string()),
    state: v.union(
      v.literal("pending"),
      v.literal("applied"),
      v.literal("verified"),
      v.literal("failed"),
      v.literal("conflicted"),
    ),
    actorKind: v.union(
      v.literal("user"),
      v.literal("ai"),
      v.literal("external-edit"),
      v.literal("reconciliation"),
      v.literal("migration"),
      v.literal("restore"),
    ),
    runId: v.optional(v.id("spectraAiRuns")),
    nativeReceipt: v.optional(v.any()),
    readbackOf: v.optional(v.id("bridgeWriteRequests")),
    reconciliationReceipt: v.optional(v.object({
      versionId: v.id("spectraArtifactVersions"),
      roomId: v.id("collaborationRooms"),
      sequence: v.number(),
      updateDigest: v.string(),
      projectionHash: v.string(),
      localReplicaId: v.id("workReplicas"),
      localPayloadRef: v.string(),
      localRevision: v.string(),
      nativeBaseRevision: v.optional(v.string()),
      committedAt: v.number(),
    })),
    errorCode: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_key", ["accountId", "idempotencyKey"])
    .index("by_account_key_replica", ["accountId", "idempotencyKey", "replicaId"])
    .index("by_work_created", ["workId", "createdAt"])
    .index("by_work_account_created", ["workId", "accountId", "createdAt"])
    .index("by_state_updated", ["state", "updatedAt"]),

  /**
   * Needs you (02, "Where it lives"): one row per open decision only the person can make, across Spectra. Raised
   * and cleared by the triggers on its causes (orgNodeMutation.ts), so a row is truth while open and gone when
   * settled or when its cause goes away. `causeKey` names the cause ("conflict:<id>", "cloud:<id>", ...).
   */
  // A Library row that was removed for good, kept 30 days so a device's index
  // drops it on its next catch-up (06, "Loading fast").
  libraryRemovals: defineTable({
    accountId: v.id("accounts"),
    nodeId: v.string(),
    removedAt: v.number(),
  })
    .index("by_account_removed", ["accountId", "removedAt"])
    .index("by_removed", ["removedAt"]),
  needsYou: defineTable({
    accountId: v.id("accounts"),
    kind: v.union(
      v.literal("clash"),
      v.literal("held_batch"),
      v.literal("missing_folder"),
      v.literal("reconnect"),
      v.literal("failed_write"),
      v.literal("send_failed"),
      v.literal("choose"),
    ),
    causeKey: v.string(),
    /** One plain sentence: what needs deciding. */
    title: v.string(),
    detail: v.optional(v.string()),
    workId: v.optional(v.id("spectraArtifacts")),
    /** An email that couldn't be sent, opened by its buttons. */
    emailId: v.optional(v.id("emailEnvelopes")),
    /** The buttons that settle it; each opens the place the decision is made. */
    actions: v.array(
      v.object({
        label: v.string(),
        to: v.union(v.literal("work"), v.literal("connections"), v.literal("devices"), v.literal("settle"), v.literal("show"), v.literal("mail"), v.literal("folders")),
        /** For `settle`: the choice the button makes in place (a held batch). `show` lists what it holds, in place. */
        settle: v.optional(v.union(v.literal("trash-held"), v.literal("keep-held"), v.literal("retry"))),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_updated", ["accountId", "updatedAt"])
    .index("by_account_cause", ["accountId", "causeKey"]),

  /**
   * Things deleted at their source (02-sync.md, "A delete at the source never
   * takes the content"). Pending while the mass-change guard gathers its
   * batch, held when the guard stops it, trashed once the artifact went to
   * Spectra's Trash (the bell's notice), kept or restored when the person
   * chose so. A held row never expires; the rest go 30 days after they settle.
   */
  sourceDeletes: defineTable({
    accountId: v.id("accounts"),
    /** `mount:<id>` or `connection:<id>`: one batch per source. */
    sourceKey: v.string(),
    workId: v.id("spectraArtifacts"),
    /** "Ana's laptop", "Google Drive", "Notion". */
    where: v.string(),
    /** The synced folder, for the held batch's sentence. */
    folder: v.optional(v.string()),
    title: v.string(),
    replicaId: v.optional(v.id("workReplicas")),
    bindingId: v.optional(v.id("cloudBindings")),
    /** Not deleted but rewritten into something that can't be opened (as ransomware does): Spectra kept its own version. */
    reason: v.optional(v.literal("unreadable")),
    state: v.union(v.literal("pending"), v.literal("held"), v.literal("trashed"), v.literal("kept"), v.literal("restored")),
    readAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_source_state", ["sourceKey", "state"])
    .index("by_account_state_updated", ["accountId", "state", "updatedAt"])
    .index("by_work_state", ["workId", "state"])
    .index("by_state_updated", ["state", "updatedAt"]),

  syncConflicts: defineTable({
    accountId: v.id("accounts"),
    workId: v.id("spectraArtifacts"),
    replicaIds: v.array(v.id("workReplicas")),
    regionIds: v.array(v.string()),
    partNames: v.array(v.string()),
    previews: v.optional(
      v.array(
        v.object({
          regionId: v.string(),
          spectra: v.string(),
          external: v.string(),
          /** Word's whole paragraph, for showing it in place (docx paragraphs only). */
          externalBlock: v.optional(v.any()),
          /** Spectra's whole paragraph, so both sides draw the way the editor does. */
          spectraBlock: v.optional(v.any()),
        }),
      ),
    ),
    localRevision: v.string(),
    spectraRevision: v.string(),
    localPayloadRef: v.optional(v.string()),
    spectraPayloadRef: v.optional(v.string()),
    state: v.union(
      v.literal("open"),
      v.literal("resolving-spectra"),
      v.literal("resolved-merged"),
      v.literal("resolved-local"),
      v.literal("resolved-spectra"),
      v.literal("forked"),
      v.literal("abandoned"),
    ),
    resolutionRequestId: v.optional(v.id("bridgeWriteRequests")),
    forkedWorkId: v.optional(v.id("spectraArtifacts")),
    errorCode: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    resolvedAt: v.optional(v.number()),
  })
    .index("by_work_state", ["workId", "state"])
    .index("by_work_account_state", ["workId", "accountId", "state"])
    .index("by_request_account_state", ["resolutionRequestId", "accountId", "state"])
    .index("by_account_state", ["accountId", "state"])
    .index("by_local_payload_ref", ["localPayloadRef"])
    .index("by_spectra_payload_ref", ["spectraPayloadRef"])
    .index("by_state_updated", ["state", "updatedAt"]),

  bridgeWriteRequests: defineTable({
    /** Spectra's own revision when the write was queued, when the file was on another one: behind it, or changed too. */
    cloudBaseRevision: v.optional(v.string()),
    accountId: v.id("accounts"),
    workId: v.id("spectraArtifacts"),
    replicaId: v.id("workReplicas"),
    deviceId: v.id("bridgeDevices"),
    mountId: v.id("bridgeMounts"),
    localResourceId: v.string(),
    relativePath: v.string(),
    payloadRef: v.string(),
    baseRevision: v.string(),
    targetRevision: v.string(),
    contentHash: v.string(),
    idempotencyKey: v.string(),
    regionIds: v.array(v.string()),
    partNames: v.array(v.string()),
    projectionBaseContent: v.optional(v.any()),
    projectionBaseContentHash: v.optional(v.string()),
    projectionBaseTextIndex: v.optional(v.string()),
    projectionBaseFidelityMap: v.optional(v.any()),
    nativeReceipt: v.optional(v.any()),
    // "changeset": the payload is a list of edits the Bridge applies (OneNote),
    // and the verified revision is what the Bridge read back, not the payload's hash.
    writeMode: v.optional(v.literal("changeset")),
    state: v.union(
      v.literal("pending"),
      v.literal("claimed"),
      v.literal("verified"),
      v.literal("failed"),
      v.literal("conflicted"),
    ),
    errorCode: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    claimedAt: v.optional(v.number()),
    // An Office unlock can race with the Bridge's "still locked" response.
    // Preserve that signal until the active claim completes so it can retry
    // on the shared first-delay window instead of the old exponential delay.
    officeUnlockedAt: v.optional(v.number()),
    // A claim is a lease, not just a request state. These additive fields let
    // a late worker acknowledgement be rejected after a reclaim.
    claimGeneration: v.optional(v.number()),
    claimToken: v.optional(v.string()),
    retryAt: v.optional(v.number()),
    attemptCount: v.optional(v.number()),
    /** Tries made while Office held the file; bounded per file (shared/sync-protocol.ts). */
    lockedTries: v.optional(v.number()),
    /** Tries that failed for any other reason. */
    failedTries: v.optional(v.number()),
    /** Claims in a row the computer never answered. */
    unansweredClaims: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_device_state", ["deviceId", "state"])
    .index("by_device_state_retry", ["deviceId", "state", "retryAt"])
    .index("by_device_state_claimed", ["deviceId", "state", "claimedAt"])
    .index("by_replica_state", ["replicaId", "state", "createdAt"])
    .index("by_work_created", ["workId", "createdAt"])
    .index("by_account_key", ["accountId", "idempotencyKey"])
    .index("by_account_key_replica", ["accountId", "idempotencyKey", "replicaId"])
    .index("by_payload_state", ["payloadRef", "state"])
    .index("by_state_updated", ["state", "updatedAt"])
    // Pending writes past their expiry (replicas.ts sweepReplicaTruth).
    .index("by_state_expires", ["state", "expiresAt"]),
  // The document a Bridge write was asked against (convex/bridgeWriteBase.ts):
  // kept apart so batches of write requests stay small.
  bridgeWriteBases: defineTable({
    requestId: v.id("bridgeWriteRequests"),
    content: v.optional(v.any()),
    textIndex: v.optional(v.string()),
    fidelityMap: v.optional(v.any()),
    createdAt: v.number(),
  })
    .index("by_request", ["requestId"])
    .index("by_created", ["createdAt"]),

  bridgeFsRequests: defineTable({
    accountId: v.id("accounts"),
    workId: v.id("spectraArtifacts"),
    replicaId: v.id("workReplicas"),
    deviceId: v.id("bridgeDevices"),
    mountId: v.id("bridgeMounts"),
    nodeId: v.optional(v.id("orgNodes")),
    localResourceId: v.string(),
    direction: v.union(
      v.literal("spectra-to-disk"),
      v.literal("disk-to-spectra"),
    ),
    kind: v.union(v.literal("move"), v.literal("rename"), v.literal("delete")),
    sourceRelativePath: v.string(),
    targetRelativePath: v.optional(v.string()),
    idempotencyKey: v.string(),
    state: v.union(
      v.literal("approval-required"),
      v.literal("pending"),
      v.literal("claimed"),
      v.literal("verified"),
      v.literal("failed"),
      v.literal("conflicted"),
      v.literal("ignored"),
      /** Many deletes from a while ago, waiting for the person (the mass-change guard). */
      v.literal("held"),
    ),
    explanation: v.string(),
    claimedAt: v.optional(v.number()),
    claimGeneration: v.optional(v.number()),
    claimToken: v.optional(v.string()),
    attemptCount: v.optional(v.number()),
    /** Claims in a row the computer never answered. */
    unansweredClaims: v.optional(v.number()),
    retryAt: v.optional(v.number()),
    baseRevision: v.optional(v.string()),
    actualRelativePath: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_device_state", ["deviceId", "state"])
    .index("by_device_state_claimed", ["deviceId", "state", "claimedAt"])
    .index("by_account_state", ["accountId", "state"])
    .index("by_device_state_retry", ["deviceId", "state", "retryAt"])
    .index("by_account_key", ["accountId", "idempotencyKey"])
    .index("by_work_created", ["workId", "createdAt"])
    .index("by_state_updated", ["state", "updatedAt"]),

  /**
   * A folder change made in the Library (new folder, rename, move, delete,
   * restore) waiting to be made on the computer that holds the synced folder
   * (bridgeFolders.ts). Older Bridges never claim these, so they wait.
   */
  bridgeFolderOps: defineTable({
    accountId: v.id("accounts"),
    deviceId: v.id("bridgeDevices"),
    mountId: v.id("bridgeMounts"),
    nodeId: v.id("orgNodes"),
    kind: v.union(v.literal("create"), v.literal("rename"), v.literal("move"), v.literal("trash")),
    /** Inside the synced folder, `/`-separated. */
    path: v.string(),
    targetPath: v.optional(v.string()),
    state: v.union(
      v.literal("approval-required"),
      v.literal("pending"),
      v.literal("claimed"),
      v.literal("done"),
      v.literal("failed"),
      v.literal("dropped"),
    ),
    attempts: v.number(),
    retryAt: v.number(),
    claimToken: v.optional(v.string()),
    claimedAt: v.optional(v.number()),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_device_state_retry", ["deviceId", "state", "retryAt"])
    .index("by_node_state", ["nodeId", "state"])
    .index("by_account_state", ["accountId", "state"])
    .index("by_state_updated", ["state", "updatedAt"]),

  payloadObjects: defineTable({
    accountId: v.id("accounts"),
    hash: v.string(),
    /** Bytes still in Convex storage, until the mover takes them to R2 (blobStore.ts). */
    storageId: v.optional(v.id("_storage")),
    /** Bytes in R2, under the owner's prefix. One of the two is always set. */
    blobKey: v.optional(v.string()),
    /** The Convex file the mover copied to R2, kept while BLOB_KEEP_CONVEX_COPIES=1 until the move is confirmed. Never read. */
    convexCopyId: v.optional(v.id("_storage")),
    bytes: v.number(),
    mediaType: v.string(),
    refCount: v.number(),
    state: v.union(
      v.literal("active"),
      v.literal("quarantined"),
      v.literal("released"),
    ),
    releasedAt: v.optional(v.number()),
    createdAt: v.number(),
    verifiedAt: v.number(),
  })
    .index("by_account_hash", ["accountId", "hash"])
    .index("by_storage", ["storageId"])
    .index("by_storage_state", ["storageId", "state"])
    .index("by_state_verified", ["state", "verifiedAt"])
    .index("by_blob_key", ["blobKey"])
    .index("by_convex_copy", ["convexCopyId"])
    // The mover's queue: live rows not yet in R2, smallest first.
    .index("by_state_blob_bytes", ["state", "blobKey", "bytes"]),

  // A replica's projection base, kept off the replica row so replica reads stay small
  // (see replicaProjectionBase.ts).
  // A student's account with a cloud provider (docs/connectors). The token
  // is encrypted by the app server; this row holds only the envelope.
  cloudConnections: defineTable({
    accountId: v.id("accounts"),
    provider: v.union(v.literal("notion"), v.literal("google"), v.literal("microsoft")),
    /** Notion workspace id, Google account id: one row per account and remote identity. */
    externalId: v.string(),
    label: v.string(),
    iconUrl: v.optional(v.string()),
    /** The account's own address, for "Connected as" (03). */
    email: v.optional(v.string()),
    /** What the person calls it ("Google · school") and its colour from the connection palette, used everywhere it shows. */
    nickname: v.optional(v.string()),
    colour: v.optional(v.string()),
    /**
     * What Spectra uses from the account (03, "An account's abilities"). Absent is off; "needs_permission" is
     * switched on with the provider's consent not completed. Rows from before abilities read as files on.
     */
    abilities: v.optional(v.object({
      files: v.optional(v.union(v.literal("on"), v.literal("needs_permission"))),
      calendar: v.optional(v.union(v.literal("on"), v.literal("needs_permission"))),
      mail: v.optional(v.union(v.literal("on"), v.literal("needs_permission"))),
      tasks: v.optional(v.union(v.literal("on"), v.literal("needs_permission"))),
    })),
    /**
     * Files was switched off here, the provider's permission still granted:
     * its links rest (FILES_OFF) and switching Files on again resumes them
     * without a sign-in.
     */
    filesOffAt: v.optional(v.number()),
    /** The permissions the provider granted, as it named them. */
    scopes: v.optional(v.array(v.string())),
    /** Notion's bot for this connection: its own edits come back as webhooks and are dropped. */
    botId: v.optional(v.string()),
    /** The last place taken in the line automatic syncs wait in after heavy use (docs/workspace/02-sync.md, "Budgets and breakers"). */
    paceAt: v.optional(v.number()),
    /** Unused since that line replaced the daily budget. */
    dayAt: v.optional(v.number()),
    daySends: v.optional(v.number()),
    token: v.object({
      ciphertext: v.string(),
      nonce: v.string(),
      authTag: v.string(),
      keyVersion: v.number(),
    }),
    state: v.union(v.literal("active"), v.literal("revoked")),
    errorCode: v.optional(v.string()),
    // Google: one push channel per connection, renewed only while it is used.
    channelId: v.optional(v.string()),
    channelResourceId: v.optional(v.string()),
    channelExpiresAt: v.optional(v.number()),
    changesPageToken: v.optional(v.string()),
    /** A ping arrived: the next scan lists what changed. */
    changesDueAt: v.optional(v.number()),
    /** When the last scan finished; the next waits SCAN_MIN_GAP_MS after it. */
    changesScannedAt: v.optional(v.number()),
    /** Scans that failed in a row; each is tried again later, then left for the next ping. */
    changesFailures: v.optional(v.number()),
    /** One sync at a time refreshes the token (Notion rotates it on every refresh). */
    refreshingUntil: v.optional(v.number()),
    lastUsedAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account", ["accountId"])
    .index("by_account_provider_external", ["accountId", "provider", "externalId"])
    .index("by_external", ["provider", "externalId"])
    .index("by_channel", ["channelId"])
    .index("by_provider_channel_expiry", ["provider", "channelExpiresAt"]),

  /**
   * Every push subscription at a provider (03, "Channels"): a Drive changes
   * channel, a Graph subscription, a calendar or mailbox watch. Its secret is
   * never stored: it is derived from the channel id with the events key, so
   * the events Worker checks a ping without asking Convex. One job every 6
   * hours renews what ends within a day; a lapsed one is made again and
   * followed by one catch-up listing.
   */
  providerChannels: defineTable({
    accountId: v.id("accounts"),
    connectionId: v.id("cloudConnections"),
    provider: v.union(v.literal("google"), v.literal("microsoft"), v.literal("notion")),
    ability: v.union(v.literal("files"), v.literal("calendar"), v.literal("mail"), v.literal("tasks")),
    /** What is watched: "drive", a calendar id, "inbox", a task list id. */
    resource: v.string(),
    channelId: v.string(),
    /** Google's id for the watched resource, needed to stop the channel. */
    resourceId: v.optional(v.string()),
    expiresAt: v.number(),
    state: v.union(v.literal("active"), v.literal("lapsed"), v.literal("stopped")),
    lastPingAt: v.optional(v.number()),
    /** Pings the Worker gathered and the Convex calls they became: the pipeline's counters. */
    pings: v.number(),
    batches: v.number(),
    /** Bumped by every batch; calendars and mailboxes read it to know they moved. */
    version: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_connection", ["connectionId"])
    .index("by_account", ["accountId"])
    .index("by_channel", ["channelId"])
    .index("by_state_expiry", ["state", "expiresAt"]),

  /**
   * One row per connected account with mail switched on (05-mail.md, "Where
   * the data lives"). Received mail is never stored: the browser reads it
   * straight from the provider. This row only says the account is there,
   * how many are unread, and when its inbox last moved, so an open Mail page
   * knows to fetch again and the rail can show a count.
   */
  mailboxes: defineTable({
    accountId: v.id("accounts"),
    connectionId: v.id("cloudConnections"),
    provider: v.union(v.literal("google"), v.literal("microsoft")),
    address: v.string(),
    /** Reading and sending (Outlook), or sending only (Gmail until Stage B). */
    state: v.union(v.literal("active"), v.literal("send_only"), v.literal("needs_permission")),
    unread: v.number(),
    /** Bumped once per gathered batch of pings; an open page fetches again when it moves. */
    version: v.number(),
    lastPingAt: v.optional(v.number()),
    /** Added under each email sent from this account, as plain text. */
    signature: v.optional(v.string()),
    /** The account new emails are sent from. */
    isDefault: v.optional(v.boolean()),
    /** "Sort my inbox with AI": headers and the first 200 characters go to the cheapest capable model. */
    sorting: v.optional(v.boolean()),
    /** When sorting was switched on: older emails are sorted only up to SORT_BACKLOG (mail/sorting.ts). */
    sortingSince: v.optional(v.number()),
    /** Answers are written, ready to be read, to emails that clearly expect one (mailWork.ts). */
    replies: v.optional(v.boolean()),
    /** The one switch: off, nothing is done with this inbox by itself, whatever else is on. */
    alone: v.optional(v.boolean()),
    /** When they said what Spectra may do with it. Until then nothing happens by itself. */
    askedAt: v.optional(v.number()),
    /** "Keep my email in Spectra" (convex/mailStore.ts): on unless switched off. */
    keep: v.optional(v.boolean()),
    /** Where the provider's changes were read up to: Graph's delta link, or Gmail's history id. */
    keepCursor: v.optional(v.string()),
    keptAt: v.optional(v.number()),
    /** When a read of the provider was last queued, so a burst of pings queues one. */
    keepQueuedAt: v.optional(v.number()),
    /** Reads that failed in a row; each waits longer, and after the last it waits for the next ping. */
    keepFailures: v.optional(v.number()),
    /** When the last failed read failed: a ping or a visit asks again only a few minutes later. */
    keepFailedAt: v.optional(v.number()),
    /** Why it failed: a permission the person has to give again, or the provider. */
    keepFailedWhy: v.optional(v.union(v.literal("access"), v.literal("provider"))),
    /** Looked at again then, whether or not its provider said anything: Gmail tells Spectra nothing, and a push can get lost. */
    checkAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account", ["accountId"])
    .index("by_connection", ["connectionId"])
    .index("by_check", ["checkAt"]),

  /**
   * An email written in Spectra (05, "The Email artifact"): its envelope, its
   * body and its sending state. It lives in Mail only, never in the Library:
   * no node, no count, no search result for artifacts. Sent ones go 30 days
   * after sending; they stay in the account's own Sent folder.
   */
  emailEnvelopes: defineTable({
    accountId: v.id("accounts"),
    /** The sending account; none once that account lost mail ("Choose another account"). */
    connectionId: v.optional(v.id("cloudConnections")),
    to: v.array(v.object({ address: v.string(), name: v.optional(v.string()) })),
    cc: v.array(v.object({ address: v.string(), name: v.optional(v.string()) })),
    bcc: v.array(v.object({ address: v.string(), name: v.optional(v.string()) })),
    subject: v.string(),
    /** The body as the editor writes it (HTML). */
    bodyHtml: v.string(),
    /** Artifacts sent with it, as links that open for the people they are shared with (11). */
    attachments: v.array(v.object({ workId: v.id("spectraArtifacts"), title: v.string() })),
    /** The email it answers or forwards, at the same provider. */
    replyTo: v.optional(v.object({
      messageId: v.string(),
      mode: v.union(v.literal("reply"), v.literal("replyAll"), v.literal("forward")),
      subject: v.string(),
      from: v.optional(v.string()),
      /** The quoted original, kept only while the email is a draft or waiting. */
      quoteHtml: v.optional(v.string()),
    })),
    state: v.union(v.literal("draft"), v.literal("scheduled"), v.literal("sending"), v.literal("sent"), v.literal("failed")),
    /** When it goes: the person's chosen time, or ten seconds after Send (the Undo window). */
    sendAt: v.optional(v.number()),
    sentAt: v.optional(v.number()),
    providerMessageId: v.optional(v.string()),
    attempts: v.number(),
    lastError: v.optional(v.string()),
    /** The scheduler's job that sends it, cancelled by Undo and Unschedule. */
    jobId: v.optional(v.id("_scheduled_functions")),
    /** Last typed in; a send waits for a minute of quiet (ten at most). */
    editingAt: v.optional(v.number()),
    /** Who started it: the person, or the AI in a conversation. */
    origin: v.optional(v.union(v.literal("person"), v.literal("ai"))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_state_updated", ["accountId", "state", "updatedAt"])
    .index("by_account_updated", ["accountId", "updatedAt"])
    .index("by_state_sent", ["state", "sentAt"]),

  /**
   * What inbox sorting kept of an email (05, "AI and Mail"): its headers, the
   * first 200 characters and its lane, for 30 days. Only while sorting is on.
   */
  /**
   * A received email kept in Spectra (convex/mailStore.ts, 05-mail.md "Kept
   * email"): its headers and its words as plain text, so the AI, the morning
   * brief and search read it without asking the provider. Never its HTML or
   * files. Kept a year; gone with its mailbox, or when keeping is switched off.
   */
  mailMessages: defineTable({
    accountId: v.id("accounts"),
    mailboxId: v.id("mailboxes"),
    /** The provider's id for it (Graph's immutable id, Gmail's message id). */
    messageId: v.string(),
    threadId: v.optional(v.string()),
    fromAddress: v.string(),
    fromName: v.optional(v.string()),
    /** Who it went to, as one line. */
    to: v.string(),
    subject: v.string(),
    /** The words, plain text, cut at MAIL_TEXT_CAP. */
    text: v.string(),
    receivedAt: v.number(),
    unread: v.boolean(),
    hasAttachments: v.boolean(),
    expiresAt: v.number(),
  })
    .index("by_mailbox_message", ["mailboxId", "messageId"])
    .index("by_mailbox_received", ["mailboxId", "receivedAt"])
    .index("by_account_received", ["accountId", "receivedAt"])
    .index("by_expires", ["expiresAt"])
    .searchIndex("search_text", { searchField: "text", filterFields: ["accountId"] })
    .searchIndex("search_subject", { searchField: "subject", filterFields: ["accountId"] }),

  mailDigest: defineTable({
    accountId: v.id("accounts"),
    mailboxId: v.id("mailboxes"),
    messageId: v.string(),
    from: v.string(),
    subject: v.string(),
    snippet: v.string(),
    lane: v.union(v.literal("needs_you"), v.literal("other")),
    /** It clearly expects a written answer. */
    answer: v.optional(v.boolean()),
    receivedAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_mailbox_message", ["mailboxId", "messageId"])
    .index("by_mailbox_received", ["mailboxId", "receivedAt"])
    .index("by_account_lane_received", ["accountId", "lane", "receivedAt"])
    .index("by_expires", ["expiresAt"]),

  /**
   * A copy someone sent (11-sharing.md, "Send a copy"): one row and one
   * snapshot per send, whether it went to three people or a class of 30. The
   * snapshot is frozen at sending; "Send the new version" replaces it. A
   * send to a workspace has no recipient rows: its people read it through
   * their membership.
   */
  sentCopies: defineTable({
    schoolId: v.id("schools"),
    senderAccountId: v.id("accounts"),
    artifactId: v.id("spectraArtifacts"),
    blueprintKey: v.string(),
    title: v.string(),
    /** artifactSnapshotObjects hash of { title, summary, content, tags }. */
    snapshotRef: v.string(),
    byteLength: v.number(),
    version: v.number(),
    message: v.optional(v.string()),
    /** Sent to a class or group; absent, it went to the people in sentCopyRecipients. */
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    recipientCount: v.number(),
    sentAt: v.number(),
    /** Unsent: gone from Shared with me for those who hadn't made it theirs; the row goes 30 days later. */
    unsentAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_snapshot", ["snapshotRef"])
    .index("by_workspace_sent", ["workspaceId", "unsentAt", "sentAt"])
    .index("by_sender_sent", ["senderAccountId", "sentAt"])
    .index("by_artifact_sent", ["artifactId", "sentAt"])
    .index("by_unsent", ["unsentAt"]),

  /**
   * Who a copy went to, one row per named person, so Shared with me reads by
   * recipient. A member of a class a copy went to gets a row only once they
   * open it or make it theirs (never fanned out in advance).
   */
  sentCopyRecipients: defineTable({
    sentCopyId: v.id("sentCopies"),
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    /** Named in the send; false for a class member's row made on opening. */
    named: v.boolean(),
    sentAt: v.number(),
    openedAt: v.optional(v.number()),
    /** The version last opened, so "a newer version" shows once. */
    seenVersion: v.optional(v.number()),
    /** The copy made theirs, in their Library. */
    keptArtifactId: v.optional(v.id("spectraArtifacts")),
    removedAt: v.optional(v.number()),
  })
    .index("by_account_sent", ["accountId", "sentAt"])
    .index("by_copy_account", ["sentCopyId", "accountId"]),

  /**
   * Work a leader asks of a class or group (11, "Assignments"). One row per
   * class it was given to; rows given together share a batch, so editing
   * the instructions or the due time reaches all of them. The template is a
   * copy the leader keeps; each member's own copy is made the first time
   * they open it (handIns).
   */
  assignments: defineTable({
    schoolId: v.id("schools"),
    workspaceId: v.id("spectraWorkspaces"),
    creatorAccountId: v.id("accounts"),
    batchKey: v.string(),
    title: v.string(),
    instructions: v.optional(v.string()),
    templateArtifactId: v.id("spectraArtifacts"),
    blueprintKey: v.string(),
    dueAt: v.optional(v.number()),
    /** Documents: only the answer boxes can be edited in members' copies. */
    answersOnly: v.boolean(),
    remindedAt: v.optional(v.number()),
    /** Hand-ins up to here are ones the leader has been told about. */
    leaderSeenAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_workspace_created", ["workspaceId", "deletedAt", "createdAt"])
    .index("by_batch", ["batchKey"])
    .index("by_creator_created", ["creatorAccountId", "createdAt"])
    .index("by_template", ["templateArtifactId"]),

  /**
   * One member's progress on an assignment, made the first time they open
   * it. Leaders read only the hand-in (its frozen snapshot), never the copy
   * or whether it was started.
   */
  handIns: defineTable({
    assignmentId: v.id("assignments"),
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    /** Their own copy; absent for a quiz, which they take from the template. */
    copyArtifactId: v.optional(v.id("spectraArtifacts")),
    state: v.union(v.literal("started"), v.literal("handed_in"), v.literal("returned")),
    handedInAt: v.optional(v.number()),
    snapshotRef: v.optional(v.string()),
    quizAttemptId: v.optional(v.id("quizPracticeAttempts")),
    score: v.optional(v.number()),
    maxScore: v.optional(v.number()),
    feedback: v.optional(v.string()),
    returnedAt: v.optional(v.number()),
    returnSeenAt: v.optional(v.number()),
    /** What the AI wrote or changed in the copy, attached when the member chose to. */
    aiChanges: v.optional(v.array(v.string())),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_snapshot", ["snapshotRef"])
    .index("by_assignment_account", ["assignmentId", "accountId"])
    .index("by_assignment_state", ["assignmentId", "state", "handedInAt"])
    .index("by_account_updated", ["accountId", "updatedAt"])
    .index("by_copy", ["copyArtifactId"]),


  // One row per link between a work and a page or file in a cloud provider.
  // Each is its own pair with Spectra (its own base, state and budget), so a
  // work linked to Word, Notion and Google is three independent pairs.
  /**
   * Synced folders from cloud accounts (02-sync.md, "Where the data lives"):
   * a Notion page with its subpages, or a Drive folder. The Library folder it
   * fills, what it holds, and whether new things at the source follow.
   */
  sourceMounts: defineTable({
    accountId: v.id("accounts"),
    connectionId: v.id("cloudConnections"),
    provider: v.union(v.literal("notion"), v.literal("google"), v.literal("microsoft")),
    /** The Notion page or Drive folder at the top. */
    rootExternalId: v.string(),
    rootTitle: v.string(),
    rootNodeId: v.id("orgNodes"),
    state: v.union(v.literal("active"), v.literal("paused"), v.literal("stopped")),
    /** New things at the source come in by themselves (a Notion tree). Drive only shares what was picked. */
    followsNew: v.boolean(),
    fileCount: v.number(),
    folderCount: v.number(),
    lastScanAt: v.optional(v.number()),
    /** Something new appeared under it at the source; the next open of the Library brings it in. */
    newSeenAt: v.optional(v.number()),
    /**
     * A walk of the folder still going (src/lib/connectors/folder-walk.ts):
     * where it got to, as JSON, so any open Spectra goes on with it. One round
     * at a time (`leaseUntil`); a round that fails waits longer each time and
     * the walk stops after six (`walkError`).
     */
    walk: v.optional(v.object({
      state: v.string(),
      leaseUntil: v.optional(v.number()),
      failures: v.number(),
      retryAt: v.optional(v.number()),
      updatedAt: v.number(),
      /** A look for new files (sourceMountsShared.ts, "New files"): quiet, said only when something came. */
      rescan: v.optional(v.boolean()),
      /** The files the folder held when its first round began: the count while it goes on is these and what came in since. */
      from: v.optional(v.number()),
    })),
    /** Looks for new files in a row that found nothing: each doubles the wait before the next. */
    quietScans: v.optional(v.number()),
    /** What the last walk left out ("Skipped 'my-app': it looks like a code project."). */
    walkNote: v.optional(v.string()),
    /** Folders of source material it set aside, and what the person said about them (asideShared.ts). */
    aside: v.optional(vAside),
    /** Why the last walk stopped before the end. */
    walkError: v.optional(v.string()),
    /** The source this is a route of (sources.ts). */
    sourceId: v.optional(v.id("sources")),
    /** Where it is inside its drive, as a digest the Bridge computes the same way for the folder on a computer. */
    placeKey: v.optional(v.string()),
    /** The same with the drive itself in it (microsoft/api.ts `oneDriveDriveKey`). */
    driveKey: v.optional(v.string()),
    /** The keys of every folder above it in its drive, both kinds: a folder synced around it later is recognised (nestedSources.ts). */
    aboveKeys: v.optional(v.array(v.string())),
    /** A folder brought in before place keys: when Microsoft was last asked where it is, and when it answered (sourcePlaces.ts). */
    placeAskedAt: v.optional(v.number()),
    placeAnsweredAt: v.optional(v.number()),
    /** Switched away from (another account or a computer took over): its links were cut, the record stays to switch back. */
    retiredAt: v.optional(v.number()),
    /** The account it went through, kept when that account was disconnected: signing in to it again picks this up. */
    formerAccount: v.optional(v.object({ provider: v.string(), externalId: v.string(), label: v.string() })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account", ["accountId"])
    .index("by_source", ["sourceId"])
    .index("by_connection_root", ["connectionId", "rootExternalId"])
    .index("by_root_node", ["rootNodeId"]),

  /**
   * What a person syncs, whatever way it travels (sources.ts): a OneDrive or
   * Drive folder, a Notion page, a OneNote notebook, a folder on a computer.
   * Its routes are the `sourceMounts` (online) and `bridgeMounts` (a computer)
   * that point here. One route writes at a time (`writer`); the others only
   * read, so a file reached two ways is never saved twice.
   */
  sources: defineTable({
    accountId: v.id("accounts"),
    title: v.string(),
    /** The Library folder its routes fill. */
    rootNodeId: v.optional(v.id("orgNodes")),
    /** The drive's account and the path inside it, hashed (`cloudKey` on a computer, `placeKey` online). */
    placeKey: v.optional(v.string()),
    /**
     * The place with the drive itself in it: a personal drive's account number
     * or a work drive's address, then the path. Two accounts' drives never
     * share one, where `placeKey` can't tell two personal drives apart.
     */
    driveKey: v.optional(v.string()),
    /**
     * The source whose folder this one's lies inside, in the same drive, when
     * the two are synced different ways (a computer's folder inside one synced
     * online, or the other way round): their files are one set (nestedSources.ts).
     */
    partOf: v.optional(v.id("sources")),
    /** Which kind of route saves changes back while both are there: online first, a computer when online can't. */
    writer: v.union(v.literal("online"), v.literal("computer")),
    /** Set when the person chose the writer; absent, Spectra keeps to its rule. */
    writerChosenAt: v.optional(v.number()),
    /** What last changed the writer, for Activity: "switched", "online-ended", "computer-ended". */
    writerNote: v.optional(v.string()),
    writerChangedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account", ["accountId"])
    .index("by_account_place", ["accountId", "placeKey"])
    .index("by_account_drive", ["accountId", "driveKey"])
    .index("by_part_of", ["partOf"])
    .index("by_root_node", ["rootNodeId"]),

  /**
   * The SHA-256 of a file's bytes as it came in from a provider (sources.ts),
   * so the same file reached another way, or in another account, is found
   * again instead of brought in twice. A computer's files carry theirs on
   * `workReplicas.contentHash`.
   */
  nativeFingerprints: defineTable({
    accountId: v.id("accounts"),
    workId: v.id("spectraArtifacts"),
    sha256: v.string(),
    size: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_account_hash", ["accountId", "sha256"])
    .index("by_work", ["workId"]),

  /**
   * PDFs and pictures a cloud synced folder brought in as they are
   * (resources): which file at the source each one is, so a later walk passes
   * it over. One the person deletes in Spectra stays deleted.
   */
  sourceResources: defineTable({
    accountId: v.id("accounts"),
    sourceMountId: v.id("sourceMounts"),
    externalId: v.string(),
    workId: v.id("spectraArtifacts"),
    /** The source's version when it came in (an eTag, Drive's version). */
    version: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_mount_external", ["sourceMountId", "externalId"])
    .index("by_work", ["workId"])
    .index("by_account", ["accountId"]),

  /**
   * Folders inside a cloud synced folder: each Library folder's source id and
   * path, so a rename or move is tracked by identity. Folders inside a
   * computer's synced folder carry the same on their row (`orgNodes.bridgeFolder`).
   */
  syncedFolders: defineTable({
    accountId: v.id("accounts"),
    sourceMountId: v.id("sourceMounts"),
    nodeId: v.id("orgNodes"),
    externalId: v.string(),
    /** Titles from the top, "/"-joined: what Details shows as its place at the source. */
    path: v.string(),
    /** Where it is in its drive, as on a source: a computer's folder at the same place shares its Library folder. */
    placeKey: v.optional(v.string()),
    driveKey: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_mount_external", ["sourceMountId", "externalId"])
    .index("by_account_place", ["accountId", "placeKey"])
    .index("by_account_drive", ["accountId", "driveKey"])
    .index("by_node", ["nodeId"])
    .index("by_account", ["accountId"]),

  cloudBindings: defineTable({
    workId: v.id("spectraArtifacts"),
    accountId: v.id("accounts"),
    connectionId: v.id("cloudConnections"),
    /** The cloud synced folder it came in with, if any. */
    sourceMountId: v.optional(v.id("sourceMounts")),
    provider: v.union(v.literal("notion"), v.literal("google"), v.literal("microsoft")),
    kind: v.union(
      v.literal("notion_page"), v.literal("google_doc"), v.literal("google_sheet"), v.literal("google_slides"),
      // Office files on OneDrive, read and written with the same lenses as a computer's.
      v.literal("onedrive_docx"), v.literal("onedrive_xlsx"), v.literal("onedrive_pptx"),
    ),
    /** Notion page id (no dashes, lower case), Drive file id. */
    externalId: v.string(),
    externalUrl: v.optional(v.string()),
    externalTitle: v.optional(v.string()),
    /** Notion `last_edited_time`, Drive `version`, as last read. */
    remoteVersion: v.optional(v.string()),
    /** The remote version Spectra's own last write produced: a ping for it is our echo. */
    pushedVersion: v.optional(v.string()),
    /**
     * What both sides last agreed on, as regions: the snapshot, replaced on
     * every sync. In R2 (`baseBlobKey`) when the blob Worker is configured; in
     * Convex storage before that, until the mover takes it across.
     */
    baseStorageId: v.optional(v.id("_storage")),
    baseBlobKey: v.optional(v.string()),
    /** The Convex snapshot the mover copied to R2, kept like payloadObjects.convexCopyId. */
    baseConvexCopyId: v.optional(v.id("_storage")),
    baseHash: v.optional(v.string()),
    /** The remote changed / Spectra changed. */
    pull: v.boolean(),
    push: v.boolean(),
    /** The pull is only an open's version check: the content is read only when the remote's version moved. */
    check: v.optional(v.boolean()),
    state: v.union(v.literal("waiting"), v.literal("sending"), v.literal("parked"), v.literal("settled")),
    generation: v.number(),
    sentGeneration: v.optional(v.number()),
    sentAt: v.optional(v.number()),
    changedAt: v.number(),
    dueAt: v.number(),
    attempts: v.number(),
    /** The next send is a person's Sync now: if it fails, it is not one of the automatic tries. */
    manual: v.optional(v.boolean()),
    lastError: v.optional(v.string()),
    hourAt: v.optional(v.number()),
    hourSends: v.optional(v.number()),
    dayAt: v.optional(v.number()),
    daySends: v.optional(v.number()),
    /** The flap breaker: which way the last sync moved content, and how often it turned in this window. */
    lastSide: v.optional(v.union(v.literal("pull"), v.literal("push"))),
    flapAt: v.optional(v.number()),
    flaps: v.optional(v.number()),
    syncedAt: v.optional(v.number()),
    /** What the last sync wants the student to know (a block both sides changed). */
    note: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_work", ["workId"])
    .index("by_account", ["accountId"])
    .index("by_connection", ["connectionId"])
    .index("by_connection_external", ["connectionId", "externalId"])
    .index("by_provider_external", ["provider", "externalId"])
    .index("by_state_due", ["state", "dueAt"])
    .index("by_source_mount", ["sourceMountId"])
    .index("by_base_blob_storage", ["baseBlobKey", "baseStorageId"]),

  // One row per Word, Excel, PowerPoint or OneNote work whose copy on a
  // computer is behind Spectra (or ahead of it). Overwritten, never appended:
  // the server brings the two sides together when nobody's editor is open to
  // do it. A parked row ran out of tries and waits for something to change.
  /**
   * A provider sign-in started from Spectra (connectorSignIns.ts): the hash of
   * the code its state carries, used once, for ten minutes. It lets a sign-in
   * that finishes in another browser (the desktop app opens Microsoft and
   * Google in the person's own) still reach the account that started it.
   */
  connectorSignIns: defineTable({
    accountId: v.id("accounts"),
    provider: v.string(),
    codeHash: v.string(),
    /** A random word the starting page watches the outcome under. */
    watch: v.optional(v.string()),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    /** connected, cancelled, failed, scope, school, expired. */
    outcome: v.optional(v.string()),
    connectionId: v.optional(v.id("cloudConnections")),
  })
    .index("by_code", ["codeHash"])
    .index("by_watch", ["watch"])
    .index("by_account_expires", ["accountId", "expiresAt"]),
  /** Tries by hand (Sync now, Try now) in the current hour, per kind of sync: manualSyncs.ts. */
  manualSyncs: defineTable({
    accountId: v.id("accounts"),
    kind: v.string(),
    /** When `count` was worked out: it falls by itself as time passes. */
    windowAt: v.number(),
    count: v.number(),
    /** The last try counted. */
    lastAt: v.optional(v.number()),
  }).index("by_account_kind", ["accountId", "kind"]),
  nativeOutbox: defineTable({
    workId: v.id("spectraArtifacts"),
    accountId: v.id("accounts"),
    // Word has a save Spectra has not taken in / Spectra has changes Word lacks.
    reconcile: v.boolean(),
    materialize: v.boolean(),
    // "settled": nothing owed; the row stays so its send budget and what was last sent are kept.
    state: v.union(v.literal("waiting"), v.literal("sending"), v.literal("parked"), v.literal("settled")),
    // Bumped by every change; a send clears only what it saw.
    generation: v.number(),
    sentGeneration: v.optional(v.number()),
    sentAction: v.optional(v.union(v.literal("materialize"), v.literal("reconcile"))),
    sentAt: v.optional(v.number()),
    changedAt: v.number(),
    dueAt: v.number(),
    attempts: v.number(),
    /** The next send is a person's Sync now: if it fails, it is not one of the automatic tries. */
    manual: v.optional(v.boolean()),
    lastError: v.optional(v.string()),
    // What each side looked like when a send of that action last came back
    // fine: the same inputs are never sent again, whatever the flags say.
    sentKey: v.optional(v.string()),
    reconciledKey: v.optional(v.string()),
    materializedKey: v.optional(v.string()),
    // Sends in the current hour and day, so nothing can run on by itself.
    hourAt: v.optional(v.number()),
    hourSends: v.optional(v.number()),
    dayAt: v.optional(v.number()),
    daySends: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_work", ["workId"])
    .index("by_account_state", ["accountId", "state", "dueAt"])
    .index("by_state_due", ["state", "dueAt"]),
  replicaProjectionBases: defineTable({
    replicaId: v.id("workReplicas"),
    accountId: v.id("accounts"),
    workId: v.id("spectraArtifacts"),
    content: v.optional(v.any()),
    textIndex: v.optional(v.string()),
    fidelityMap: v.optional(v.any()),
    updatedAt: v.number(),
  })
    .index("by_replica", ["replicaId"])
    .index("by_work", ["workId"])
    .index("by_account", ["accountId"]),
  // Where a watermark sweep stopped (convex/sweepMarks.ts): each sweep reads
  // only rows that changed since its last pass, never the same rows again.
  sweepMarks: defineTable({
    key: v.string(),
    /** Rows changed at or before this time have been handled. */
    through: v.number(),
    /** A pass that stopped part-way: its fixed upper bound, step and cursor. */
    cutoff: v.optional(v.number()),
    step: v.optional(v.number()),
    cursor: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  replicaTruthMigrations: defineTable({
    key: v.string(),
    state: v.union(
      v.literal("running"),
      v.literal("complete"),
      v.literal("failed"),
    ),
    cursor: v.optional(v.string()),
    scanned: v.number(),
    repaired: v.number(),
    conflicts: v.number(),
    errorCode: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  spectraRuntimeBuilds: defineTable({
    artifactId: v.id("spectraArtifacts"),
    artifactVersionId: v.id("spectraArtifactVersions"),
    schoolId: v.optional(v.id("schools")),
    createdByAccountId: v.id("accounts"),
    runtime: v.union(
      v.literal("browser"),
      v.literal("react"),
      v.literal("python"),
    ),
    runtimeVersion: v.optional(v.string()),
    status: v.union(
      v.literal("uploading"),
      v.literal("published"),
      v.literal("superseded"),
      v.literal("failed"),
    ),
    sourceHash: v.string(),
    payloadHash: v.optional(v.string()),
    sdkVersion: v.string(),
    entryFileId: v.string(),
    dependencies: v.record(v.string(), v.string()),
    assetIds: v.optional(v.array(v.id("artifactAssets"))),
    storageId: v.optional(v.id("_storage")),
    sourceBytes: v.number(),
    outputBytes: v.number(),
    payloadBytes: v.optional(v.number()),
    buildDurationMs: v.optional(v.number()),
    failureReason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    publishedAt: v.optional(v.number()),
    supersededAt: v.optional(v.number()),
  })
    .index("by_artifact_status", ["artifactId", "status"])
    .index("by_storage", ["storageId"])
      .index("by_artifact_version", ["artifactId", "artifactVersionId"])
    .index("by_creator_created", ["createdByAccountId", "createdAt"]),

  artifactUserStates: defineTable({
    artifactId: v.id("spectraArtifacts"),
    schoolId: v.id("schools"),
    accountId: v.id("accounts"),
    kind: v.literal("timetable"),
    state: v.any(),
    revision: v.number(),
    byteLength: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_artifact_account_kind", ["artifactId", "accountId", "kind"])
    .index("by_account_updated", ["accountId", "updatedAt"])
    .index("by_artifact_updated", ["artifactId", "updatedAt"]),

  // The notes Spectra keeps about a user (shared/memory-files.ts). This row is
  // everything always loaded, so a run start reads one small document.
  spectraMemoryHeads: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    about: v.string(),
    preferences: v.string(),
    topics: v.array(
      v.object({
        slug: v.string(),
        title: v.string(),
        summary: v.string(),
        chars: v.number(),
        updatedAt: v.number(),
        ...memoryTopicPlacement,
      }),
    ),
    updatedAt: v.number(),
  }).index("by_account", ["accountId"]),

  spectraMemoryTopics: defineTable({
    accountId: v.id("accounts"),
    slug: v.string(),
    title: v.string(),
    summary: v.string(),
    content: v.string(),
    updatedAt: v.number(),
    ...memoryTopicPlacement,
  }).index("by_account_slug", ["accountId", "slug"]),

  /** What a run changed in the memory files, so undoing the run can put it back. */
  spectraMemoryChanges: defineTable({
    accountId: v.id("accounts"),
    runId: v.string(),
    file: v.union(v.literal("about"), v.literal("preferences"), v.literal("topic")),
    slug: v.optional(v.string()),
    before: v.any(),
    after: v.any(),
    at: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_account_at", ["accountId", "at"]),

  /**
   * What a passport would save, before it is saved (08, "Passport, finished"):
   * the Memory agent's changes in order, shown topic by topic for the person
   * to edit or remove, then written at once. Saving journals under
   * `passport:<id>`, so Undo puts back what it replaced.
   */
  passportDrafts: defineTable({
    accountId: v.id("accounts"),
    runId: v.string(),
    app: v.string(),
    state: v.union(v.literal("open"), v.literal("saved"), v.literal("undone"), v.literal("discarded")),
    changes: v.array(
      v.object({
        file: v.union(v.literal("about"), v.literal("preferences"), v.literal("topic")),
        slug: v.optional(v.string()),
        title: v.optional(v.string()),
        summary: v.optional(v.string()),
        add: v.optional(v.string()),
        find: v.optional(v.string()),
        replace: v.optional(v.string()),
        rewrite: v.optional(v.string()),
        remove: v.optional(v.boolean()),
        load: v.optional(v.union(v.literal("always"), v.literal("place"), v.literal("ask"))),
        placeIds: v.optional(v.array(v.string())),
        origin: v.optional(v.string()),
      }),
    ),
    saved: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_state", ["accountId", "state", "updatedAt"])
    .index("by_account_run", ["accountId", "runId"]),

  memoryPreferences: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    enabled: v.boolean(),
    capturePaused: v.boolean(),
    categoryControls: v.object({
      declaredFacts: v.boolean(),
      preferences: v.boolean(),
      decisions: v.boolean(),
      workflows: v.boolean(),
      commitments: v.boolean(),
      learningSignals: v.boolean(),
      relationships: v.boolean(),
      workspaceConventions: v.boolean(),
    }),
    capsuleTargetTokens: v.number(),
    lastExportedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account", ["accountId"])
    .index("by_school_updated", ["schoolId", "updatedAt"]),

  memoryClaims: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    scope: v.union(
      v.literal("private_global"),
      v.literal("private_school"),
      v.literal("workspace"),
      v.literal("shared_artifact"),
      v.literal("system"),
    ),
    scopeSchoolId: v.optional(v.id("schools")),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    artifactId: v.optional(v.id("spectraArtifacts")),
    subjectKind: v.union(
      v.literal("user"),
      v.literal("workspace"),
      v.literal("artifact"),
      v.literal("workflow"),
      v.literal("relationship"),
    ),
    subjectId: v.optional(v.string()),
    claimType: v.union(
      v.literal("declared_fact"),
      v.literal("inferred_preference"),
      v.literal("correction"),
      v.literal("decision"),
      v.literal("recurring_workflow"),
      v.literal("commitment"),
      v.literal("mistake_avoidance"),
      v.literal("learning_signal"),
      v.literal("relationship"),
      v.literal("workspace_convention"),
    ),
    proposition: v.string(),
    normalizedProposition: v.string(),
    propositionHash: v.string(),
    embedding: v.optional(v.array(v.float64())),
    embeddingVersion: v.optional(v.string()),
    embeddingInputHash: v.optional(v.string()),
    embeddingUpdatedAt: v.optional(v.number()),
    embeddingPartition: v.optional(v.string()),
    assertion: v.union(v.literal("asserted"), v.literal("inferred")),
    confidence: v.number(),
    sensitivity: v.union(v.literal("standard"), v.literal("restricted")),
    status: v.union(
      v.literal("proposed"),
      v.literal("active"),
      v.literal("disputed"),
      v.literal("superseded"),
      v.literal("expired"),
      v.literal("deleted"),
    ),
    createdBy: v.union(
      v.literal("user"),
      v.literal("policy"),
      v.literal("model"),
    ),
    validFrom: v.number(),
    expiresAt: v.optional(v.number()),
    lastConfirmedAt: v.optional(v.number()),
    supersedesId: v.optional(v.id("memoryClaims")),
    supersededById: v.optional(v.id("memoryClaims")),
    deletionRequestedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_status_updated", ["accountId", "status", "updatedAt"])
    .index("by_account_hash", ["accountId", "propositionHash"])
    .index("by_status_updated", ["status", "updatedAt"])
    .index("by_workspace_status", ["workspaceId", "status"])
    .index("by_artifact_status", ["artifactId", "status"])
    .index("by_school_status", ["schoolId", "status"])
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: EMBEDDING_DIMENSIONS,
      filterFields: ["accountId", "schoolId", "status", "embeddingPartition"],
    })
    .searchIndex("search_normalized_proposition", {
      searchField: "normalizedProposition",
      filterFields: ["accountId", "schoolId", "status", "scope", "workspaceId", "artifactId"],
    }),

  memoryEvidence: defineTable({
    claimId: v.id("memoryClaims"),
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    sourceType: v.union(
      v.literal("user_statement"),
      v.literal("thread"),
      v.literal("artifact"),
      v.literal("workspace"),
      v.literal("managebac"),
      v.literal("product_event"),
      v.literal("correction"),
    ),
    sourceId: v.optional(v.string()),
    sourceVersionId: v.optional(v.string()),
    sourceRegionId: v.optional(v.string()),
    sourceEventId: v.optional(v.string()),
    excerptHash: v.string(),
    excerptPreview: v.optional(v.string()),
    captureReason: v.string(),
    accessStatus: v.union(
      v.literal("available"),
      v.literal("revoked"),
      v.literal("deleted"),
      v.literal("school_changed"),
    ),
    observedAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_claim_created", ["claimId", "createdAt"])
    .index("by_claim_source_access_created", ["claimId", "sourceType", "accessStatus", "createdAt"])
    .index("by_account_created", ["accountId", "createdAt"])
    .index("by_source", ["sourceType", "sourceId"]),

  memoryRelations: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    fromClaimId: v.optional(v.id("memoryClaims")),
    toClaimId: v.optional(v.id("memoryClaims")),
    fromSubject: v.string(),
    toSubject: v.string(),
    relationType: v.union(
      v.literal("works_on"),
      v.literal("prefers"),
      v.literal("corrected"),
      v.literal("depends_on"),
      v.literal("related_to"),
      v.literal("collaborates_with"),
      v.literal("follows_workflow"),
    ),
    confidence: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_from", ["accountId", "fromSubject"])
    .index("by_from_claim", ["fromClaimId"])
    .index("by_to_claim", ["toClaimId"]),

  memoryCapsules: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    scope: v.union(
      v.literal("private_global"),
      v.literal("private_school"),
      v.literal("workspace"),
      v.literal("workflow"),
    ),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    text: v.string(),
    claimIds: v.array(v.id("memoryClaims")),
    tokenCount: v.number(),
    generationVersion: v.number(),
    contentHash: v.string(),
    stale: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_scope", ["accountId", "scope"])
    .index("by_account_workspace", ["accountId", "workspaceId"])
    .index("by_school_updated", ["schoolId", "updatedAt"]),

  memoryRetrievalEvents: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    runId: v.optional(v.id("spectraAiRuns")),
    purpose: v.string(),
    queryHash: v.string(),
    candidateClaimIds: v.array(v.id("memoryClaims")),
    selectedClaimIds: v.array(v.id("memoryClaims")),
    exclusionCounts: v.object({
      scope: v.number(),
      permission: v.number(),
      stale: v.number(),
      disputed: v.number(),
      budget: v.number(),
    }),
    estimatedTokens: v.number(),
    actualTokens: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_account_created", ["accountId", "createdAt"])
    .index("by_run", ["runId"])
    .index("by_school_created", ["schoolId", "createdAt"])
    .index("by_created", ["createdAt"]),

  memoryJobs: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    kind: v.union(
      v.literal("capture"),
      v.literal("consolidate"),
      v.literal("regenerate_capsule"),
      v.literal("expire"),
      v.literal("delete"),
      v.literal("embed"),
    ),
    idempotencyKey: v.string(),
    payload: v.any(),
    status: v.union(
      v.literal("queued"),
      v.literal("leased"),
      v.literal("completed"),
      v.literal("failed"),
    ),
    attemptCount: v.number(),
    availableAt: v.number(),
    leaseOwner: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_kind_status_available", ["kind", "status", "availableAt"])
    .index("by_status_updated", ["status", "updatedAt"])
    .index("by_account_created", ["accountId", "createdAt"])
    .index("by_idempotency", ["idempotencyKey"]),

  memoryEvaluationRuns: defineTable({
    schoolId: v.optional(v.id("schools")),
    scope: v.union(v.literal("platform"), v.literal("school")),
    sampledClaims: v.number(),
    sampledCapsules: v.number(),
    metrics: v.object({
      evidenceBackedRate: v.number(),
      duplicateRate: v.number(),
      correctionFailureRate: v.number(),
      deletionFailureRate: v.number(),
      contaminationFailureRate: v.number(),
      scopeFailureRate: v.number(),
      capsuleBudgetFailureRate: v.number(),
    }),
    passed: v.boolean(),
    durationMs: v.number(),
    createdAt: v.number(),
  })
    .index("by_scope_created", ["scope", "createdAt"])
    .index("by_school_created", ["schoolId", "createdAt"]),

  flashcardStudyStates: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    artifactId: v.id("spectraArtifacts"),
    cardId: v.string(),
    direction: v.optional(v.union(v.literal("forward"), v.literal("reverse"))),
    cardVersionId: v.optional(v.id("spectraArtifactVersions")),
    // What the card was asking when this state was last updated. When the deck
    // is edited, comparing this against the card's current meaning is how the
    // learner's progress is preserved for a reworded card and retired for a
    // rewritten one, without either side overwriting the other (§11B).
    meaningFingerprint: v.optional(v.string()),
    // The learner's own note on the card. Deck content never writes here.
    note: v.optional(v.string()),
    algorithm: v.string(),
    algorithmVersion: v.number(),
    attempts: v.number(),
    ease: v.number(),
    stabilityDays: v.number(),
    difficulty: v.number(),
    lapses: v.number(),
    nextDueAt: v.number(),
    lastReviewedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_artifact", ["accountId", "artifactId"])
    .index("by_account_artifact_card", ["accountId", "artifactId", "cardId"]),

  flashcardStudyReviews: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    artifactId: v.id("spectraArtifacts"),
    cardId: v.string(),
    direction: v.optional(v.union(v.literal("forward"), v.literal("reverse"))),
    cardVersionId: v.optional(v.id("spectraArtifactVersions")),
    clientReviewId: v.string(),
    rating: v.union(
      v.literal("again"),
      v.literal("hard"),
      v.literal("good"),
      v.literal("easy"),
    ),
    previousNextDueAt: v.optional(v.number()),
    scheduledDays: v.number(),
    elapsedMs: v.optional(v.number()),
    reviewedAt: v.number(),
  })
    .index("by_account_client", ["accountId", "clientReviewId"])
    .index("by_artifact_created", ["artifactId", "reviewedAt"]),

  quizPracticeAttempts: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.id("schools"),
    artifactId: v.id("spectraArtifacts"),
    artifactVersionId: v.optional(v.id("spectraArtifactVersions")),
    clientAttemptId: v.string(),
    status: v.union(v.literal("in_progress"), v.literal("submitted")),
    quizSnapshot: v.any(),
    contentHash: v.string(),
    presentationManifest: v.array(
      v.object({
        questionId: v.string(),
        optionOrder: v.array(v.string()),
      }),
    ),
    score: v.optional(v.number()),
    maxScore: v.optional(v.number()),
    percentage: v.optional(v.number()),
    clientSubmissionId: v.optional(v.string()),
    startedAt: v.number(),
    submittedAt: v.optional(v.number()),
    elapsedMs: v.optional(v.number()),
    // Set when the attempt was submitted after its own clock ran out, so the
    // result can say so instead of quietly looking like an ordinary one.
    timeElapsed: v.optional(v.boolean()),
    updatedAt: v.number(),
  })
    .index("by_account_client", ["accountId", "clientAttemptId"])
    .index("by_account_artifact_started", [
      "accountId",
      "artifactId",
      "startedAt",
    ])
    .index("by_artifact_started", ["artifactId", "startedAt"]),

  quizPracticeResponses: defineTable({
    attemptId: v.id("quizPracticeAttempts"),
    accountId: v.id("accounts"),
    questionId: v.string(),
    response: v.any(),
    clientMutationId: v.string(),
    /** The Marker's mark for a written answer, kept with the response it marked (shared/quiz-marking.ts). */
    mark: v.optional(
      v.object({
        responseKey: v.string(),
        awarded: v.number(),
        max: v.number(),
        feedback: v.string(),
        agentId: v.string(),
        agentTitle: v.string(),
        markedAt: v.number(),
      }),
    ),
    updatedAt: v.number(),
  })
    .index("by_attempt_question", ["attemptId", "questionId"])
    .index("by_account_mutation", ["accountId", "clientMutationId"])
    .index("by_attempt", ["attemptId", "updatedAt"]),

  spectraArtifactVersions: defineTable({
    artifactId: v.id("spectraArtifacts"),
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    parentVersionId: v.optional(v.id("spectraArtifactVersions")),
    source: v.union(
      v.literal("manual"),
      v.literal("ai"),
      v.literal("revert"),
      v.literal("import"),
      v.literal("restore"),
      v.literal("migration"),
      v.literal("checkpoint"),
    ),
    runId: v.optional(v.id("spectraAiRuns")),
    operationIds: v.optional(v.array(v.id("spectraOperations"))),
    changeGroupIds: v.optional(v.array(v.id("changeGroups"))),
    creatorAccountIds: v.optional(v.array(v.id("accounts"))),
    schemaVersion: v.optional(v.number()),
    snapshotStrategy: v.optional(
      v.union(
        v.literal("normalized"),
        v.literal("content_addressed"),
        v.literal("yjs_snapshot"),
      ),
    ),
    snapshotRef: v.optional(v.string()),
    beforeSnapshotRef: v.optional(v.string()),
    stateVectorHash: v.optional(v.string()),
    integrityHash: v.optional(v.string()),
    before: v.optional(v.any()),
    after: v.optional(v.any()),
    summary: v.optional(v.string()),
    name: v.optional(v.string()),
    provenance: v.optional(v.any()),
    /** Which thinning step last kept this version: 1 hourly, 2 daily, 3 weekly (sweeper.ts). */
    thinLevel: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_artifact_created", ["artifactId", "createdAt"])
    .index("by_run", ["runId"])
    .index("by_parent", ["parentVersionId"])
    .index("by_snapshot_ref", ["snapshotRef"])
    .index("by_before_snapshot_ref", ["beforeSnapshotRef"])
    .index("by_thin_created", ["thinLevel", "createdAt"]),

  agentReleases: defineTable({
    agentId: v.id("spectraArtifacts"),
    schoolId: v.id("schools"),
    versionId: v.id("spectraArtifactVersions"),
    releaseNumber: v.number(),
    status: v.union(
      v.literal("published"),
      v.literal("suspended"),
      v.literal("deprecated"),
    ),
    rollout: v.optional(
      v.union(
        v.literal("internal_test"),
        v.literal("limited"),
        v.literal("published"),
      ),
    ),
    evalRunId: v.optional(v.id("agentEvalRuns")),
    contentHash: v.optional(v.string()),
    releaseNotes: v.optional(v.string()),
    publishedByAccountId: v.id("accounts"),
    publishedAt: v.number(),
    deprecatedAt: v.optional(v.number()),
  })
    .index("by_agent_number", ["agentId", "releaseNumber"])
    .index("by_agent_status_rollout_number", ["agentId", "status", "rollout", "releaseNumber"])
    .index("by_agent_status", ["agentId", "status"])
    .index("by_school_published", ["schoolId", "publishedAt"]),

  /**
   * Background Foundry compilation (§10.8). These are durable internal runs
   * whose status surfaces inside Agent Foundry — never as a Live Dock tab.
   */
  agentCompilerJobs: defineTable({
    agentId: v.id("spectraArtifacts"),
    schoolId: v.id("schools"),
    creatorAccountId: v.id("accounts"),
    /** Internal run id; presentation is always in_surface for these. */
    runId: v.string(),
    /** Draft hash this job compiled, so a stale job can be detected. */
    draftHash: v.string(),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
    stages: v.array(
      v.object({
        stage: v.string(),
        status: v.union(
          v.literal("pending"),
          v.literal("running"),
          v.literal("completed"),
          v.literal("failed"),
          v.literal("skipped"),
        ),
        label: v.string(),
        detail: v.optional(v.string()),
        processed: v.optional(v.number()),
        total: v.optional(v.number()),
        startedAt: v.optional(v.number()),
        completedAt: v.optional(v.number()),
        error: v.optional(v.string()),
      }),
    ),
    diagnostics: v.optional(
      v.array(
        v.object({
          severity: v.string(),
          stage: v.string(),
          message: v.string(),
          subjectId: v.optional(v.string()),
        }),
      ),
    ),
    /** Compiled result, written once the job completes. */
    result: v.optional(v.any()),
    startedAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_agent_started", ["agentId", "startedAt"])
    .index("by_agent_status", ["agentId", "status"])
    .index("by_run", ["runId"]),

  agentEvalRuns: defineTable({
    agentId: v.id("spectraArtifacts"),
    schoolId: v.id("schools"),
    creatorAccountId: v.id("accounts"),
    contentHash: v.string(),
    status: v.union(
      v.literal("running"),
      v.literal("passed"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
    modelId: v.string(),
    provider: v.string(),
    threshold: v.number(),
    caseCount: v.number(),
    passedCount: v.number(),
    averageScore: v.number(),
    results: v.array(
      v.object({
        caseId: v.string(),
        category: v.string(),
        // Evaluation layer this case belongs to (§10.10). Absent on runs
        // recorded before layered evaluation existed.
        layer: v.optional(v.string()),
        judgedBy: v.optional(v.string()),
        required: v.boolean(),
        score: v.number(),
        passed: v.boolean(),
        reason: v.string(),
        responseExcerpt: v.string(),
        latencyMs: v.number(),
        inputTokens: v.optional(v.number()),
        outputTokens: v.optional(v.number()),
      }),
    ),
    // What this evaluation could not establish, stated rather than implied.
    limitations: v.optional(
      v.array(
        v.object({
          kind: v.string(),
          layer: v.optional(v.string()),
          detail: v.string(),
        }),
      ),
    ),
    verificationStrength: v.optional(v.string()),
    startedAt: v.number(),
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_agent_created", ["agentId", "createdAt"])
    .index("by_agent_hash_status", ["agentId", "contentHash", "status"])
    .index("by_school_created", ["schoolId", "createdAt"]),

  /**
   * Bench cases a creator kept as tests (EDITORS.md, "Agents (user-built)").
   * Each joins the agent's evaluation suite in the regression layer, so "Run
   * checks" includes it.
   */
  agentBenchCases: defineTable({
    agentId: v.id("spectraArtifacts"),
    schoolId: v.id("schools"),
    creatorAccountId: v.id("accounts"),
    prompt: v.string(),
    promptKey: v.string(),
    mustInclude: v.array(v.string()),
    mustNotInclude: v.array(v.string()),
    rubric: v.optional(v.string()),
    required: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_agent_created", ["agentId", "createdAt"])
    .index("by_agent_prompt", ["agentId", "promptKey"])
    .index("by_school_created", ["schoolId", "createdAt"]),

  /**
   * Answers the bench got, kept per person so a prompt's next run can be
   * compared with its previous one, or with the last release's answer.
   */
  agentBenchRuns: defineTable({
    agentId: v.id("spectraArtifacts"),
    schoolId: v.id("schools"),
    accountId: v.id("accounts"),
    prompt: v.string(),
    promptKey: v.string(),
    target: v.union(v.literal("draft"), v.literal("release")),
    releaseNumber: v.optional(v.number()),
    output: v.string(),
    /** Stopped before it finished: the text is what it had written so far. */
    stopped: v.optional(v.boolean()),
    createdAt: v.number(),
  })
    .index("by_agent_account_created", ["agentId", "accountId", "createdAt"])
    .index("by_agent_account_prompt", ["agentId", "accountId", "promptKey", "createdAt"])
    .index("by_school_created", ["schoolId", "createdAt"]),

  agentFeedback: defineTable({
    agentId: v.id("spectraArtifacts"),
    agentVersionId: v.id("spectraArtifactVersions"),
    schoolId: v.id("schools"),
    reviewerAccountId: v.id("accounts"),
    runId: v.optional(v.id("spectraAiRuns")),
    rating: v.number(),
    category: v.union(
      v.literal("helpful"),
      v.literal("accuracy"),
      v.literal("clarity"),
      v.literal("safety"),
      v.literal("resource_quality"),
      v.literal("other"),
    ),
    comment: v.optional(v.string()),
    consentToShareComment: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_agent_created", ["agentId", "createdAt"])
    .index("by_reviewer_run", ["reviewerAccountId", "runId"])
    .index("by_school_created", ["schoolId", "createdAt"]),

  agentUsageAggregates: defineTable({
    agentId: v.id("spectraArtifacts"),
    agentVersionId: v.id("spectraArtifactVersions"),
    schoolId: v.id("schools"),
    day: v.string(),
    invocations: v.number(),
    completed: v.number(),
    failed: v.number(),
    cancelled: v.number(),
    totalLatencyMs: v.number(),
    modelInputTokens: v.number(),
    modelOutputTokens: v.number(),
    updatedAt: v.number(),
  })
    .index("by_agent_day", ["agentId", "day"])
    .index("by_agent_version_day", ["agentId", "agentVersionId", "day"])
    .index("by_school_day", ["schoolId", "day"]),

  /** How often each person used each agent: the agent switch lists the most used first. */
  agentUserUsage: defineTable({
    accountId: v.id("accounts"),
    agentId: v.id("spectraArtifacts"),
    uses: v.number(),
    lastUsedAt: v.number(),
  })
    .index("by_account_agent", ["accountId", "agentId"])
    .index("by_account", ["accountId"]),

  agentImprovementProposals: defineTable({
    agentId: v.id("spectraArtifacts"),
    schoolId: v.id("schools"),
    proposedByAccountId: v.id("accounts"),
    evidence: v.string(),
    proposedPatch: v.any(),
    expectedImpact: v.string(),
    evalRunId: v.optional(v.id("agentEvalRuns")),
    status: v.union(
      v.literal("proposed"),
      v.literal("accepted"),
      v.literal("rejected"),
      v.literal("superseded"),
    ),
    decidedByAccountId: v.optional(v.id("accounts")),
    decisionNote: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_agent_status", ["agentId", "status", "createdAt"])
    .index("by_school_created", ["schoolId", "createdAt"]),

  agentFollows: defineTable({
    agentId: v.id("spectraArtifacts"),
    schoolId: v.id("schools"),
    accountId: v.id("accounts"),
    pinnedReleaseId: v.optional(v.id("agentReleases")),
    status: v.union(v.literal("following"), v.literal("unfollowed")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_status", ["accountId", "status", "updatedAt"])
    .index("by_agent_account", ["agentId", "accountId"])
    .index("by_school_status", ["schoolId", "status", "updatedAt"]),

  artifactSnapshotObjects: defineTable({
    schoolId: v.optional(v.id("schools")),
    hash: v.string(),
    strategy: v.union(
      v.literal("normalized"),
      v.literal("content_addressed"),
      v.literal("yjs_snapshot"),
    ),
    payload: v.any(),
    byteLength: v.number(),
    refCount: v.number(),
    state: v.union(
      v.literal("hot"),
      v.literal("cold"),
      v.literal("corrupt"),
      v.literal("deleted"),
    ),
    createdAt: v.number(),
    lastReferencedAt: v.number(),
    verifiedAt: v.optional(v.number()),
  })
    .index("by_school_hash", ["schoolId", "hash"])
    .index("by_state_reference", ["state", "lastReferencedAt"]),

  collaborationDurablePayloads: defineTable({
    artifactId: v.id("spectraArtifacts"),
    accountId: v.id("accounts"),
    kind: v.union(
      v.literal("yjs-update"),
      v.literal("yjs-snapshot"),
      v.literal("projection"),
    ),
    digest: v.string(),
    /** Convex storage: older writers, and payloads made before the blob store. */
    storageId: v.optional(v.id("_storage")),
    /** The R2 key (`c/<artifactId>/…`) the bytes are kept under; read before storageId. */
    blobKey: v.optional(v.string()),
    byteLength: v.number(),
    mediaType: v.string(),
    manifestVersion: v.number(),
    policyVersion: v.optional(v.number()),
    dependencies: v.optional(v.object({ assetIds: v.array(v.string()), nativePayloadHashes: v.array(v.string()), nativePayloadRefs: v.array(v.string()) })),
    status: v.union(v.literal("active"), v.literal("released")),
    createdAt: v.number(),
    releasedAt: v.optional(v.number()),
  })
    .index("by_storage", ["storageId"])
    .index("by_storage_status", ["storageId", "status"])
    .index("by_blob_key", ["blobKey"])
    .index("by_artifact_digest", ["artifactId", "digest"])
    .index("by_status_created", ["status", "createdAt"]),

  collaborationPayloadOwners: defineTable({
    payloadRef: v.string(),
    ownerId: v.string(),
    ownerTable: v.string(),
  })
    .index("by_payload", ["payloadRef"])
    .index("by_owner", ["ownerId"]),

  /**
   * The hot fields of an artifact that change with every saved edit, kept off the artifact row so an
   * append never patches it (06). One row per artifact, made on its first live save; until then the
   * artifact's legacy `liveStateVectorHash` stands. Deleted with the artifact.
   */
  artifactLiveState: defineTable({
    artifactId: v.id("spectraArtifacts"),
    /** The collaboration frontier: every CAS against the live document compares this. */
    stateVectorHash: v.optional(v.string()),
    /** The last saved edit by a person, exact; the artifact's `updatedAt` follows at most every 30 s. */
    editedAt: v.optional(v.number()),
    synchronizedAt: v.number(),
  }).index("by_artifact", ["artifactId"]),

  collaborationRooms: defineTable({
    artifactId: v.id("spectraArtifacts"),
    schoolId: v.optional(v.id("schools")),
    typeKey: v.string(),
    provider: v.literal("self_hosted_yjs"),
    partitionKey: v.string(),
    schemaVersion: v.number(),
    policyVersion: v.number(),
    status: v.union(
      v.literal("active"),
      v.literal("compacting"),
      v.literal("recovering"),
      v.literal("closed"),
    ),
    nextSequence: v.number(),
    snapshotSequence: v.number(),
    uncompactedBytes: v.number(),
    lastSnapshotAt: v.optional(v.number()),
    lastProjectionSequence: v.optional(v.number()),
    lastProjectionAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_artifact_partition", ["artifactId", "partitionKey"])
    .index("by_school_status", ["schoolId", "status"]),

  collaborationReceipts: defineTable({
    roomId: v.id("collaborationRooms"),
    idempotencyKey: v.string(),
    sequence: v.number(),
    actorAccountId: v.id("accounts"),
    clientId: v.string(),
    stateVectorHash: v.string(),
    digest: v.string(),
    byteLength: v.number(),
    createdAt: v.number(),
  })
    .index("by_room_idempotency", ["roomId", "idempotencyKey"])
    .index("by_created", ["createdAt"]),

  collaborationUpdates: defineTable({
    roomId: v.id("collaborationRooms"),
    schoolId: v.optional(v.id("schools")),
    sequence: v.number(),
    /** Trusted provider import identity, independent of native file operations. */
    providerSourceOperationId: v.optional(v.string()),
    update: v.bytes(),
    byteLength: v.number(),
    stateVectorHash: v.string(),
    actorAccountId: v.id("accounts"),
    clientId: v.string(),
    idempotencyKey: v.string(),
    changeGroupId: v.optional(v.id("changeGroups")),
    nativeReconciliationOperationId: v.optional(v.id("syncOperations")),
    regionIds: v.array(v.string()),
    createdAt: v.number(),
    payloadRef: v.optional(v.string()),
    payloadDigest: v.optional(v.string()),
    payloadManifest: v.optional(v.any()),
  })
    .index("by_room_sequence", ["roomId", "sequence"])
    .index("by_room_idempotency", ["roomId", "idempotencyKey"]),

  collaborationSnapshots: defineTable({
    roomId: v.id("collaborationRooms"),
    artifactId: v.id("spectraArtifacts"),
    schoolId: v.optional(v.id("schools")),
    throughSequence: v.number(),
    update: v.bytes(),
    stateVector: v.bytes(),
    contentHash: v.string(),
    schemaVersion: v.number(),
    payloadRef: v.optional(v.string()),
    payloadDigest: v.optional(v.string()),
    payloadManifest: v.optional(v.any()),
    byteLength: v.optional(v.number()),
    status: v.union(
      v.literal("pending"),
      v.literal("verified"),
      v.literal("corrupt"),
      v.literal("superseded"),
    ),
    createdBy: v.union(
      v.literal("compactor"),
      v.literal("recovery"),
      v.literal("migration"),
    ),
    createdAt: v.number(),
    verifiedAt: v.optional(v.number()),
    accountId: v.optional(v.id("accounts")),
    policyVersion: v.optional(v.number()),
  })
    .index("by_room_sequence", ["roomId", "throughSequence"])
    .index("by_room_status_sequence", ["roomId", "status", "throughSequence"])
    .index("by_artifact_created", ["artifactId", "createdAt"])
    .index("by_status", ["status", "createdAt"]),

  regionClaims: defineTable({
    artifactId: v.id("spectraArtifacts"),
    roomId: v.optional(v.id("collaborationRooms")),
    schoolId: v.optional(v.id("schools")),
    actorKind: v.union(v.literal("human"), v.literal("ai")),
    actorAccountId: v.id("accounts"),
    runId: v.optional(v.id("spectraAiRuns")),
    operationId: v.optional(v.id("spectraOperations")),
    clientId: v.string(),
    regionId: v.string(),
    overlapDomains: v.array(v.string()),
    baseStateVectorHash: v.string(),
    proposedStateRef: v.optional(v.string()),
    status: v.union(
      v.literal("active"),
      v.literal("queued"),
      v.literal("paused"),
      v.literal("released"),
      v.literal("rejected"),
    ),
    queuePosition: v.optional(v.number()),
    leaseExpiresAt: v.number(),
    resolution: v.optional(
      v.union(
        v.literal("apply"),
        v.literal("keep_current"),
        // Written only by the retired merge editor; kept so existing rows validate.
        v.literal("merge"),
        v.literal("cancel"),
        v.literal("expired"),
        v.literal("permission_revoked"),
        v.literal("run_stopped"),
      ),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
    releasedAt: v.optional(v.number()),
  })
    // Lease expiry last: an update reads only the released claims whose lease is still running.
    .index("by_artifact_status", ["artifactId", "status", "leaseExpiresAt"])
    .index("by_run_status", ["runId", "status"])
    .index("by_client_status", ["clientId", "status"])
    .index("by_status_expiry", ["status", "leaseExpiresAt"]),

  artifactComments: defineTable({
    artifactId: v.id("spectraArtifacts"),
    schoolId: v.optional(v.id("schools")),
    parentCommentId: v.optional(v.id("artifactComments")),
    authorAccountId: v.id("accounts"),
    authorKind: v.optional(v.union(v.literal("human"), v.literal("ai"))),
    authorDisplayName: v.optional(v.string()),
    body: v.string(),
    anchor: v.object({
      regionId: v.string(),
      semanticAnchor: v.optional(v.any()),
      relativePosition: v.optional(v.bytes()),
      geometry: v.optional(v.any()),
      fallbackExcerpt: v.optional(v.string()),
    }),
    mentionedAccountIds: v.array(v.id("accounts")),
    status: v.union(
      v.literal("open"),
      v.literal("resolved"),
      v.literal("orphaned"),
      v.literal("deleted"),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
    resolvedAt: v.optional(v.number()),
    resolvedByAccountId: v.optional(v.id("accounts")),
  })
    .index("by_artifact_status", ["artifactId", "status"])
    .index("by_parent", ["parentCommentId", "createdAt"])
    .index("by_author", ["authorAccountId", "createdAt"]),

  artifactCommentPreferences: defineTable({
    artifactId: v.id("spectraArtifacts"),
    accountId: v.id("accounts"),
    mode: v.union(
      v.literal("all"),
      v.literal("mentions_replies"),
      v.literal("off"),
    ),
    updatedAt: v.number(),
  })
    .index("by_artifact_account", ["artifactId", "accountId"])
    .index("by_artifact_mode", ["artifactId", "mode"]),

  artifactCommentNotifications: defineTable({
    artifactId: v.id("spectraArtifacts"),
    commentId: v.id("artifactComments"),
    recipientAccountId: v.id("accounts"),
    kind: v.union(
      v.literal("mention"),
      v.literal("reply"),
      v.literal("all_comments"),
    ),
    createdAt: v.number(),
    readAt: v.optional(v.number()),
  })
    .index("by_recipient_created", ["recipientAccountId", "createdAt"])
    .index("by_comment_recipient", ["commentId", "recipientAccountId"]),

  plannerReminderDeliveries: defineTable({
    artifactId: v.id("spectraArtifacts"),
    schoolId: v.optional(v.id("schools")),
    recipientAccountId: v.id("accounts"),
    reminderId: v.string(),
    taskTitle: v.string(),
    dueAt: v.number(),
    scheduledFor: v.number(),
    nextReminderAt: v.optional(v.number()),
    scheduledFunctionId: v.optional(v.id("_scheduled_functions")),
    idempotencyKey: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("delivered"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
    attempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    deliveredAt: v.optional(v.number()),
    readAt: v.optional(v.number()),
  })
    .index("by_idempotency", ["idempotencyKey"])
    .index("by_recipient_created", ["recipientAccountId", "createdAt"])
    .index("by_status_next_reminder", ["status", "nextReminderAt"])
    .index("by_artifact_status", ["artifactId", "status"]),

  timetableReminderDeliveries: defineTable({
    artifactId: v.id("spectraArtifacts"),
    schoolId: v.id("schools"),
    recipientAccountId: v.id("accounts"),
    eventId: v.string(),
    reminderKey: v.string(),
    eventTitle: v.string(),
    eventStart: v.optional(v.number()),
    recurrence: v.optional(v.string()),
    reminderMinutes: v.optional(v.number()),
    occurrenceStart: v.number(),
    scheduledFor: v.number(),
    nextReminderAt: v.optional(v.number()),
    scheduledFunctionId: v.optional(v.id("_scheduled_functions")),
    sourceGeneration: v.optional(v.string()),
    idempotencyKey: v.string(),
    status: v.optional(
      v.union(
        v.literal("pending"),
        v.literal("delivered"),
        v.literal("failed"),
        v.literal("cancelled"),
      ),
    ),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    deliveredAt: v.optional(v.number()),
    readAt: v.optional(v.number()),
  })
    .index("by_idempotency", ["idempotencyKey"])
    .index("by_recipient_created", ["recipientAccountId", "createdAt"])
    .index("by_status_next_reminder", ["status", "nextReminderAt"])
    .index("by_artifact_status", ["artifactId", "status"])
    .index("by_artifact_recipient_status", [
      "artifactId",
      "recipientAccountId",
      "status",
    ]),

  changeGroups: defineTable({
    artifactId: v.id("spectraArtifacts"),
    schoolId: v.optional(v.id("schools")),
    source: v.union(
      v.literal("human"),
      v.literal("ai"),
      v.literal("import"),
      v.literal("restore"),
      v.literal("migration"),
    ),
    actorAccountId: v.id("accounts"),
    clientId: v.optional(v.string()),
    runId: v.optional(v.id("spectraAiRuns")),
    operationIds: v.array(v.id("spectraOperations")),
    regionIds: v.array(v.string()),
    baseStateVectorHash: v.string(),
    baseVersionId: v.optional(v.id("spectraArtifactVersions")),
    baseSnapshot: v.optional(v.any()),
    finalStateVectorHash: v.optional(v.string()),
    finalSnapshot: v.optional(v.any()),
    snapshotsTrimmed: v.optional(v.boolean()),
    finalIntegrityHash: v.optional(v.string()),
    restoreRequestId: v.optional(v.string()),
    restoreRequestFingerprint: v.optional(v.string()),
    restoreHeadHash: v.optional(v.string()),
    restoreReceipt: v.optional(v.object({
      outcome: v.union(v.literal("restored"), v.literal("unchanged")),
      versionId: v.optional(v.id("spectraArtifactVersions")), roomId: v.id("collaborationRooms"),
      sequence: v.number(), updateDigest: v.optional(v.string()), nativeResult: v.any(), committedAt: v.number(),
    })),
    summary: v.optional(v.string()),
    status: v.union(
      v.literal("open"),
      v.literal("committed"),
      v.literal("abandoned"),
    ),
    openedAt: v.number(),
    lastActivityAt: v.number(),
    committedAt: v.optional(v.number()),
    versionId: v.optional(v.id("spectraArtifactVersions")),
  })
    .index("by_artifact_status_activity", [
      "artifactId",
      "status",
      "lastActivityAt",
    ])
    .index("by_run", ["runId"])
    .index("by_version", ["versionId"])
    .index("by_artifact_restore_request", ["artifactId", "actorAccountId", "restoreRequestId"])
    .index("by_status_committed", ["status", "snapshotsTrimmed", "committedAt"]),

  artifactEmbeds: defineTable({
    containerType: artifactEmbedContainerTypeValidator,
    containerId: v.string(),
    containerRegionId: v.string(),
    sourceArtifactId: v.id("spectraArtifacts"),
    schoolId: v.optional(v.id("schools")),
    mode: artifactEmbedModeValidator,
    interaction: artifactEmbedInteractionValidator,
    versionPolicy: artifactEmbedVersionPolicyValidator,
    pinnedVersionId: v.optional(v.id("spectraArtifactVersions")),
    displayPreferences: v.optional(v.any()),
    contextPolicy: artifactEmbedContextPolicyValidator,
    createdByAccountId: v.id("accounts"),
    placementOperationId: v.optional(v.string()),
    placementFingerprint: v.optional(v.string()),
    placementReceipt: v.optional(v.string()),
    // Server-observed membership at an exact canonical/collaboration head.
    // This caches placement evidence only; every read rechecks authority.
    placementProof: v.optional(v.object({
      version: v.literal(1),
      headHash: v.string(),
      observedAt: v.number(),
    })),
    // A provisional row is only a short-lived intent. The canonical writer
    // clears this when it commits a matching version; a scheduled expiry
    // removes a row whose editor insertion never happened.
    placementExpiresAt: v.optional(v.number()),
    // Source deletion makes the source unavailable, but does not remove a
    // surviving placement/container owner of a pinned version.
    sourceUnavailableAt: v.optional(v.number()),
    placementState: v.optional(
      v.union(
        v.literal("provisional"),
        v.literal("confirmed"),
        v.literal("removed"),
      ),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
    removedAt: v.optional(v.number()),
  })
    .index("by_container", ["containerType", "containerId"])
    .index("by_source", ["sourceArtifactId", "createdAt"])
    .index("by_placement_operation", [
      "containerType",
      "containerId",
      "placementOperationId",
    ])
    .index("by_pinned_version", ["pinnedVersionId"]),

  artifactAccessRequests: defineTable({
    embedId: v.id("artifactEmbeds"),
    sourceArtifactId: v.id("spectraArtifacts"),
    schoolId: v.id("schools"),
    requesterAccountId: v.id("accounts"),
    ownerAccountId: v.id("accounts"),
    requestedLevel: v.union(v.literal("read"), v.literal("modify")),
    resolvedLevel: v.optional(v.union(v.literal("read"), v.literal("modify"))),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("declined"),
      v.literal("cancelled"),
    ),
    message: v.optional(v.string()),
    grantId: v.optional(v.id("accessGrants")),
    invitationId: v.optional(v.id("shareInvitations")),
    createdAt: v.number(),
    updatedAt: v.number(),
    resolvedAt: v.optional(v.number()),
    resolvedByAccountId: v.optional(v.id("accounts")),
  })
    .index("by_embed_requester", ["embedId", "requesterAccountId", "createdAt"])
    .index("by_embed_status", ["embedId", "status", "createdAt"])
    .index("by_source_status", ["sourceArtifactId", "status", "createdAt"])
    .index("by_requester_status", [
      "requesterAccountId",
      "status",
      "createdAt",
    ]),

  artifactImportJobs: defineTable({
    artifactId: v.optional(v.id("spectraArtifacts")),
    artifactVersionId: v.optional(v.id("spectraArtifactVersions")),
    operationId: v.optional(v.string()),
    targetVersionId: v.optional(v.id("spectraArtifactVersions")),
    targetStateVectorHash: v.optional(v.string()),
    targetRoomId: v.optional(v.id("collaborationRooms")),
    targetAppendHead: v.optional(v.number()),
    targetProjectionHead: v.optional(v.number()),
    baseRevisionCaptured: v.optional(v.boolean()),
    importedContentHash: v.optional(v.string()),
    commitReceipt: v.optional(v.string()),
    importedContent: v.optional(v.any()),
    schoolId: v.optional(v.id("schools")),
    ownerAccountId: v.id("accounts"),
    typeKey: v.string(),
    format: v.string(),
    originalAssetRef: v.string(),
    originalStorageId: v.optional(v.id("_storage")),
    uploadReceipt: v.optional(v.string()),
    candidateStorageId: v.optional(v.id("_storage")),
    originalName: v.optional(v.string()),
    originalMimeType: v.optional(v.string()),
    originalBytes: v.optional(v.number()),
    originalSha256: v.optional(v.string()),
    retentionOwnerAccountId: v.optional(v.id("accounts")),
    retentionReason: v.optional(v.string()),
    status: v.union(
      v.literal("uploading"),
      v.literal("uploaded"),
      v.literal("parsing"),
      v.literal("preview"),
      v.literal("awaiting_commit"),
      v.literal("imported"),
      v.literal("quarantined"),
      v.literal("failed"),
    ),
    fidelityReport: v.optional(
      v.array(
        v.object({
          scope: v.string(),
          level: v.union(
            v.literal("exact"),
            v.literal("adapted"),
            v.literal("unsupported"),
          ),
          message: v.string(),
        }),
      ),
    ),
    unsupportedFeatures: v.array(v.string()),
    quarantineReason: v.optional(v.string()),
    parserVersion: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_storage", ["originalStorageId"])
    .index("by_candidate_storage", ["candidateStorageId"])
    .index("by_artifact", ["artifactId"])
    .index("by_school_created", ["schoolId", "createdAt"]),

  artifactIntakeReleaseReceipts: defineTable({
    artifactId: v.id("spectraArtifacts"),
    ownerAccountId: v.id("accounts"),
    storageId: v.id("_storage"),
    bytes: v.number(),
    family: v.string(),
    sourceId: v.string(),
    releasedAt: v.number(),
  })
    .index("by_storage", ["storageId"])
    .index("by_artifact", ["artifactId", "releasedAt"]),

  artifactDeletionJobs: defineTable({
    artifactId: v.id("spectraArtifacts"),
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    generation: v.number(),
    phase: v.union(
      v.literal("placements"),
      v.literal("children"),
      v.literal("artifact"),
      v.literal("retained"),
      v.literal("complete"),
      v.literal("failed"),
    ),
    cursor: v.optional(v.string()),
    deletedRows: v.number(),
    releasedBytes: v.number(),
    scannedRows: v.optional(v.number()),
    retainedRows: v.optional(v.number()),
    terminalRows: v.optional(v.number()),
    attemptCount: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
    nextAttemptAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    activeAttemptId: v.optional(v.string()),
    activeAttemptAt: v.optional(v.number()),
    /** The recovery waiting on the current attempt, called off once the page commits. */
    activeRecoveryId: v.optional(v.id("_scheduled_functions")),
  })
    .index("by_artifact_generation", ["artifactId", "generation"])
    .index("by_owner_updated", ["ownerAccountId", "updatedAt"]),

  artifactAssets: defineTable({
    artifactId: v.id("spectraArtifacts"),
    schoolId: v.optional(v.id("schools")),
    uploadedByAccountId: v.id("accounts"),
    storageId: v.optional(v.id("_storage")),
    candidateStorageId: v.optional(v.id("_storage")),
    /** The R2 key (`a/<assetId>/…`) the bytes are kept under; read before storageId. */
    blobKey: v.optional(v.string()),
    /** Bytes in R2 that were set aside unaccepted (quarantined). */
    candidateBlobKey: v.optional(v.string()),
    uploadReceipt: v.optional(v.string()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    altText: v.optional(v.string()),
    sourceRef: v.optional(v.string()),
    retentionOwnerAccountId: v.optional(v.id("accounts")),
    retentionReason: v.optional(v.string()),
    path: v.string(),
    name: v.string(),
    mediaType: v.string(),
    bytes: v.number(),
    sha256: v.string(),
    status: v.union(
      v.literal("uploading"),
      v.literal("active"),
      v.literal("quarantined"),
      v.literal("revoked"),
    ),
    quarantineReason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    activatedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedByAccountId: v.optional(v.id("accounts")),
  })
    .index("by_artifact_status", ["artifactId", "status"])
    .index("by_storage", ["storageId"])
    .index("by_candidate_storage", ["candidateStorageId"])
    .index("by_artifact_path", ["artifactId", "path"])
    .index("by_artifact_digest", ["artifactId", "sha256"])
    // School purge deletes one school's assets instead of scanning every tenant's.
    .index("by_school", ["schoolId"]),

  // Semantic layer (src/features/spectra/semantic/README.md). One row per passage of an item
  // declared in convex/semanticSources.ts (artifacts, threads, calendar items, school data). The `v*Key` fields are vector prefilter
  // partitions that embed the vector version, so vectors from another model never match; the
  // plain keys filter full-text search. Every read re-checks access on the source item.
  semanticChunks: defineTable({
    itemKind: semanticIndexedKind,
    itemId: v.string(),
    chunkKey: v.string(),
    ordinal: v.number(),
    schoolId: v.optional(v.id("schools")),
    ownerAccountId: v.optional(v.id("accounts")),
    title: v.string(),
    label: v.optional(v.string()),
    regionId: v.optional(v.string()),
    messageId: v.optional(v.string()),
    /** Only the owner may find this passage (quiz answers, private timetable details). */
    ownerOnly: v.optional(v.boolean()),
    text: v.string(),
    searchText: v.string(),
    contentHash: v.string(),
    embedding: v.optional(v.array(v.float64())),
    embeddingVersion: v.optional(v.string()),
    workspaceKey: v.optional(v.string()),
    audienceKey: v.optional(v.string()),
    vOwnerKey: v.optional(v.string()),
    vWorkspaceKey: v.optional(v.string()),
    vWorkspaceKey2: v.optional(v.string()),
    vItemKey: v.optional(v.string()),
    vAudienceKey: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_item", ["itemKind", "itemId", "chunkKey"])
    .index("by_owner_kind", ["ownerAccountId", "itemKind"])
    .index("by_school", ["schoolId"])
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: EMBEDDING_DIMENSIONS,
      filterFields: ["vOwnerKey", "vWorkspaceKey", "vWorkspaceKey2", "vItemKey", "vAudienceKey"],
    })
    .searchIndex("search_text", {
      searchField: "searchText",
      filterFields: ["itemKind", "ownerAccountId", "schoolId", "workspaceKey", "audienceKey"],
    }),

  // One row per indexed item: its centroid for Related, lineage for copy detection, and the
  // source generation that makes re-indexing idempotent.
  semanticItems: defineTable({
    itemKind: semanticIndexedKind,
    itemId: v.string(),
    schoolId: v.optional(v.id("schools")),
    ownerAccountId: v.optional(v.id("accounts")),
    title: v.string(),
    subtype: v.optional(v.string()),
    contentDigest: v.string(),
    lineageIds: v.array(v.string()),
    /** Item key of the source this one mirrors (a calendar deadline of a school record). */
    mirrors: v.optional(v.string()),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    /** Event start or due date. */
    timeAt: v.optional(v.number()),
    sourceUpdatedAt: v.number(),
    indexedAt: v.number(),
    chunkCount: v.number(),
    /** What the item is about, in words: its most central passages, nearest the centroid. */
    about: v.optional(v.string()),
    embeddingVersion: v.optional(v.string()),
    embeddingState: v.union(v.literal("complete"), v.literal("pending"), v.literal("disabled")),
    // Times the half-hourly recovery queued this item again after every try
    // failed; it stops after a few, and a later successful index clears it.
    recoveries: v.optional(v.number()),
    /**
     * Digest of what the last finished index wrote (chunk text, facts, audience,
     * embedding version). A re-index that comes to the same one writes nothing.
     */
    indexDigest: v.optional(v.string()),
    centroid: v.optional(v.array(v.float64())),
    vOwnerKey: v.optional(v.string()),
    vWorkspaceKey: v.optional(v.string()),
    vWorkspaceKey2: v.optional(v.string()),
    vItemKey: v.optional(v.string()),
    vAudienceKey: v.optional(v.string()),
  })
    .index("by_item", ["itemKind", "itemId"])
    .index("by_owner_kind", ["ownerAccountId", "itemKind"])
    .index("by_school", ["schoolId"])
    .index("by_state", ["embeddingState", "indexedAt"])
    .index("by_owner_updated", ["ownerAccountId", "sourceUpdatedAt"])
    .vectorIndex("by_centroid", {
      vectorField: "centroid",
      dimensions: EMBEDDING_DIMENSIONS,
      filterFields: ["vOwnerKey", "vWorkspaceKey", "vWorkspaceKey2", "vItemKey", "vAudienceKey"],
    }),

  // Debounced re-index work. Saves only touch this row; embedding happens in actions.
  semanticIndexQueue: defineTable({
    itemKind: semanticIndexedKind,
    itemId: v.string(),
    schoolId: v.optional(v.id("schools")),
    status: v.union(v.literal("waiting"), v.literal("running")),
    dueAt: v.number(),
    firstQueuedAt: v.number(),
    lastTouchedAt: v.number(),
    leaseOwner: v.optional(v.string()),
    attempts: v.number(),
    rerun: v.optional(v.boolean()),
  })
    .index("by_item", ["itemKind", "itemId"])
    .index("by_status_due", ["status", "dueAt"])
    .index("by_school", ["schoolId"]),

  // Related neighbours per viewer and item. Candidate ids only: every read re-checks access, and
  // a re-index of the item (new generation) or the TTL retires the row.
  semanticRelatedCache: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    itemKind: semanticIndexedKind,
    itemId: v.string(),
    generation: v.number(),
    embeddingVersion: v.string(),
    // `chunkKey`: the neighbour's passage most like the item, so opening it from Related lands there.
    neighbors: v.array(v.object({ itemKind: semanticIndexedKind, itemId: v.string(), similarity: v.number(),
      chunkKey: v.optional(v.string()) })),
    expiresAt: v.number(),
  })
    .index("by_account_item", ["accountId", "itemKind", "itemId"])
    .index("by_expires", ["expiresAt"])
    .index("by_school", ["schoolId"]),

  // Singleton: the earliest dispatch already scheduled, so dispatch chains collapse into one.
  semanticDispatcher: defineTable({ scheduledFor: v.number() }),
  // Singleton: the earliest ManageBac worker wake-up already scheduled, so jobs due together share one.
  managebacDispatcher: defineTable({
    scheduledFor: v.number(),
    /** Wake-ups the app refused in a row, and when the wake cron may ask again. A person's own request never waits for it. */
    refusals: v.optional(v.number()),
    retryAt: v.optional(v.number()),
  }),

  semanticBackfills: defineTable({
    /** A registered kind, then "sweep", "memory", "done" (convex/semanticIndex.ts). */
    phase: v.string(),
    cursor: v.optional(v.string()),
    pageSize: v.number(),
    scanned: v.number(),
    enqueued: v.number(),
    startedAt: v.number(),
    updatedAt: v.number(),
    finishedAt: v.optional(v.number()),
  }).index("by_started", ["startedAt"]),

  spectraArtifactLinks: defineTable({
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    sourceArtifactId: v.id("spectraArtifacts"),
    targetArtifactId: v.id("spectraArtifacts"),
    relationType: v.union(
      v.literal("related"),
      v.literal("supports"),
      v.literal("contradicts"),
      v.literal("source_for"),
      v.literal("generated_from"),
      v.literal("follow_up"),
      v.literal("belongs_with"),
    ),
    label: v.optional(v.string()),
    explanation: v.optional(v.string()),
    provenance: v.object({
      source: v.union(v.literal("user"), v.literal("ai"), v.literal("system")),
      runId: v.optional(v.id("spectraAiRuns")),
      reason: v.optional(v.string()),
    }),
    /** Taken away by someone: an automatic link is not offered again. */
    dismissedAt: v.optional(v.number()),
    createdBy: v.union(v.literal("user"), v.literal("ai"), v.literal("system")),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_source", ["sourceArtifactId", "createdAt"])
    .index("by_target", ["targetArtifactId", "createdAt"])
    .index("by_workspace", ["workspaceId", "createdAt"])
    .index("by_pair", ["sourceArtifactId", "targetArtifactId"]),

  // The organizational tree (ARCHITECTURE-STORAGE §3). One tree per account:
  // Library is the whole tree, a Workspace view is the subtree under a
  // workspace node. Work and threads have exactly one primary node; every
  // other appearance is a `link`. Never stores filesystem paths (D27).
  orgNodes: defineTable({
    accountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    parentId: v.union(v.id("orgNodes"), v.null()),
    kind: v.union(
      v.literal("folder"),
      v.literal("workspace"),
      v.literal("work"),
      v.literal("thread"),
      v.literal("link"),
    ),
    // Folders/workspaces own their name; work/thread/link nodes carry a cached
    // copy of the source title so listings and search need no fan-out read.
    name: v.string(),
    // work → spectraArtifacts._id · thread → spectraThreads._id
    // workspace → spectraWorkspaces._id · link → target orgNodes._id
    sourceId: v.optional(v.string()),
    orderKey: v.string(),
    // The kind of thing this is, as a reader would name it: a work's blueprint
    // key, or the node kind for threads, folders, workspaces and links. Cached
    // here so a board column of one type is an indexed range rather than a scan
    // of the account (CANON D42).
    typeKey: v.optional(v.string()),
    // When the thing itself last changed — a content commit, a retitle, a run
    // finishing — as distinct from `updatedAt`, which is when its *placement*
    // last changed. Every recency-ordered surface reads this, and it is indexed
    // so those surfaces can page instead of collecting.
    activityAt: v.optional(v.number()),
    // How large the thing is, in bytes to two figures: a file's own size, or
    // what an artifact made here holds (nodeSize.ts). Absent for places.
    size: v.optional(v.number()),
    // Nearest ancestor workspace, maintained transactionally on every move.
    // Absent = the account's root scope (General is a real workspace, so work
    // is never contextless).
    workspaceContextId: v.optional(v.id("spectraWorkspaces")),
    placedByAccountId: v.optional(v.id("accounts")),
    // The work is shared with the people its workspace is shared with. Absent
    // means private: a work in a shared workspace stays its author's own until
    // they share it (or the workspace shares new work by default).
    // False in a shared folder: kept to its owner, whoever the folder is with.
    accessProjection: v.optional(v.boolean()),
    // A folder shared with other people since then (convex/placeAccess.ts).
    sharedAt: v.optional(v.number()),
    pinned: v.optional(v.boolean()),
    // A folder's own colour (a palette token or #rrggbb); absent, it is drawn plain.
    color: v.optional(v.string()),
    // Direct live children only. Writes maintain this transactionally; old
    // rows are filled by orgTree.backfillChildCounts before rollout.
    childCount: v.optional(v.number()),
    // Soft delete: the whole subtree is stamped, `trashedRootId` names the node
    // the user actually deleted so restore is one operation.
    deletedAt: v.optional(v.number()),
    trashedRootId: v.optional(v.id("orgNodes")),
    isTrashRoot: v.optional(v.boolean()),
    // Stacks are gone; folders replaced them. Only orgTreeIntegrity.stacksToFolders
    // reads this. It and its index go once that has run everywhere.
    stackId: v.optional(v.string()),
    // The folder on a computer this Library folder stands for. Its files keep
    // coming here wherever it is moved or whatever it is renamed to.
    // `fsId` is the file system's own id for it (NTFS file id, inode), so a
    // folder renamed or moved on the computer stays this folder (bridgeFolders.ts).
    bridgeFolder: v.optional(v.object({ mountId: v.id("bridgeMounts"), path: v.string(), fsId: v.optional(v.string()) })),
    createdAt: v.number(),
    updatedAt: v.number(),
    // When anything on the row last changed, stamped by a trigger on every
    // write (orgNodeMutation.ts). Devices ask for what changed since their
    // index's cursor (06, "Loading fast"). Absent on rows not written since.
    indexedAt: v.optional(v.number()),
    // A synced folder's top whose contents were all moved elsewhere in the
    // Library: kept out of Library lists so no empty shell is left behind,
    // still shown in Connections, and back as soon as something new lands at
    // its top (orgNodeMutation.ts, "Emptied synced folders").
    tuckedAt: v.optional(v.number()),
    // A tucked folder that came back because a new file arrived at its top:
    // the Library marks it "New files" until it is opened, renamed or moved.
    returnedAt: v.optional(v.number()),
    // A work made in or moved into a synced folder with no file there yet, and
    // when. The browser on that computer asks for the file (bridgeFolders.markForDisk).
    toDiskAt: v.optional(v.number()),
  })
    .index("by_account_indexed", ["accountId", "indexedAt"])
    .index("by_account_to_disk", ["accountId", "toDiskAt"])
    .index("by_account_stack", ["accountId", "stackId"])
    .index("by_bridge_folder", ["bridgeFolder.mountId", "bridgeFolder.path"])
    .index("by_account_parent_order", ["accountId", "parentId", "orderKey"])
    .index("by_account_parent_live_order", [
      "accountId",
      "parentId",
      "deletedAt",
      "orderKey",
    ])
    .index("by_account_parent_live_type_order", [
      "accountId",
      "parentId",
      "deletedAt",
      "typeKey",
      "orderKey",
    ])
    .index("by_account_parent_live_name", [
      "accountId",
      "parentId",
      "deletedAt",
      "name",
    ])
    .index("by_account_parent_live_type_name", [
      "accountId",
      "parentId",
      "deletedAt",
      "typeKey",
      "name",
    ])
    .index("by_account_parent_live_activity", [
      "accountId",
      "parentId",
      "deletedAt",
      "activityAt",
    ])
    .index("by_account_parent_live_size", ["accountId", "parentId", "deletedAt", "size"])
    .index("by_account_parent_live_type_activity", [
      "accountId",
      "parentId",
      "deletedAt",
      "typeKey",
      "activityAt",
    ])
    .index("by_parent", ["parentId"])
    .index("by_account_kind_source", ["accountId", "kind", "sourceId"])
    .index("by_account_live_kind_activity", [
      "accountId",
      "deletedAt",
      "kind",
      "activityAt",
    ])
    .index("by_kind_source", ["kind", "sourceId"])
    .index("by_kind_source_live", ["kind", "sourceId", "deletedAt"])
    .index("by_trash_root_deleted", ["isTrashRoot", "deletedAt"])
    .index("by_account_workspace", ["accountId", "workspaceContextId"])
    .index("by_workspace_context", ["workspaceContextId"])
    .index("by_workspace_context_live_kind_activity", [
      "workspaceContextId",
      "deletedAt",
      "kind",
      "activityAt",
    ])
    .index("by_trashed_root", ["trashedRootId"])
    .index("by_account_trash_root", ["accountId", "isTrashRoot", "deletedAt"])
    /* The board's windows. `deletedAt` sits in each one so a trashed subtree is
       excluded by the range rather than filtered out of it, which keeps a page
       of results exactly a page of reads. */
    .index("by_account_live_activity", ["accountId", "deletedAt", "activityAt"])
    .index("by_account_live_pinned_name", [
      "accountId",
      "deletedAt",
      "pinned",
      "name",
    ])
    .index("by_account_live_workspace_activity", [
      "accountId",
      "deletedAt",
      "workspaceContextId",
      "activityAt",
    ])
    .index("by_parent_live_activity", ["parentId", "deletedAt", "activityAt"])
    .searchIndex("search_name", {
      searchField: "name",
      filterFields: ["accountId", "kind", "deletedAt"],
    }),

  workspaceImportJobs: defineTable({
    schoolId: v.optional(v.id("schools")),
    accountId: v.id("accounts"),
    fileName: v.string(),
    sha256: v.string(),
    status: v.union(v.literal("imported"), v.literal("quarantined")),
    formatVersion: v.optional(v.number()),
    originalManifest: v.optional(v.any()),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    report: v.object({
      placed: v.number(),
      skipped: v.number(),
      unsupported: v.array(v.string()),
      warnings: v.array(v.string()),
    }),
    createdAt: v.number(),
    completedAt: v.number(),
  })
    .index("by_account_created", ["accountId", "createdAt"])
    .index("by_workspace", ["workspaceId"]),

  spectraThreads: defineTable({
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    title: v.string(),
    /** The owner named this chat; generated titles never replace it. */
    titleSetByOwner: v.optional(v.boolean()),
    /** When the generated title was written. It is written once, never replaced. */
    titleGeneratedAt: v.optional(v.number()),
    summaryShort: v.optional(v.string()),
    /** Running notes on everything before `summaryThrough`, so a thread keeps its whole past. */
    summaryLong: v.optional(v.string()),
    /** createdAt of the last message folded into summaryLong. */
    summaryThrough: v.optional(v.number()),
    origin: v.union(
      v.literal("chat"),
      v.literal("workspace"),
      v.literal("artifact"),
    ),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    artifactId: v.optional(v.id("spectraArtifacts")),
    pinned: v.optional(v.boolean()),
    messageCount: v.optional(v.number()),
    previewText: v.optional(v.string()),
    contextWorkspaceIds: v.optional(v.array(v.id("spectraWorkspaces"))),
    contextArtifactIds: v.optional(v.array(v.id("spectraArtifacts"))),
    /** The work it belongs to (convex/workChats.ts), and what it is there: its one chat, an earlier one, or a helper's. */
    workUnitId: v.optional(v.id("workUnits")),
    workRole: v.optional(v.union(v.literal("main"), v.literal("earlier"), v.literal("helper"))),
    /** A helper: a side job the work's chat gave away. Its conversation is Spectra's own, shown only from the work. */
    helper: v.optional(
      v.object({
        name: v.string(),
        /** The last job it was given. */
        task: v.string(),
        /** That job in a few words, for the person. */
        about: v.optional(v.string()),
        /** Messages of the chat it was handed with the job, word for word. Gone once it has begun. */
        handed: v.optional(v.string()),
        /** Artifacts of the person's it may change while it works; nothing else changes them meanwhile. */
        edits: v.array(v.id("spectraArtifacts")),
        /** In a code project: the separate copy of its files this one works in. */
        copyId: v.optional(v.string()),
        /** What the chat's own go-ahead was when it gave the job or an answer (letIn.ts). */
        goAhead: v.optional(v.string()),
        askedAt: v.number(),
        /** It has its place and is being started; the place is held a minute for its run to be there. */
        startingAt: v.optional(v.number()),
        /** Times it was woken and couldn't start. */
        tries: v.optional(v.number()),
        timeZone: v.optional(v.string()),
        /** The run that asked, so stopping that stops this. */
        askedByRunId: v.optional(v.id("spectraAiRuns")),
        /** Plain gathering or sorting: the cheap model does it. */
        simple: v.optional(v.boolean()),
        /** What the work's chat goes on with once this is back. */
        then: v.optional(v.string()),
        /** What it stopped for: an answer from the chat, or leave that only the person gives. */
        asks: v.optional(v.object({ kind: v.union(v.literal("question"), v.literal("permission")), question: v.string(), at: v.number() })),
        /** The chat's answer, kept until it has a place to go on with it. */
        given: v.optional(v.object({ runId: v.id("spectraAiRuns"), toolCallId: v.string(), text: v.string() })),
        /** The chat was answering and could not be told: it hears this when that answer ends. */
        untold: v.optional(v.boolean()),
        /** What it came back with. */
        report: v.optional(v.string()),
        reportedAt: v.optional(v.number()),
      }),
    ),
    /** A helper that waits for a place, since when (helpers.ts). */
    helperWaitingSince: v.optional(v.number()),
    /** The ordinary thread this helper works for. A work's helpers have the work instead. */
    helperOf: v.optional(v.id("spectraThreads")),
    /** This chat has had helpers. */
    hasHelpers: v.optional(v.boolean()),
    /** News from a helper came while it answered: when that ends, what was missed is told. */
    helperNews: v.optional(v.boolean()),
    /** Times it went on by itself since the person last said something. */
    goneOn: v.optional(v.number()),
    /** The conversation a schedule runs in, out of sight (schedules.ts). It goes once its answer is kept. */
    scheduleRunId: v.optional(v.id("scheduleRuns")),
    readSchemaVersion: v.optional(v.number()),
    lastRunId: v.optional(v.id("spectraAiRuns")),
    retainedAgentId: v.optional(v.id("spectraArtifacts")),
    retainedAgentVersionId: v.optional(v.id("spectraArtifactVersions")),
    /** One of Spectra's own agents (shared/agents/builtin.ts) this thread keeps using, such as "spectra:memory". */
    retainedBuiltinAgent: v.optional(v.string()),
    /** A conversation brought from another AI by the passport: where from, and how much it weighs. */
    importedFrom: v.optional(
      v.object({
        app: v.string(),
        at: v.number(),
        weight: v.union(v.literal("light"), v.literal("full")),
        /** The passport run that brought it, so one passport never brings the same conversation twice. */
        runId: v.optional(v.id("spectraAiRuns")),
      }),
    ),
    /** The conversation in which the Memory agent reads a passport the person brought. */
    passport: v.optional(
      v.object({
        kind: v.union(v.literal("everything"), v.literal("project"), v.literal("export")),
        app: v.string(),
        /** A project's own name, as the other AI titled it. */
        title: v.optional(v.string()),
        at: v.number(),
      }),
    ),
    /** Permission categories the user allowed once in this thread: later steps here do not ask again. */
    allowedPermissionCategories: v.optional(v.array(v.string())),
    ...threadModelFields,
    /** Which AI this conversation answers with, of the time before `models`. Read, no longer written. */
    runtime: v.optional(
      v.object({
        provider: v.union(v.literal("spectra"), v.literal("codex"), v.literal("claude")),
        model: v.optional(v.string()),
      }),
    ),
    ...threadAgentFields,
    status: v.union(
      v.literal("active"),
      v.literal("archived"),
      v.literal("deleted"),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
    lastMessageAt: v.optional(v.number()),
  })
    .index("by_account_status", ["ownerAccountId", "status"])
    .index("by_account_school_status_updated", [
      "ownerAccountId",
      "schoolId",
      "status",
      "updatedAt",
    ])
    .index("by_school_status", ["schoolId", "status", "updatedAt"])
    .index("by_workspace", ["workspaceId"])
    .index("by_work", ["workUnitId", "workRole", "updatedAt"])
    .index("by_work_person", ["workUnitId", "ownerAccountId", "workRole", "updatedAt"])
    .index("by_helper_of", ["helperOf", "updatedAt"])
    .index("by_helper_waiting", ["helperWaitingSince"])
    .index("by_artifact", ["artifactId"]),

  spectraMessages: defineTable({
    threadId: v.id("spectraThreads"),
    schoolId: v.optional(v.id("schools")),
    role: v.union(
      v.literal("user"),
      v.literal("assistant"),
      v.literal("system"),
      v.literal("tool"),
    ),
    content: v.string(),
    runId: v.optional(v.id("spectraAiRuns")),
    clientMessageId: v.optional(v.string()),
    metadata: v.optional(v.any()),
    createdAt: v.number(),
    ordinal: v.optional(v.number()),
  })
    .index("by_thread", ["threadId"])
    .index("by_school_created", ["schoolId", "createdAt"])
    .index("by_thread_created", ["threadId", "createdAt"])
    .index("by_thread_ordinal", ["threadId", "ordinal"])
    .index("by_thread_client", ["threadId", "clientMessageId"])
    .index("by_run", ["runId"]),

  /** A thread's older messages once more, only as the AI is told of them, many to a row (threadHistory.ts). */
  spectraThreadHistory: defineTable({
    threadId: v.id("spectraThreads"),
    schoolId: v.optional(v.id("schools")),
    /** When the last message in it was written. */
    through: v.number(),
    /** JSON: what `threadHistory:read` gives for each message. */
    messages: v.string(),
  })
    .index("by_thread", ["threadId", "through"])
    .index("by_school", ["schoolId"]),

  /** A chat of Spectra AI as its model was sent it, reasoning included, locked by the app server (spectraTalks.ts). */
  spectraTalks: defineTable({
    threadId: v.id("spectraThreads"),
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    /** What each answer added comes one after the other, in a few pieces each. */
    seq: v.number(),
    part: v.number(),
    parts: v.number(),
    /** When it was kept: taking the chat back to an earlier message takes what came later. */
    through: v.number(),
    sealed: v.bytes(),
  })
    .index("by_thread", ["threadId", "through"])
    .index("by_owner", ["ownerAccountId"])
    .index("by_school", ["schoolId"])
    .index("by_through", ["through"]),

  spectraAiRuns: defineTable({
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    /** A helper's job (helpers.ts): counted among the helpers at work, not among the person's own requests. */
    asHelper: v.optional(v.boolean()),
    sourceSurface: v.union(
      v.literal("chat"),
      v.literal("workspace"),
      v.literal("artifact"),
    ),
    phase: v.optional(
      v.union(
        v.literal("created"),
        v.literal("preparing"),
        v.literal("planning"),
        v.literal("reading"),
        v.literal("retrieving"),
        v.literal("creating"),
        v.literal("updating"),
        v.literal("applying"),
        v.literal("streaming"),
        v.literal("checking"),
        v.literal("approval"),
        v.literal("conflict"),
        v.literal("completed"),
        v.literal("stopped"),
        v.literal("interrupted"),
        v.literal("partial"),
        v.literal("failed"),
      ),
    ),
    threadId: v.optional(v.id("spectraThreads")),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    artifactId: v.optional(v.id("spectraArtifacts")),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("awaiting_confirmation"),
      v.literal("awaiting_resolution"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
    userPrompt: v.string(),
    decision: v.optional(
      v.union(
        v.literal("answer"),
        v.literal("operate"),
        v.literal("clarify"),
        v.literal("refuse"),
      ),
    ),
    planIntent: v.optional(v.any()),
    finalSummary: v.optional(v.string()),
    dockSummary: v.optional(
      v.object({
        checkpointSummary: v.optional(v.string()),
        recentSteps: v.array(v.string()),
        inputRequest: v.optional(v.any()),
      }),
    ),
    suggestedThreadTitle: v.optional(v.string()),
    suggestedThreadSummary: v.optional(v.string()),
    error: v.optional(v.string()),
    modelUsed: v.optional(v.string()),
    providerUsed: v.optional(v.string()),
    selectedAgentId: v.optional(v.id("spectraArtifacts")),
    selectedAgentVersionId: v.optional(v.id("spectraArtifactVersions")),
    /** One of Spectra's own agents the run is with (shared/agents/builtin.ts). */
    builtinAgent: v.optional(v.string()),
    agentUsageStartedAt: v.optional(v.number()),
    agentUsageSettledAt: v.optional(v.number()),
    agentRouting: v.optional(
      v.object({
        confidence: v.number(),
        reason: v.string(),
        source: v.union(
          v.literal("automatic"),
          v.literal("continued"),
          v.literal("explicit"),
        ),
        reversible: v.boolean(),
      }),
    ),
    usage: v.optional(v.any()),
    // Tokens already metered for the current execution. Usage arrives more
    // than once (heartbeat snapshot, Stop, the worker's own final report), so
    // each report meters only what this total has not yet counted.
    meteredUsage: v.optional(
      v.object({
        executionId: v.string(),
        inputTokens: v.number(),
        outputTokens: v.number(),
        // Per worker: a replacement worker reports its own cumulative usage
        // from zero, so each worker is metered against its own total.
        workers: v.optional(
          v.array(
            v.object({
              workerId: v.string(),
              inputTokens: v.number(),
              outputTokens: v.number(),
              /** Tokens by kind and dollars already counted for this worker (aiCost.ts). */
              cost: v.optional(vMeteredCost),
            }),
          ),
        ),
      }),
    ),
    sessionId: v.optional(v.string()),
    submissionKey: v.optional(v.string()),
    executionId: v.optional(v.string()),
    attemptId: v.optional(v.string()),
    outcome: v.optional(
      v.union(
        v.literal("proposed"),
        v.literal("awaiting_input"),
        v.literal("executing"),
        v.literal("answer_only"),
        v.literal("canonical_saved"),
        v.literal("native_pending"),
        v.literal("native_verified"),
        v.literal("native_superseded"),
        v.literal("cancelled"),
        v.literal("failed"),
      ),
    ),
    clarification: v.optional(
      v.object({
        id: v.string(),
        messageId: v.optional(v.id("spectraMessages")),
        executionId: v.string(),
        status: v.union(
          v.literal("pending"),
          v.literal("selected"),
          v.literal("consumed"),
          v.literal("expired"),
        ),
        options: v.array(
          v.object({
            key: v.string(),
            title: v.string(),
            description: v.optional(v.string()),
          }),
        ),
        questions: v.optional(
          v.array(
            v.object({
              id: v.string(),
              prompt: v.string(),
              options: v.array(
                v.object({
                  key: v.string(),
                  title: v.string(),
                  description: v.optional(v.string()),
                }),
              ),
            }),
          ),
        ),
        targetIds: v.array(v.string()),
        targetRevisions: v.optional(v.any()),
        authority: v.object({
          ownerAccountId: v.string(),
          schoolId: v.optional(v.string()),
          capturedAt: v.number(),
        }),
        createdAt: v.number(),
        selectedAt: v.optional(v.number()),
        selectedKey: v.optional(v.string()),
        consumedAt: v.optional(v.number()),
      }),
    ),
    lastRetryKey: v.optional(v.string()),
    eventSequence: v.optional(v.number()),
    /** A message arrived during this run; the worker learns it from its next event write. */
    steerWaiting: v.optional(v.boolean()),
    /** The person's computer knows what was said into this run by this id, and lets it work there (letIn.ts). */
    goAhead: v.optional(v.string()),
    /** The person wants another model from this moment: the worker stops where it is and the next one goes on with it. */
    changeNow: v.optional(v.boolean()),
    traceDegraded: v.optional(v.boolean()),
    approval: v.optional(
      v.object({
        executionId: v.string(),
        status: v.union(
          v.literal("pending"),
          v.literal("accepted"),
          v.literal("rejected"),
          v.literal("revised"),
        ),
        reasons: v.array(v.string()),
        revision: v.optional(v.string()),
        requestedAt: v.number(),
        claimedAt: v.optional(v.number()),
        decidedAt: v.optional(v.number()),
      }),
    ),
    recoveryState: v.optional(
      v.union(v.literal("interrupted"), v.literal("partial")),
    ),
    retryable: v.optional(v.boolean()),
    preservedPartial: v.optional(v.boolean()),
    uiObserverInterests: v.optional(vUiObserverInterests),
    workerId: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    heartbeatAt: v.optional(v.number()),
    startedAt: v.optional(v.number()),
    contextSnapshot: v.optional(v.any()),
    // Server-owned original request, answers and unexecuted staged candidates
    // of a request paused for clarification (spectraRunContinuations.ts).
    clarificationContinuation: v.optional(v.any()),
    attemptCount: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
    /** When the nightly sweeper cut the run's trace down to what stays (retention.ts). */
    compactedAt: v.optional(v.number()),
  })
    .index("by_account_status", ["ownerAccountId", "status"])
    .index("by_account_created", ["ownerAccountId", "createdAt"])
    .index("by_account_submission", ["ownerAccountId", "submissionKey"])
    .index("by_workspace", ["workspaceId"])
    .index("by_thread", ["threadId"])
    .index("by_artifact", ["artifactId"])
    .index("by_status_lease", ["status", "leaseExpiresAt"])
    .index("by_compaction", ["compactedAt", "completedAt"]),

  /** How many runs each account started this hour and last: the hourly ceiling reads one row, not the runs. */
  spectraRunAdmissions: defineTable({
    accountId: v.id("accounts"),
    /** Start of the current hour, ms. */
    hourStart: v.number(),
    count: v.number(),
    /** Runs started in the hour before `hourStart`. */
    previous: v.number(),
    /** Model work outside runs begun in an hour (aiCost.ts admitSideWork). */
    side: v.optional(v.object({ hourStart: v.number(), count: v.number() })),
  }).index("by_account", ["accountId"]),

  /** How many searches each account made this hour: only a script gets near the ceiling (semantic.ts). */
  searchAdmissions: defineTable({
    accountId: v.id("accounts"),
    /** Start of the current hour, ms. */
    hourStart: v.number(),
    count: v.number(),
  }).index("by_account", ["accountId"]),

  spectraRunJobs: defineTable({
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    status: v.union(
      v.literal("queued"),
      v.literal("leased"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
    payload: v.any(),
    workerId: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    availableAt: v.number(),
    attempt: v.number(),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_run_execution", ["runId", "executionId"]),

  spectraRunAttachments: defineTable({
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    ownerAccountId: v.id("accounts"),
    storageId: v.optional(v.id("_storage")),
    /** The R2 key (`r/<runAttachmentId>/…`) the bytes are kept under; copies share it. */
    blobKey: v.optional(v.string()),
    originalFileId: v.optional(v.string()),
    sha256: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("uploading"),
        v.literal("active"),
        v.literal("quarantined"),
        // Kept past its time: the bytes and words are gone, the name stays.
        v.literal("expired"),
      ),
    ),
    expiredAt: v.optional(v.number()),
    uploadReceipt: v.optional(v.string()),
    quarantineReason: v.optional(v.string()),
    name: v.string(),
    mimeType: v.string(),
    size: v.number(),
    handling: v.union(
      v.literal("pdf"),
      v.literal("text"),
      v.literal("docx"),
      v.literal("xlsx"),
      v.literal("pptx"),
      v.literal("image"),
    ),
    extractedText: v.optional(v.string()),
    pageCount: v.optional(v.number()),
    sourceMap: v.optional(v.any()),
    provenance: v.optional(v.any()),
    updatedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_storage", ["storageId"])
    .index("by_blob_key", ["blobKey"])
    .index("by_run_execution", ["runId", "executionId"])
    .index("by_owner_created", ["ownerAccountId", "createdAt"])
    .index("by_status_created", ["status", "createdAt"]),

  spectraOperations: defineTable({
    runId: v.optional(v.id("spectraAiRuns")),
    executionId: v.optional(v.string()),
    planRootOperationId: v.optional(v.id("spectraOperations")),
    planIndex: v.optional(v.number()),
    actorType: v.union(v.literal("user"), v.literal("ai"), v.literal("system")),
    type: v.string(),
    status: v.union(
      v.literal("proposed"),
      v.literal("executing"),
      v.literal("waiting"),
      v.literal("executed"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
    input: v.any(),
    output: v.optional(v.any()),
    uiObservation: v.optional(vUiObservation),
    affected: v.array(v.object({ type: v.string(), id: v.string() })),
    requiresConfirmation: v.optional(v.boolean()),
    pendingArtifactId: v.optional(v.id("spectraArtifacts")),
    pendingWorkspaceId: v.optional(v.id("spectraWorkspaces")),
    conflict: v.optional(
      v.object({
        claimId: v.id("regionClaims"),
        artifactId: v.id("spectraArtifacts"),
        clientId: v.string(),
        regionId: v.string(),
        blockerActorKind: v.union(v.literal("human"), v.literal("ai")),
        queuePosition: v.number(),
        baseSnapshot: v.any(),
        proposedSnapshot: v.optional(v.any()),
        createdAt: v.number(),
      }),
    ),
    undoData: v.optional(v.any()),
    createdAt: v.number(),
    executedAt: v.optional(v.number()),
  })
    .index("by_run", ["runId"])
    .index("by_run_execution_status", ["runId", "executionId", "status"])
    .index("by_plan_root_index", ["planRootOperationId", "planIndex"]),

  spectraResultCards: defineTable({
    runId: v.id("spectraAiRuns"),
    // New cards can be discovered without opening the run payload. Optional
    // keeps old cards readable until the bounded card backfill completes.
    ownerAccountId: v.optional(v.id("accounts")),
    schoolId: v.optional(v.id("schools")),
    runSummaryVersion: v.optional(v.number()),
    runSummary: v.optional(v.any()),
    surface: v.union(
      v.literal("chat"),
      v.literal("workspace"),
      v.literal("artifact"),
    ),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    artifactId: v.optional(v.id("spectraArtifacts")),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("awaiting_confirmation"),
      v.literal("awaiting_resolution"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
    variant: v.union(
      v.literal("status"),
      v.literal("artifact"),
      v.literal("thread"),
      v.literal("operation"),
      v.literal("error"),
    ),
    title: v.string(),
    summary: v.optional(v.string()),
    actions: v.array(
      v.object({
        key: v.string(),
        label: v.string(),
        targetType: v.optional(
          v.union(
            v.literal("artifact"),
            v.literal("thread"),
            v.literal("run"),
            v.literal("workspace"),
          ),
        ),
        targetId: v.optional(v.string()),
      }),
    ),
    provenance: v.optional(v.any()),
    hiddenAt: v.optional(v.number()),
    keptAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_run", ["runId"])
    .index("by_owner_updated", ["ownerAccountId", "updatedAt"])
    .index("by_owner_surface_updated", [
      "ownerAccountId",
      "surface",
      "updatedAt",
    ])
    .index("by_owner_workspace_updated", [
      "ownerAccountId",
      "workspaceId",
      "updatedAt",
    ])
    .index("by_owner_artifact_updated", [
      "ownerAccountId",
      "artifactId",
      "updatedAt",
    ])
    .index("by_updated", ["updatedAt"])
    .index("by_workspace_status", ["workspaceId", "status"])
    .index("by_artifact_status", ["artifactId", "status"]),

  // Live dock/list readers must not hydrate a result card's untrusted full
  // provenance/evidence payload. The canonical card remains for explicit run
  // trace/detail reads; this same-transaction row is the bounded hot shape.
  spectraResultCardSummaries: defineTable({
    readModelVersion: v.number(),
    cardId: v.id("spectraResultCards"),
    runId: v.id("spectraAiRuns"),
    ownerAccountId: v.optional(v.id("accounts")),
    schoolId: v.optional(v.id("schools")),
    surface: v.union(
      v.literal("chat"),
      v.literal("workspace"),
      v.literal("artifact"),
    ),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    artifactId: v.optional(v.id("spectraArtifacts")),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("awaiting_confirmation"),
      v.literal("awaiting_resolution"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("cancelled"),
    ),
    variant: v.union(
      v.literal("status"),
      v.literal("artifact"),
      v.literal("thread"),
      v.literal("operation"),
      v.literal("error"),
    ),
    title: v.string(),
    summary: v.optional(v.string()),
    actions: v.array(
      v.object({
        key: v.string(),
        label: v.string(),
        targetType: v.optional(
          v.union(
            v.literal("artifact"),
            v.literal("thread"),
            v.literal("run"),
            v.literal("workspace"),
          ),
        ),
        targetId: v.optional(v.string()),
      }),
    ),
    // Kept beside the card so result-card lists do not need a run join. It is
    // the same bounded run projection used by the live tab, never the run row.
    runSummary: v.optional(v.any()),
    // This is compactResultCardForRead's allowlist, never the canonical
    // evidence/provenance object.
    provenance: v.optional(v.any()),
    hiddenAt: v.optional(v.number()),
    keptAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_card", ["cardId"])
    .index("by_run", ["runId"])
    .index("by_owner_updated", ["ownerAccountId", "updatedAt"])
    .index("by_owner_surface_updated", [
      "ownerAccountId",
      "surface",
      "updatedAt",
    ])
    .index("by_owner_workspace_updated", [
      "ownerAccountId",
      "workspaceId",
      "updatedAt",
    ])
    .index("by_owner_artifact_updated", [
      "ownerAccountId",
      "artifactId",
      "updatedAt",
    ])
    .index("by_updated", ["updatedAt"]),

  // A single durable fence lets hot readers retain a bounded legacy fallback
  // during rollout, then stop probing canonical cards once the cursor-shaped
  // backfill has completed. New card writes are maintained by the same
  // transaction trigger after that fence is set.
  // Live cards per (account, workspace, type), moved by the orgNodes trigger (convex/orgNodeTallies.ts).
  orgNodeTallies: defineTable({
    accountId: v.id("accounts"),
    /** The node's workspaceContextId, or "root". */
    workspaceKey: v.string(),
    /** typeKey, else kind. */
    typeKey: v.string(),
    count: v.number(),
  }).index("by_account_workspace_type", ["accountId", "workspaceKey", "typeKey"]),

  spectraReadModelMigrations: defineTable({
    key: v.string(),
    version: v.number(),
    state: v.union(
      v.literal("running"),
      v.literal("complete"),
      v.literal("failed"),
    ),
    cursor: v.optional(v.string()),
    scanned: v.number(),
    repaired: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  // One tiny row per canonical run, independent of visible tabs or surfaces.
  // Prompts, plans, context and heartbeat fields never enter analytics reads.
  spectraAnalyticsRunSummaries: defineTable({
    readModelVersion: v.number(),
    runId: v.id("spectraAiRuns"),
    ownerAccountId: v.id("accounts"),
    status: v.union(
      v.literal("queued"), v.literal("running"),
      v.literal("awaiting_confirmation"), v.literal("awaiting_resolution"),
      v.literal("completed"), v.literal("failed"), v.literal("cancelled"),
    ),
    createdAt: v.number(),
    title: v.string(),
  })
    .index("by_run", ["runId"])
    .index("by_account_created", ["ownerAccountId", "createdAt"]),

  spectraRunEvents: defineTable({
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    sequence: v.number(),
    type: v.string(),
    payload: v.any(),
    createdAt: v.number(),
  })
    .index("by_run_sequence", ["runId", "sequence"]),

  /*
   * The AI harness checkpoint for one run: the loop state at the last tool
   * boundary, the operation recorded for each tool call that writes, the
   * open question or approval, the user's answer, and messages the user sent
   * while the run worked. One row per run (spectraHarness.ts).
   */
  // The loop's transcript at its last checkpoint: large, so it lives apart from
  // the small bookkeeping row, which every tool call and steer touches.
  spectraHarnessCheckpoints: defineTable({
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    state: v.any(),
    updatedAt: v.number(),
  }).index("by_run", ["runId"]),

  spectraHarnessStates: defineTable({
    runId: v.id("spectraAiRuns"),
    ownerAccountId: v.id("accounts"),
    executionId: v.string(),
    state: v.any(),
    toolOperations: v.optional(v.any()),
    pending: v.optional(v.any()),
    answer: v.optional(v.any()),
    steers: v.optional(
      v.array(
        v.object({
          text: v.string(),
          // Files sent with the message, stored as this attempt's run attachments.
          attachmentIds: v.optional(v.array(v.id("spectraRunAttachments"))),
          createdAt: v.number(),
        }),
      ),
    ),
    updatedAt: v.number(),
  }).index("by_run", ["runId"]),

  spectraRunTabs: defineTable({
    ownerAccountId: v.id("accounts"),
    schoolId: v.optional(v.id("schools")),
    runId: v.id("spectraAiRuns"),
    threadId: v.id("spectraThreads"),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    // Kept flat so an artifact-scoped dock can use an index without opening
    // the canonical run row or decoding its context/plan payload.
    artifactId: v.optional(v.id("spectraArtifacts")),
    surface: v.union(
      v.literal("chat"),
      v.literal("workspace"),
      v.literal("artifact"),
    ),
    selected: v.optional(v.boolean()),
    hiddenAt: v.optional(v.number()),
    /** The run on this tab last seen on any device; the tab is read while it is still the tab's run. */
    seenRunId: v.optional(v.id("spectraAiRuns")),
    projectionVersion: v.optional(v.number()),
    threadTitle: v.optional(v.string()),
    /** The work whose chat this is: the island shows the work, not a conversation. */
    workUnitId: v.optional(v.id("workUnits")),
    /** Its chat has had helpers, so the island asks who is at it. */
    hasHelpers: v.optional(v.boolean()),
    runSummary: v.optional(
      v.object({
        _id: v.id("spectraAiRuns"),
        executionId: v.optional(v.string()),
        attemptId: v.optional(v.string()),
        outcome: v.optional(
          v.union(
            v.literal("proposed"),
            v.literal("awaiting_input"),
            v.literal("executing"),
            v.literal("answer_only"),
            v.literal("canonical_saved"),
            v.literal("native_pending"),
            v.literal("native_verified"),
            v.literal("native_superseded"),
            v.literal("cancelled"),
            v.literal("failed"),
          ),
        ),
        status: v.union(
          v.literal("queued"),
          v.literal("running"),
          v.literal("awaiting_confirmation"),
          v.literal("awaiting_resolution"),
          v.literal("completed"),
          v.literal("failed"),
          v.literal("cancelled"),
        ),
        phase: v.optional(
          v.union(
            v.literal("created"),
            v.literal("preparing"),
            v.literal("planning"),
            v.literal("reading"),
            v.literal("retrieving"),
            v.literal("creating"),
            v.literal("updating"),
            v.literal("applying"),
            v.literal("streaming"),
            v.literal("checking"),
            v.literal("approval"),
            v.literal("conflict"),
            v.literal("completed"),
            v.literal("stopped"),
            v.literal("interrupted"),
            v.literal("partial"),
            v.literal("failed"),
          ),
        ),
        sourceSurface: v.union(
          v.literal("chat"),
          v.literal("workspace"),
          v.literal("artifact"),
        ),
        threadId: v.optional(v.id("spectraThreads")),
        workspaceId: v.optional(v.id("spectraWorkspaces")),
        artifactId: v.optional(v.id("spectraArtifacts")),
        userPrompt: v.string(),
        decision: v.optional(
          v.union(
            v.literal("answer"),
            v.literal("operate"),
            v.literal("clarify"),
            v.literal("refuse"),
          ),
        ),
        finalSummary: v.optional(v.string()),
        error: v.optional(v.string()),
        modelUsed: v.optional(v.string()),
        providerUsed: v.optional(v.string()),
        attemptCount: v.optional(v.number()),
        recoveryState: v.optional(
          v.union(v.literal("interrupted"), v.literal("partial")),
        ),
        retryable: v.optional(v.boolean()),
        traceDegraded: v.optional(v.boolean()),
        selectedAgentId: v.optional(v.id("spectraArtifacts")),
        selectedAgentVersionId: v.optional(v.id("spectraArtifactVersions")),
        dockSummary: v.optional(
          v.object({
            checkpointSummary: v.optional(v.string()),
            recentSteps: v.array(v.string()),
            inputRequest: v.optional(v.any()),
          }),
        ),
        createdAt: v.number(),
        updatedAt: v.number(),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account_updated", ["ownerAccountId", "updatedAt"])
    .index("by_account_run", ["ownerAccountId", "runId"])
    .index("by_account_selected", ["ownerAccountId", "selected"])
    .index("by_account_thread", ["ownerAccountId", "threadId"])
    .index("by_account_workspace", [
      "ownerAccountId",
      "workspaceId",
      "updatedAt",
    ])
    .index("by_account_artifact", ["ownerAccountId", "artifactId", "updatedAt"])
    .index("by_run", ["runId"])
    .index("by_thread", ["threadId"]),

  // Legacy read-only tombstone retained because dropping a live Convex table
  // is destructive. There are no product readers or writers; administration
  // export/purge keeps the rows recoverable until an explicit migration owns
  // their disposition.
  spectraFocusSpaces: defineTable({
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    title: v.string(),
    selected: v.array(
      v.object({
        type: v.union(
          v.literal("artifact"),
          v.literal("thread"),
          v.literal("workspaceItem"),
        ),
        id: v.string(),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_workspace", ["workspaceId"]),

  /** The official IB guides read_syllabus serves (shared/syllabus/guides.ts): the outline of what is kept. */
  syllabusGuides: defineTable({
    guideId: v.string(),
    title: v.string(),
    outline: v.array(
      v.object({
        start: v.number(),
        end: v.number(),
        code: v.optional(v.string()),
        title: v.string(),
        depth: v.number(),
        area: v.union(v.literal("syllabus"), v.literal("assessment"), v.literal("reference")),
      }),
    ),
    sourceSha: v.string(),
    importedAt: v.number(),
  }).index("by_guide", ["guideId"]),

  /** A guide's text, cut at its section starts; a section is the segments inside its span. */
  syllabusGuideSegments: defineTable({
    guideId: v.string(),
    start: v.number(),
    text: v.string(),
  })
    .index("by_guide_start", ["guideId", "start"])
    .searchIndex("search_text", { searchField: "text", filterFields: ["guideId"] }),

  /** Which guide a Spectra course reads (several language courses share one guide). */
  syllabusGuideCourses: defineTable({
    courseId: v.string(),
    guideId: v.string(),
  }).index("by_course", ["courseId"]),
});
