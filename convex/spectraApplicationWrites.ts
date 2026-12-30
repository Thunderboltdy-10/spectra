import { v } from "convex/values";
import { makeFunctionReference } from "convex/server";
import { mutation } from "./functions";
import { getAuthenticatedActor } from "./identityShared";
import { normalizeAiPreferencePatch } from "../src/features/spectra/settings/schema/ai-preference-patch";
import { patchTouchesAiPermissions } from "../src/features/spectra/settings/schema/ai-permissions";
import { applicationApprovalScope, applicationOperationScope, applicationWriteReceipt } from "./spectraApplicationWriteScope";
import { mapOperationArtifactReferences } from "../src/features/spectra/operations/dependencies";
import type { ModelOperation } from "../src/features/spectra/operations/schema";
import { normalizeCalendarTimeInput } from "../shared/calendar-time";
import { aiRefreshRequest } from "../shared/school-sync";
import { replyEmbedRegion } from "../shared/artifact-embed";
import { embedSize, withEmbedShown, type EmbedShow } from "../shared/embed-sections";
import { applicationCommandCategory, LOCAL_FILE_COMMANDS, SCHEDULE_COMMANDS, SCHEDULE_REFUSED } from "../shared/ai-application-approval";
import { vUiObservationFence } from "./spectraUiObservationSchema";
import { assertUiObservationFence } from "./spectraUiObservation";
import { undoStateFor } from "./spectraRunUndo";
import { createDraft, rewriteDraft } from "./mail";

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const strings = (value: unknown) => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
/** An email's recipients as the AI gave them; mail.ts cleans the addresses. */
const emailPeople = (value: unknown) => Array.isArray(value)
  ? value.flatMap((entry) => {
    const person = entry && typeof entry === "object" ? entry as Row : {};
    return typeof person.address === "string" ? [{ address: person.address, ...(typeof person.name === "string" && person.name ? { name: person.name } : {}) }] : [];
  })
  : [];

const emailFields = (args: Row) => ({
  to: emailPeople(args.to), cc: emailPeople(args.cc), bcc: emailPeople(args.bcc),
  subject: String(args.subject ?? ""), bodyHtml: String(args.bodyHtml ?? ""),
  attachments: Array.isArray(args.attachments) ? args.attachments.map((entry: Row) => ({ workId: String(entry.workId), title: String(entry.title ?? "") })) : [],
});

function semanticInput(input: Row) {
  const args = { ...row(input.args) };
  delete args.localFileCount;
  delete args.localFileCountUnknown;
  if (input.command === "organize_library" && !Array.isArray(args.targetIds)) args.targetIds = [];
  return { command: input.command, args };
}

/** Which of a work's parts an embed shows, as asked: named parts win over a way of showing all. */
function shownOf(args: Row): { show: EmbedShow; sections?: string[]; chart?: string; range?: string } | undefined {
  if (typeof args.graph === "string") return { show: "one", chart: args.graph };
  if (typeof args.cells === "string") return { show: "one", range: args.cells };
  const sections = strings(args.sections);
  if (sections.length) return { show: "section", sections };
  return args.show === "one" || args.show === "all" ? { show: args.show } : undefined;
}

/** What a work links, as the AI names it. */
const workLinks = (value: unknown) => (Array.isArray(value) ? value : []).map(row).map((link) => ({ artifactId: link.artifactId, role: link.role ?? "material" }));

/** A step of a work, as the AI writes it. */
const workStep = (step: Row) => ({
  text: String(step.text ?? ""),
  ...(typeof step.why === "string" ? { why: step.why } : {}),
  ...(typeof step.artifactId === "string" ? { artifactId: step.artifactId } : {}),
  ...(typeof step.region === "string" ? { anchor: step.region } : {}),
});

/** One change to a work (docs/product/WORK.md): each field asked for is its own small edit, so nothing else is touched. */
function workChange(args: Row, operationId: string, threadId?: string) {
  const workUnitId = String(args.workId ?? "");
  switch (args.action) {
    case "take_chat":
      if (!threadId) throw new Error("There is no Spectra conversation here to put in a work.");
      return { name: "workChats:move", args: { threadId, workUnitId } };
    case "start": return { name: "workUnits:start", args: {
      ...(threadId ? { threadId } : {}),
      key: `ai:${operationId}`,
      title: String(args.title ?? ""),
      links: workLinks(args.add),
      ...(typeof args.goal === "string" ? { goal: args.goal } : {}),
      ...(typeof args.message === "string" ? { cardMessage: args.message } : {}),
      ...(typeof args.dueDay === "string" ? { dueDay: args.dueDay } : {}),
      ...(typeof args.dueTime === "string" ? { dueTime: args.dueTime } : {}),
    } };
    case "delete": return { name: "workUnits:remove", args: { workUnitId } };
    case "finish":
    case "reopen": return { name: "workUnits:update", args: { workUnitId, byAi: true, edits: [{ kind: "set_status", status: args.action === "finish" ? "completed" : "active" }] } };
    case "update": {
      const next = row(args.next);
      const decision = row(args.decision);
      return { name: "workUnits:update", args: { workUnitId, byAi: true, edits: [
        ...(typeof args.title === "string" ? [{ kind: "set_title", text: args.title }] : []),
        ...(typeof args.goal === "string" ? [{ kind: "set_goal", text: args.goal }] : []),
        ...(typeof args.message === "string" ? [{ kind: "set_card_message", text: args.message }] : []),
        ...(typeof args.dueDay === "string" || typeof args.dueTime === "string"
          ? [{ kind: "set_due", ...(typeof args.dueDay === "string" && args.dueDay !== "none" ? { day: args.dueDay } : {}), ...(typeof args.dueTime === "string" && args.dueDay !== "none" ? { time: args.dueTime } : {}) }]
          : []),
        ...(Array.isArray(args.add) && args.add.length ? [{ kind: "add_links", links: workLinks(args.add) }] : []),
        ...(strings(args.remove).length ? [{ kind: "remove_links", artifactIds: strings(args.remove) }] : []),
        ...(typeof next.text === "string" ? [{ kind: "set_next_step", ...workStep(next) }] : []),
        ...(Array.isArray(args.options) ? [{ kind: "set_options", options: args.options.map(row).map(workStep) }] : []),
        ...(typeof decision.text === "string" ? [{ kind: "record_decision", text: decision.text, ...(typeof decision.reason === "string" ? { reason: decision.reason } : {}) }] : []),
      ] } };
    }
  }
  throw new Error("AI_APPLICATION_WRITE_NOT_REGISTERED");
}

/** A proposal, or the person's answer to one that they gave in words (docs/product/PROPOSALS.md). */
function proposalChange(args: Row, runId: string, threadId?: string) {
  if (args.action !== "offer") return { name: "proposals:answer", args: {
    proposalId: String(args.proposalId ?? ""),
    accept: args.action === "accept",
    ...(strings(args.leaveOut).length ? { leaveOut: strings(args.leaveOut) } : {}),
  } };
  const { why, make, move, rename, work, works } = args;
  return { name: "proposals:offer", args: {
    ...(typeof why === "string" ? { why } : {}),
    ...(Array.isArray(make) ? { make } : {}),
    ...(Array.isArray(move) ? { move } : {}),
    ...(Array.isArray(rename) ? { rename } : {}),
    ...(work ? { work } : {}),
    ...(Array.isArray(works) ? { works } : {}),
    ...(threadId ? { threadId } : {}),
    runId,
  } };
}

/** A fixed semantic dispatch. Callers cannot supply a Convex function name. */
function mutationFor(command: string, args: Row, runId: string, executionId: string, operationId: string, scopeNodeId?: string, derived?: { publicLinkTokenHash: string }, threadId?: string) {
  const targetIds = strings(args.targetIds);
  const destination = typeof args.destinationId === "string" && args.destinationId.trim() ? args.destinationId.trim() : scopeNodeId;
  switch (command) {
    case "add_comment": return { name: "artifactComments:create", args: {
      artifactId: args.artifactId,
      body: String(args.body ?? ""),
      ...(typeof args.parentCommentId === "string" ? { parentCommentId: args.parentCommentId } : {}),
      anchor: {
        regionId: String(row(args.anchor).regionId ?? "work:root"),
        ...(typeof row(args.anchor).fallbackExcerpt === "string"
          ? { fallbackExcerpt: row(args.anchor).fallbackExcerpt }
          : {}),
      },
      mentionedAccountIds: [],
      aiRunId: runId,
      aiExecutionId: executionId,
      aiOperationId: operationId,
    } };
    case "manage_comment": {
      const commentId = String(args.commentId ?? "");
      switch (args.action) {
        case "resolve": return { name: "artifactComments:setResolved", args: { commentId, resolved: true } };
        case "reopen": return { name: "artifactComments:setResolved", args: { commentId, resolved: false } };
        case "edit": return { name: "artifactComments:updateBody", args: { commentId, body: String(args.body ?? "") } };
        case "delete": return { name: "artifactComments:remove", args: { commentId } };
      }
      break;
    }
    case "manage_embed": {
      const embedId = String(args.embedId ?? "");
      switch (args.action) {
        case "resize": return { name: "artifactEmbeds:update", args: {
          embedId,
          ...(args.mode === "expanded" || args.mode === "compact" ? { mode: args.mode } : {}),
          ...(args.width || args.height ? { size: embedSize(args) } : {}),
        } };
        case "show": return { name: "artifactEmbeds:update", args: { embedId, shown: shownOf(args) ?? { show: "one" } } };
        case "follow_live": return { name: "artifactEmbeds:update", args: { embedId, versionPolicy: "live" } };
        case "pin": return { name: "artifactEmbeds:update", args: { embedId, versionPolicy: "pinned", pinnedVersionId: String(args.versionId ?? "") } };
        case "remove": return { name: "artifactEmbeds:remove", args: { embedId } };
      }
      // recheck is an action; the harness calls it directly.
      break;
    }
    // The reply's own region places the work under the message that showed it.
    case "show_work":
      if (!threadId) throw new Error("AI_SHOW_WORK_NEEDS_CONVERSATION: Only a reply in a conversation can show an artifact.");
      return { name: "artifactEmbeds:create", args: {
        containerType: "thread",
        containerId: threadId,
        containerRegionId: replyEmbedRegion(runId),
        sourceArtifactId: String(args.artifactId ?? ""),
        mode: args.size === "compact" ? "compact" : "expanded",
        interaction: "interact",
        versionPolicy: "live",
        contextPolicy: "summary",
        ...(shownOf(args) || typeof args.textAt === "number"
          ? { displayPreferences: { ...(shownOf(args) ? withEmbedShown({}, shownOf(args)!) : {}), ...(typeof args.textAt === "number" ? { textAt: args.textAt } : {}) } }
          : {}),
      } };
    case "change_spectra_settings": return { name: "accountPreferences:writeLayer", args: { scope: "account", scopeKey: "account", values: normalizeAiPreferencePatch(args.patch) } };
    case "organize_library": {
      switch (args.action) {
        case "create_folder": return { name: "orgTree:createFolder", args: { name: String(args.name ?? "").trim(), ...(destination ? { parentId: destination } : {}) } };
        case "create_workspace": return { name: "spectraWorkspaces:create", args: { title: String(args.name ?? "").trim(), ...(destination ? { parentNodeId: destination } : {}) } };
        case "rename": return { name: "orgTree:rename", args: { nodeId: targetIds[0], name: String(args.name ?? "") } };
        case "move": return { name: "orgTree:move", args: { nodeIds: targetIds, ...(destination ? { parentId: destination } : {}), byAi: true } };
        case "link": return { name: "orgTree:createReference", args: { targetNodeId: targetIds[0], ...(destination ? { parentId: destination } : {}) } };
      }
      break;
    }
    case "delete_library_items": return { name: "orgTree:trash", args: { nodeIds: targetIds, leaveFiles: true } };
    case "restore_library_items": return { name: "orgTree:restore", args: { nodeIds: targetIds } };
    case "pin_library_item": return { name: "orgTree:setPinned", args: { nodeId: String(args.targetId ?? ""), pinned: args.pinned === true } };
    case "change_works": return workChange(args, operationId, threadId);
    case "propose": return proposalChange(args, runId, threadId);
    case "manage_conversation": return { name: "spectraThreads:update", args: {
      threadId: String(args.threadId ?? ""),
      ...(typeof args.title === "string" ? { title: args.title } : {}),
      ...(typeof args.pinned === "boolean" ? { pinned: args.pinned } : {}),
      ...(typeof args.archived === "boolean" ? { status: args.archived ? "archived" : "active" } : {}),
      ...(typeof args.placeId === "string" ? { workspaceId: args.placeId === "none" ? null : args.placeId } : {}),
    } };
    case "save_version": return { name: "changeGroups:createNamedCheckpoint", args: { artifactId: String(args.artifactId ?? ""), name: String(args.name ?? "") } };
    case "remove_device": return { name: "bridge:revokeDevice", args: { deviceId: String(args.deviceId ?? "") } };
    case "change_folder_sync": {
      const mountId = String(args.mountId ?? "");
      switch (args.action) {
        case "new_files": return { name: "syncPolicy:setFolderNewFiles", args: {
          mountId,
          newFiles: args.newFiles === "off" ? "off" : args.newFiles === "follow" ? "follow" : "on",
          actorKind: "ai",
          idempotencyKey: `ai:${runId}:${operationId}`,
        } };
        case "link": return { name: "bridgeSync:linkSameFolder", args: { mountId, twinMountId: String(args.twinMountId ?? "") } };
        case "unlink": return { name: "bridgeSync:unlinkSameFolder", args: { mountId } };
      }
      break;
    }
    case "change_sync_policy": return { name: "syncPolicy:patchItems", args: { itemIds: targetIds, patch: row(args.patch), actorKind: "ai", idempotencyKey: `ai:${runId}:${operationId}` } };
    case "change_sharing": {
      const resourceType = String(args.resourceType ?? "artifact");
      const resourceId = String(args.resourceId ?? "");
      const level = args.level === "modify" ? "modify" : "read";
      switch (args.action) {
        case "invite": return { name: "authority:invite", args: { resourceType, resourceId, inviteeAccountId: String(args.subjectId ?? ""), level } };
        case "change_level": return { name: "authority:changeAcceptedLevel", args: { invitationId: String(args.invitationId ?? ""), level } };
        case "revoke": return { name: "authority:revoke", args: { resourceType, resourceId, grantId: String(args.grantId ?? "") } };
        case "withdraw_invitation": return { name: "authority:revokePendingInvitation", args: { invitationId: String(args.invitationId ?? "") } };
        case "set_exception": return { name: "authority:setArtifactException", args: {
          artifactId: resourceId,
          accountId: String(args.accountId ?? ""),
          effect: args.effect === "deny" ? "deny" : "restrict",
          ...(args.effect === "deny" ? {} : { maxLevel: "read" }),
        } };
        case "clear_exception": return { name: "authority:clearArtifactException", args: { artifactId: resourceId, accountId: String(args.accountId ?? "") } };
        case "create_public_link": {
          // Only the hash of a server-derived token arrives here, never the token.
          if (!derived?.publicLinkTokenHash) throw new Error("AI_PUBLIC_LINK_TOKEN_REQUIRED");
          const days = args.expiresInDays === 7 || args.expiresInDays === 30 ? args.expiresInDays : undefined;
          return { name: "authority:createPublicLink", args: {
            resourceType, resourceId, tokenHash: derived.publicLinkTokenHash, requestId: `ai:${operationId}`,
            ...(days ? { expiresAt: Date.now() + days * 24 * 60 * 60 * 1000 } : {}),
          } };
        }
        case "revoke_public_link": return { name: "authority:revokePublicLink", args: { linkId: String(args.linkId ?? "") } };
      }
      break;
    }
    case "respond_share_invitation": return {
      name: args.response === "accept" ? "authority:acceptShareInvitation" : "authority:declineShareInvitation",
      args: { invitationId: String(args.invitationId ?? "") },
    };
    case "release_agent": {
      const notes = typeof args.releaseNotes === "string" && args.releaseNotes.trim() ? { releaseNotes: args.releaseNotes.trim() } : {};
      switch (args.action) {
        case "release_private": return { name: "spectraArtifacts:publishAgent", args: { agentId: String(args.agentId ?? ""), rollout: "internal_test", ...notes } };
        case "publish": return { name: "spectraArtifacts:publishAgent", args: { agentId: String(args.agentId ?? ""), rollout: "published", ...notes } };
        case "promote":
        case "rollback":
        case "suspend": return { name: "spectraArtifacts:manageAgentRelease", args: { releaseId: String(args.releaseId ?? ""), action: args.action } };
      }
      break;
    }
    case "save_agent_bench_case": return { name: "agents:saveBenchCase", args: {
      agentId: String(args.agentId ?? ""),
      ...(typeof args.caseId === "string" ? { caseId: args.caseId } : {}),
      prompt: String(args.prompt ?? ""),
      mustInclude: strings(args.mustInclude),
      mustNotInclude: strings(args.mustNotInclude),
      ...(typeof args.rubric === "string" && args.rubric.trim() ? { rubric: args.rubric } : {}),
      ...(typeof args.required === "boolean" ? { required: args.required } : {}),
    } };
    case "remove_agent_bench_case": return { name: "agents:removeBenchCase", args: { agentId: String(args.agentId ?? ""), caseId: String(args.caseId ?? "") } };
    case "trigger_managebac_sync": return { name: "managebac:requestAiRefresh", args: aiRefreshRequest(args.purpose, args.force, args) };
    case "select_managebac_classes": return { name: "managebac:setSelectedClasses", args: {
      recordIds: strings(args.recordIds),
      ...(typeof args.expectedRevision === "number" ? { expectedRevision: args.expectedRevision } : {}),
      ...(args.retention === "keep_in_spectra" || args.retention === "archive_projection" ? { retention: args.retention } : {}),
    } };
    case "set_school_sync_mode": return typeof args.providerClassId === "string"
      ? { name: "school:setClassOverride", args: { providerClassId: args.providerClassId, kind: args.kind, mode: args.mode ?? null } }
      : { name: "school:setMode", args: { kind: args.kind, mode: args.mode } };
    case "manage_class_workspaces": return args.action === "release"
      ? { name: "managebac:releaseClassWorkspaces", args: {
        recordIds: strings(args.recordIds),
        ...(args.retention === "keep_in_spectra" || args.retention === "archive_projection" ? { retention: args.retention } : {}),
      } }
      : { name: "managebac:materializeClassWorkspaces", args: { recordIds: strings(args.recordIds) } };
    case "schedule_calendar_task": {
      const time = normalizeCalendarTimeInput(args);
      return { name: "calendar:scheduleTask", args: {
        ...(typeof args.taskItemId === "string" ? { taskItemId: args.taskItemId } : {}),
        ...(typeof args.planArtifactId === "string" ? { planArtifactId: args.planArtifactId } : {}),
        ...(typeof args.planTaskId === "string" ? { planTaskId: args.planTaskId } : {}),
        startAt: time.startAt, endAt: time.endAt, timezone: args.timezone, actorKind: "ai", idempotencyKey: `ai:${runId}:${operationId}`,
      } };
    }
    case "create_calendar_personal_event": {
      const time = normalizeCalendarTimeInput(args);
      return { name: "calendar:createPersonalItem", args: {
        kind: args.kind === "task" ? "task" : "personal_event", title: args.title, ...(typeof args.notes === "string" ? { notes: args.notes } : {}),
        ...(Array.isArray(args.alsoAtLocal) ? { alsoAt: args.alsoAtLocal.map((at: { startLocal: string; endLocal?: string }) => {
          const later = normalizeCalendarTimeInput({ ...at, timezone: args.timezone });
          return { startAt: later.startAt as number, ...(later.endAt !== undefined ? { endAt: later.endAt as number } : {}) };
        }) } : {}),
        startAt: time.startAt, endAt: time.endAt, allDay: args.allDay === true, timezone: args.timezone, actorKind: "ai", idempotencyKey: `ai:${runId}:${operationId}`,
        ...(Array.isArray(args.linkedArtifactIds) ? { linkedArtifactIds: args.linkedArtifactIds } : {}),
        ...(args.copiedFrom ? { copiedFrom: args.copiedFrom } : {}),
      } };
    }
    case "move_calendar_block": {
      const time = normalizeCalendarTimeInput(args);
      return { name: "calendar:moveWorkBlock", args: { itemId: args.itemId, startAt: time.startAt, ...(time.endAt !== undefined ? { endAt: time.endAt } : {}), expectedRevision: args.expectedRevision } };
    }
    case "resize_calendar_block": {
      const time = normalizeCalendarTimeInput(args);
      return { name: "calendar:resizeWorkBlock", args: { itemId: args.itemId, endAt: time.endAt, expectedRevision: args.expectedRevision } };
    }
    case "complete_calendar_block": return { name: "aiCalendar:markDone", args: { itemId: args.itemId, done: args.done !== false } };
    case "edit_calendar_item": return { name: "aiCalendar:edit", args: {
      itemId: args.itemId, ...(typeof args.title === "string" ? { title: args.title } : {}), ...(typeof args.notes === "string" ? { notes: args.notes } : {}), ...(Array.isArray(args.link) ? { link: strings(args.link) } : {}),
    } };
    case "plan_calendar_item": return { name: "aiCalendar:makePlan", args: { itemId: args.itemId } };
    case "show_calendars": return { name: "aiCalendar:showCalendars", args: {
      ...(typeof args.calendar === "string" ? { calendar: args.calendar } : {}), ...(args.show ? { show: args.show } : {}), ...(args.colour ? { colour: args.colour } : {}),
    } };
    case "sync_linked_artifact": return { name: "cloudConnections:syncNow", args: { workId: args.artifactId } };
    case "answer_sent_copy": return { name: args.action === "keep" ? "sentCopies:keep" : "sentCopies:removeFromShared", args: { sentCopyId: args.sentCopyId } };
    case "draft_email":
    case "send_email": {
      const fields = emailFields(args);
      return command === "send_email"
        ? { name: "mail:sendNew", args: { ...fields, ...(typeof args.sendAt === "number" ? { sendAt: args.sendAt } : {}) } }
        : { name: "mail:createEmail", args: { ...fields, origin: "ai" } };
    }
    case "manage_schedule": {
      const scheduleId = String(args.id ?? "");
      const given = { ...(typeof args.words === "string" ? { words: args.words } : {}), ...(args.when ? { when: args.when } : {}), ...(typeof args.name === "string" ? { name: args.name } : {}) };
      if (args.action === "make") return { name: "schedules:make", args: { ...given, timeZone: args.timezone ?? "UTC", key: `ai:${operationId}` } };
      if (args.action === "delete") return { name: "schedules:remove", args: { scheduleId } };
      if (args.action === "run") return { name: "schedules:runNow", args: { scheduleId } };
      return { name: "schedules:change", args: { scheduleId, ...(args.action === "change" ? given : { paused: args.action === "pause" }) } };
    }
    case "remove_calendar_event": return { name: "calendar:removePersonalItem", args: { itemId: args.itemId, ...(args.andFollowing === true ? { andFollowing: true } : {}) } };
  }
  throw new Error("AI_APPLICATION_WRITE_NOT_REGISTERED");
}

/**
 * An email the AI wants to send is a draft in Mail while it waits for the
 * person's Send, and stays one when they don't press it. One written again in
 * the same run takes the place of the one before.
 */
export const holdEmail = mutation({
  args: { runId: v.id("spectraAiRuns"), executionId: v.string(), operationId: v.id("spectraOperations") },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    const [run, operation] = await Promise.all([ctx.db.get(args.runId), ctx.db.get(args.operationId)]);
    if (!actor || !run || run.ownerAccountId !== actor._id || run.executionId !== args.executionId || operation?.runId !== run._id || operation.executionId !== args.executionId)
      throw new Error("AI_APPLICATION_OPERATION_NOT_OWNED");
    if (operation.type !== "app.command" || row(operation.input).command !== "send_email" || operation.status !== "proposed" || row(operation.output).heldDraftId) return;
    const fields = emailFields(row(row(operation.input).args)) as Parameters<typeof createDraft>[2];
    const before = (await ctx.db.query("spectraOperations").withIndex("by_run", (q) => q.eq("runId", run._id)).order("desc").take(50))
      .find((each) => each._id !== operation._id && each.status === "cancelled" && row(each.output).heldDraftId);
    const beforeId = before ? ctx.db.normalizeId("emailEnvelopes", String(row(before.output).heldDraftId)) : null;
    const draft = beforeId ? await ctx.db.get(beforeId) : null;
    const again = draft?.accountId === actor._id && (await rewriteDraft(ctx, draft, fields));
    const heldDraftId = again ? draft._id : await createDraft(ctx, actor._id, { ...fields, origin: "ai" });
    await ctx.db.patch(operation._id, { output: { ...row(operation.output), heldDraftId } });
  },
});

export const execute = mutation({
  args: { runId: v.id("spectraAiRuns"), executionId: v.string(), operationId: v.id("spectraOperations"), expectedCommand: v.string(), expectedArgs: v.any(), uiObservation: v.optional(vUiObservationFence), derived: v.optional(v.object({ publicLinkTokenHash: v.string() })) },
  handler: async (ctx, args): Promise<unknown> => {
    const actor = await getAuthenticatedActor(ctx);
    const run = await ctx.db.get(args.runId);
    const operation = await ctx.db.get(args.operationId);
    if (!actor || !run || run.ownerAccountId !== actor._id || run.schoolId !== actor.schoolId || operation?.runId !== run._id || operation.actorType !== "ai")
      throw new Error("AI_APPLICATION_OPERATION_NOT_OWNED");
    if (run.executionId !== args.executionId || operation.executionId !== args.executionId)
      throw new Error("AI_APPLICATION_ATTEMPT_SUPERSEDED");
    const scope = applicationOperationScope(operation);
    if (operation.type !== "app.command") throw new Error("AI_APPLICATION_OPERATION_SCOPE_MISMATCH");
    const dependencies = new Set<number>();
    const modelOperation = { type: operation.type, input: operation.input } as ModelOperation;
    mapOperationArtifactReferences(modelOperation, (id) => { const match = /^@created:(\d+)$/.exec(id); if (match) dependencies.add(Number(match[1])); return id; });
    let resolved = modelOperation;
    if (dependencies.size) {
      const journal = (await ctx.db.query("spectraOperations").withIndex("by_run", (q) => q.eq("runId", run._id)).collect()).filter((entry) => entry.executionId === args.executionId);
      const consumerIndex = journal.findIndex((entry) => entry._id === operation._id);
      resolved = mapOperationArtifactReferences(modelOperation, (id) => {
        const match = /^@created:(\d+)$/.exec(id);
        if (!match) return id;
        const index = Number(match[1]);
        const producer = journal[index];
        const artifactId = row(producer?.output).artifactId;
        if (index >= consumerIndex || producer?.type !== "artifact.create" || producer.status !== "executed" || typeof artifactId !== "string")
          throw new Error("AI_APPLICATION_DEPENDENCY_NOT_EXECUTED");
        return artifactId;
      });
    }
    const input = semanticInput(row(resolved.input));
    const expected = { type: "app.command", input: semanticInput({ command: args.expectedCommand, args: args.expectedArgs }) };
    if (applicationOperationScope({ type: operation.type, input }) !== applicationOperationScope(expected))
      throw new Error("AI_APPLICATION_OPERATION_SCOPE_MISMATCH");
    const prior = applicationWriteReceipt(operation.output);
    if (prior) {
      if (prior.scope !== scope) throw new Error("AI_APPLICATION_RECEIPT_SCOPE_MISMATCH");
      return prior.result; // An uncertain reply replays the receipt, never the write.
    }
    if (run.status !== "running" || operation.status !== "executing")
      throw new Error("AI_APPLICATION_OPERATION_NOT_ACTIVE");
    // A schedule runs with nobody there: whatever was asked, read or approved, it does no more than this.
    if (run.threadId && (await ctx.db.get(run.threadId))?.scheduleRunId && !SCHEDULE_COMMANDS.has(String(input.command))) throw new Error(SCHEDULE_REFUSED);
    // The AI never changes its own permissions, whatever the approval says.
    if (input.command === "change_spectra_settings" && patchTouchesAiPermissions(row(input.args).patch))
      throw new Error("AI_PERMISSION_SELF_GRANT: Spectra cannot change its own permissions. Only you can, in Settings.");
    let needsConfirmation = operation.requiresConfirmation || applicationCommandCategory(String(input.command), row(input.args)) !== null;
    const targetIds = strings(row(input.args).targetIds);
    // Moving items to the Trash is undoable, so like organising the library it
    // asks only when desktop files are affected, counted here.
    if (LOCAL_FILE_COMMANDS.has(String(input.command)) && targetIds.length) {
      const isPolicy = input.command === "change_sync_policy";
      const effect = await ctx.runQuery(makeFunctionReference<"query">(isPolicy ? "replicas:localEffectCount" : "replicas:localEffectCountForNodes"), isPolicy ? { workIds: targetIds } : { nodeIds: targetIds });
      const count = Number(row(effect).count);
      if (!Number.isFinite(count) || count < 0) throw new Error("AI_APPLICATION_LOCAL_EFFECT_UNKNOWN");
      const planned = row(row(operation.input).args);
      if (count > Number(planned.localFileCount ?? 0) && planned.localFileCountUnknown !== true)
        throw new Error("AI_APPLICATION_LOCAL_EFFECT_CHANGED");
      needsConfirmation ||= count > 0 || planned.localFileCountUnknown === true;
    }
    if (needsConfirmation && (run.approval?.status !== "accepted" || run.approval.executionId !== args.executionId ||
        row(operation.output).approvedApplicationScope !== await applicationApprovalScope(ctx, operation, run)))
      throw new Error("AI_APPLICATION_APPROVAL_SCOPE_REQUIRED");
    await assertUiObservationFence(operation, args.uiObservation, Date.now());
    const snapshot = row(run.contextSnapshot);
    const spec = mutationFor(String(input.command), row(input.args), String(run._id), args.executionId, String(operation._id), typeof snapshot.scopeNodeId === "string" ? snapshot.scopeNodeId : undefined, args.derived, run.threadId ? String(run.threadId) : undefined);
    // The draft that waited is the one that goes.
    const heldDraftId = row(operation.output).heldDraftId;
    if (spec.name === "mail:sendNew" && typeof heldDraftId === "string") Object.assign(spec.args, { draft: heldDraftId });
    // MutationCtx.runMutation executes inside this transaction. Its permission
    // checks, the effect, this run/operation read set and receipt commit together.
    // A concurrent Stop/steer conflicts with these reads and retries the guard.
    // What this write replaces, kept so "Undo this run" can put it back.
    const undoState = await undoStateFor(ctx, actor._id, String(input.command), row(input.args));
    const result = await ctx.runMutation(makeFunctionReference<"mutation">(spec.name), spec.args);
    if (spec.name === "authority:createPublicLink") {
      // Remembers which step made the link, so its owner can copy it later from
      // Share (a scheduled run may finish while nobody watches).
      const linkId = ctx.db.normalizeId("publicLinks", String(row(result).linkId ?? ""));
      if (!linkId) throw new Error("AI_PUBLIC_LINK_NOT_RECORDED");
      await ctx.db.patch(linkId, { aiOrigin: { runId: run._id, operationId: operation._id } });
    }
    await ctx.db.patch(operation._id, { output: { ...row(operation.output), applicationWriteReceipt: { scope, result }, ...(undoState ? { undoState } : {}) } });
    return result;
  },
});
