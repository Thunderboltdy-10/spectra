import { z } from "zod";
import { FOLLOW_ROUTES } from "@/features/spectra/collaboration/follow-routes";
import type { AiTargetClass } from "@/features/spectra/ai/authority-policy";
import { BENCH_LIMITS } from "@/features/spectra/agents/foundry/bench";
import { normalizeCalendarCommand } from "@/features/spectra/calendar/domain/command";
import { FOLDER_ACTIONS, LOCAL_DEVICE_ACTIONS } from "@/features/spectra/devices/actions";
import { normalizeAiPreferencePatch } from "@/features/spectra/settings/schema/ai-preference-patch";
import { preferenceLayerValuesSchema } from "@/features/spectra/settings/schema/preferences";
import { normalizeCalendarTimeInput } from "../../../../../../shared/calendar-time";
import { MAX_MOVES, MAX_PLACES, MAX_RENAMES, MAX_WORKS } from "../../../../../../shared/proposals";
import { AI_SYNC_PURPOSES, SCHOOL_SYNC_KINDS, SCHOOL_SYNC_MODES, type AiSyncPurpose } from "../../../../../../shared/school-sync";

/*
 * The application commands the harness tools send (tools/app.ts,
 * tools/commands.ts and tools/work.ts), with the arguments each one takes and
 * the authority class it is judged under. This is the server's boundary: an
 * operation whose command is not here, or whose arguments do not parse, never
 * runs. Convex's spectraApplicationWrites:execute then maps most commands to
 * their one mutation; restore_version and the reference commands write
 * through the collaboration room instead.
 */

/** Which of an embedded work's parts show: one at a time, all in order, or the named ones. */
const embedShow = {
  show: z.enum(["one", "all"]).optional(),
  sections: z.array(z.string().trim().min(1).max(200)).max(60).optional(),
};
const calendarTime = {
  startAt: z.number().optional(),
  endAt: z.number().optional(),
  startLocal: z.string().optional(),
  endLocal: z.string().optional(),
  disambiguation: z.enum(["earlier", "later"]).optional(),
  /** True only when the request logs something that already happened. */
  alreadyHappened: z.boolean().optional(),
};

const emailRecipient = z.object({ address: z.string().trim().min(3).max(320), name: z.string().max(200).optional() });
const emailFields = {
  to: z.array(emailRecipient).max(200),
  cc: z.array(emailRecipient).max(200).optional(),
  bcc: z.array(emailRecipient).max(200).optional(),
  subject: z.string().max(500),
  bodyHtml: z.string().max(200_000),
  attachments: z.array(z.object({ workId: z.string().min(1), title: z.string().max(200) })).max(20).optional(),
};

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
/** What an artifact is for in a work, and what an update can change (docs/product/WORK.md). */
const PROPOSED_WORK = z.object({
  title: z.string().trim().min(1).max(120),
  goal: z.string().trim().min(1).max(400).optional(),
  artifactIds: z.array(z.string().trim().min(1).max(200)).max(24).default([]),
  dueDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dueTime: z.string().regex(TIME_OF_DAY).optional(),
  next: z.object({ text: z.string().trim().min(1).max(240), why: z.string().trim().min(1).max(240).optional() }).optional(),
});
export const WORK_ROLES = ["draft", "evidence", "criteria", "practice", "material"] as const;
const WORK_CHANGES = ["title", "goal", "message", "dueDay", "dueTime", "add", "remove", "next", "options", "decision"] as const;
const workStep = z.object({
  text: z.string().trim().min(1).max(240),
  why: z.string().trim().min(1).max(160).optional(),
  artifactId: z.string().max(200).optional(),
  region: z.string().max(240).optional(),
});

/** The destinations navigate_spectra opens: generated from the App Map. */
export const NAVIGATION_DESTINATIONS = FOLLOW_ROUTES;

type ApplicationCommand = { input: z.ZodType<Record<string, unknown>>; authority?: AiTargetClass };

const COMMANDS: Record<string, ApplicationCommand> = {
  navigate_spectra: {
    input: z.object({ destination: z.enum(NAVIGATION_DESTINATIONS), targetId: z.string().optional(), region: z.string().trim().min(1).max(400).optional(), highlight: z.string().trim().min(1).max(200).optional() }),
    authority: "navigation",
  },
  add_comment: {
    input: z.object({
      artifactId: z.string().min(1),
      body: z.string().trim().min(1).max(20_000),
      anchor: z.object({ regionId: z.string().trim().min(1).max(240), fallbackExcerpt: z.string().max(500).optional() }),
      parentCommentId: z.string().optional(),
    }),
    authority: "content",
  },
  manage_comment: {
    input: z
      .object({
        artifactId: z.string().trim().min(1).max(200),
        commentId: z.string().trim().min(1).max(200),
        action: z.enum(["resolve", "reopen", "edit", "delete"]),
        body: z.string().trim().min(1).max(20_000).optional(),
      })
      .refine((value) => value.action !== "edit" || Boolean(value.body), { message: "body is required to edit a comment." }),
    authority: "content",
  },
  read_devices: { input: z.object({}), authority: "navigation" },
  read_computer_names: { input: z.object({ path: z.string().trim().max(1000).default(""), query: z.string().trim().min(1).max(200).optional() }), authority: "navigation" },
  // The question is asked on the computer itself, by Bridge.
  bring_from_computer: {
    input: z.object({ paths: z.array(z.string().trim().min(1).max(1000)).min(1).max(20), folderId: z.string().trim().min(1).max(200).optional() }),
    authority: "content",
  },
  control_device: {
    input: z
      .object({
        action: z.enum(LOCAL_DEVICE_ACTIONS),
        grantId: z.string().trim().min(1).max(200).optional(),
        deviceId: z.string().trim().min(1).max(200).optional(),
        path: z.string().trim().min(1).max(1000).optional(),
      })
      .superRefine((value, ctx) => {
        if (value.action === "sync_path" && !value.path) ctx.addIssue({ code: "custom", path: ["path"], message: "path is required." });
        if (FOLDER_ACTIONS.has(value.action) && !value.grantId) ctx.addIssue({ code: "custom", path: ["grantId"], message: "A folder grant id is required." });
      }),
    authority: "navigation",
  },
  pair_device: { input: z.object({}), authority: "settings" },
  remove_device: { input: z.object({ deviceId: z.string().trim().min(1).max(200) }), authority: "settings" },
  change_folder_sync: {
    input: z
      .object({
        action: z.enum(["new_files", "link", "unlink", "sync_now"]),
        mountId: z.string().trim().min(1).max(200).optional(),
        workId: z.string().trim().min(1).max(200).optional(),
        newFiles: z.enum(["on", "off", "follow"]).optional(),
        twinMountId: z.string().trim().min(1).max(200).optional(),
      })
      .superRefine((value, ctx) => {
        if (value.action !== "sync_now" && !value.mountId) ctx.addIssue({ code: "custom", path: ["mountId"], message: "mountId is required." });
        if (value.action === "new_files" && !value.newFiles) ctx.addIssue({ code: "custom", path: ["newFiles"], message: "newFiles is required." });
        if (value.action === "link" && !value.twinMountId) ctx.addIssue({ code: "custom", path: ["twinMountId"], message: "twinMountId is required." });
      }),
    authority: "settings",
  },
  organize_library: {
    input: z
      .object({
        action: z.enum(["create_folder", "create_workspace", "rename", "move", "link"]),
        targetIds: z.array(z.string()).max(100).default([]),
        destinationId: z.string().optional(),
        name: z.string().trim().min(1).max(200).optional(),
      })
      .superRefine((value, ctx) => {
        const creates = value.action === "create_folder" || value.action === "create_workspace";
        if (creates && !value.name) ctx.addIssue({ code: "custom", path: ["name"], message: "A name is required." });
        if (!creates && value.targetIds.length === 0) ctx.addIssue({ code: "custom", path: ["targetIds"], message: "At least one target is required." });
        if ((value.action === "move" || value.action === "link") && !value.destinationId) ctx.addIssue({ code: "custom", path: ["destinationId"], message: "A destination is required." });
      }),
    authority: "tree",
  },
  look_at_works: {
    input: z
      .object({ action: z.enum(["list", "read", "open"]), workId: z.string().trim().min(1).max(200).optional(), finished: z.boolean().optional() })
      .refine((value) => value.action === "list" || value.workId, { message: "workId is required.", path: ["workId"] }),
    authority: "navigation",
  },
  change_works: {
    input: z
      .object({
        action: z.enum(["start", "update", "finish", "reopen", "delete", "take_chat"]),
        workId: z.string().trim().min(1).max(200).optional(),
        title: z.string().trim().min(1).max(120).optional(),
        goal: z.string().trim().min(1).max(400).optional(),
        message: z.string().trim().min(1).max(240).optional(),
        dueDay: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal("none")]).optional(),
        dueTime: z.union([z.string().regex(TIME_OF_DAY), z.literal("none")]).optional(),
        add: z.array(z.object({ artifactId: z.string().trim().min(1).max(200), role: z.enum(WORK_ROLES).optional() })).max(24).optional(),
        remove: z.array(z.string().trim().min(1).max(200)).max(24).optional(),
        next: workStep.optional(),
        options: z.array(workStep).max(4).optional(),
        decision: z.object({ text: z.string().trim().min(1).max(240), reason: z.string().trim().min(1).max(240).optional() }).optional(),
      })
      .superRefine((value, ctx) => {
        const starts = value.action === "start";
        if (starts && !value.title) ctx.addIssue({ code: "custom", path: ["title"], message: "title is required." });
        if (starts && value.dueDay === "none") ctx.addIssue({ code: "custom", path: ["dueDay"], message: "Leave dueDay out." });
        if (!starts && !value.workId) ctx.addIssue({ code: "custom", path: ["workId"], message: "workId is required." });
        if (value.action === "update" && !WORK_CHANGES.some((field) => value[field] !== undefined)) ctx.addIssue({ code: "custom", message: "Say what changes." });
      }),
    authority: "content",
  },
  propose: {
    input: z
      .object({
        action: z.enum(["offer", "accept", "decline"]),
        proposalId: z.string().trim().min(1).max(200).optional(),
        leaveOut: z.array(z.string().trim().min(1).max(200)).max(80).optional(),
        why: z.string().trim().min(1).max(160).optional(),
        make: z
          .array(z.object({ key: z.string().trim().min(1).max(40).optional(), kind: z.enum(["workspace", "folder"]), name: z.string().trim().min(1).max(80), color: z.string().max(20).optional(), into: z.string().trim().min(1).max(260).optional() }))
          .max(MAX_PLACES)
          .optional(),
        move: z.array(z.object({ ids: z.array(z.string().trim().min(1).max(200)).min(1).max(MAX_MOVES), into: z.string().trim().min(1).max(260).optional() })).max(20).optional(),
        rename: z.array(z.object({ id: z.string().trim().min(1).max(200), name: z.string().trim().min(1).max(120) })).max(MAX_RENAMES).optional(),
        work: PROPOSED_WORK.optional(),
        works: z.array(PROPOSED_WORK).max(MAX_WORKS).optional(),
      })
      .superRefine((value, ctx) => {
        if (value.action !== "offer" && !value.proposalId) ctx.addIssue({ code: "custom", path: ["proposalId"], message: "proposalId is required." });
        if (value.action === "offer" && !value.make?.length && !value.move?.length && !value.rename?.length && !value.work && !value.works?.length) ctx.addIssue({ code: "custom", message: "Say what it would do: make, move, rename or work." });
      }),
    authority: "content",
  },
  use_tray: {
    input: z
      .object({ action: z.enum(["add", "remove", "clear", "open"]), ids: z.array(z.string().trim().min(1).max(200)).max(100).default([]) })
      .refine((value) => value.action === "clear" || value.action === "open" || value.ids.length > 0, { message: "ids is required." }),
    authority: "navigation",
  },
  delete_library_items: { input: z.object({ targetIds: z.array(z.string()).min(1).max(100) }), authority: "tree_delete" },
  restore_library_items: { input: z.object({ targetIds: z.array(z.string()).min(1).max(100) }), authority: "tree" },
  pin_library_item: { input: z.object({ targetId: z.string().trim().min(1).max(200), pinned: z.boolean() }), authority: "tree" },
  manage_conversation: {
    input: z
      .object({
        threadId: z.string().trim().min(1).max(200),
        title: z.string().trim().min(1).max(200).optional(),
        pinned: z.boolean().optional(),
        archived: z.boolean().optional(),
        placeId: z.string().trim().min(1).max(200).optional(),
      })
      .refine((value) => value.title !== undefined || value.pinned !== undefined || value.archived !== undefined || value.placeId !== undefined, {
        message: "Say what changes: title, pinned, archived or placeId.",
      }),
    authority: "content",
  },
  save_version: {
    input: z.object({ artifactId: z.string().trim().min(1).max(200), name: z.string().trim().min(1).max(180) }),
    authority: "content",
  },
  // Restoring saves the current work as a version first, so it is undoable.
  restore_version: {
    input: z.object({ artifactId: z.string().trim().min(1).max(200), versionId: z.string().trim().min(1).max(200) }),
    authority: "content",
  },
  // Publishing serves a Code work's build to everyone who can open it.
  publish_code: {
    input: z.object({ artifactId: z.string().trim().min(1).max(200), action: z.enum(["publish", "unpublish"]) }),
    authority: "content",
  },
  // Embeds are the host work's content: changing or removing one is an edit.
  manage_embed: {
    input: z
      .object({
        artifactId: z.string().trim().min(1).max(200),
        embedId: z.string().trim().min(1).max(200),
        action: z.enum(["resize", "show", "follow_live", "pin", "recheck", "remove"]),
        mode: z.enum(["compact", "expanded"]).optional(),
        versionId: z.string().trim().min(1).max(200).optional(),
        ...embedShow,
      })
      .superRefine((value, ctx) => {
        if (value.action === "show" && !value.show && !value.sections?.length) ctx.addIssue({ code: "custom", path: ["show"], message: "show needs show (one or all) or sections." });
        if (value.action === "resize" && !value.mode) ctx.addIssue({ code: "custom", path: ["mode"], message: "resize needs a mode." });
        if (value.action === "pin" && !value.versionId) ctx.addIssue({ code: "custom", path: ["versionId"], message: "pin needs a version id." });
      }),
    authority: "content",
  },
  // A work shown in the reply is a live embed in this conversation; the work itself is untouched.
  show_work: {
    input: z.object({ artifactId: z.string().trim().min(1).max(200), size: z.enum(["compact", "expanded"]).optional(), ...embedShow }),
    authority: "content",
  },
  change_spectra_settings: { input: z.object({ patch: preferenceLayerValuesSchema }), authority: "settings" },
  change_sync_policy: {
    input: z.object({ targetIds: z.array(z.string()).min(1).max(100), patch: z.record(z.string(), z.unknown()) }),
    authority: "local_file",
  },
  change_sharing: {
    input: z
      .object({
        resourceType: z.enum(["workspace", "artifact", "agent"]),
        resourceId: z.string(),
        action: z.enum(["invite", "change_level", "revoke", "withdraw_invitation", "set_exception", "clear_exception", "create_public_link", "revoke_public_link"]),
        subjectId: z.string().optional(),
        invitationId: z.string().optional(),
        grantId: z.string().optional(),
        accountId: z.string().optional(),
        linkId: z.string().optional(),
        level: z.enum(["read", "modify"]).optional(),
        effect: z.enum(["deny", "restrict"]).optional(),
        expiresInDays: z.union([z.literal(7), z.literal(30)]).optional(),
      })
      .superRefine((value, ctx) => {
        if (value.action === "invite" && !value.subjectId) ctx.addIssue({ code: "custom", path: ["subjectId"], message: "An invitee account id is required." });
        if (value.action === "change_level" && (!value.invitationId || !value.level)) ctx.addIssue({ code: "custom", path: ["invitationId"], message: "An accepted invitation and new level are required." });
        if (value.action === "revoke" && !value.grantId) ctx.addIssue({ code: "custom", path: ["grantId"], message: "A grant id is required." });
        if (value.action === "withdraw_invitation" && !value.invitationId) ctx.addIssue({ code: "custom", path: ["invitationId"], message: "A pending invitation id is required." });
        if ((value.action === "set_exception" || value.action === "clear_exception") && !value.accountId) ctx.addIssue({ code: "custom", path: ["accountId"], message: "The member's account id is required." });
        if ((value.action === "set_exception" || value.action === "clear_exception") && value.resourceType === "workspace") ctx.addIssue({ code: "custom", path: ["resourceType"], message: "Exceptions are set on a single artifact, not a space." });
        if (value.action === "set_exception" && !value.effect) ctx.addIssue({ code: "custom", path: ["effect"], message: "An exception is deny or restrict." });
        if (value.action === "revoke_public_link" && !value.linkId) ctx.addIssue({ code: "custom", path: ["linkId"], message: "A public link id is required." });
      }),
    authority: "sharing",
  },
  // Answering an invitation someone sent the user: accepting adds what they shared to the Library.
  respond_share_invitation: {
    input: z.object({ invitationId: z.string().trim().min(1).max(200), response: z.enum(["accept", "decline"]) }),
    authority: "sharing",
  },
  // Checks run the agent's draft against its suite: they spend model tokens and record a run, nothing else.
  run_agent_checks: {
    input: z.object({ agentId: z.string().trim().min(1).max(200) }),
    authority: "content",
  },
  // One bench answer from the agent's draft or a release: it spends model tokens and keeps the answer, nothing else.
  run_agent_bench: {
    input: z.object({
      agentId: z.string().trim().min(1).max(200),
      prompt: z.string().trim().min(1).max(BENCH_LIMITS.prompt),
      target: z.enum(["draft", "release"]).optional(),
      releaseNumber: z.number().int().min(1).optional(),
    }).refine((value) => value.releaseNumber === undefined || value.target === "release", {
      path: ["releaseNumber"],
      message: "Only a release answer names a release.",
    }),
    authority: "content",
  },
  // A bench question kept as a test joins the agent's checks.
  save_agent_bench_case: {
    input: z.object({
      agentId: z.string().trim().min(1).max(200),
      caseId: z.string().trim().min(1).max(200).optional(),
      prompt: z.string().trim().min(1).max(BENCH_LIMITS.prompt),
      mustInclude: z.array(z.string().trim().min(1).max(BENCH_LIMITS.checkValue)).max(BENCH_LIMITS.checks),
      mustNotInclude: z.array(z.string().trim().min(1).max(BENCH_LIMITS.checkValue)).max(BENCH_LIMITS.checks),
      rubric: z.string().trim().max(BENCH_LIMITS.rubric).optional(),
      required: z.boolean().optional(),
    }).refine((value) => value.mustInclude.length + value.mustNotInclude.length > 0 || Boolean(value.rubric), {
      path: ["mustInclude"],
      message: "Say what a good answer must or must not do.",
    }),
    authority: "content",
  },
  remove_agent_bench_case: {
    input: z.object({ agentId: z.string().trim().min(1).max(200), caseId: z.string().trim().min(1).max(200) }),
    authority: "content",
  },
  // Compiling drafts skills, routing and notes on a compiler job: it spends model tokens and changes no draft.
  compile_agent: {
    input: z.object({ agentId: z.string().trim().min(1).max(200) }),
    authority: "content",
  },
  // A release decides which version of an agent people reach; a private one reaches only the owner.
  release_agent: {
    input: z
      .object({
        agentId: z.string().trim().min(1).max(200),
        action: z.enum(["release_private", "publish", "promote", "rollback", "suspend"]),
        releaseId: z.string().trim().min(1).max(200).optional(),
        releaseNotes: z.string().trim().max(4_000).optional(),
      })
      .superRefine((value, ctx) => {
        const managed = value.action === "promote" || value.action === "rollback" || value.action === "suspend";
        if (managed && !value.releaseId) ctx.addIssue({ code: "custom", path: ["releaseId"], message: "A release id is required." });
        if (!managed && value.releaseId) ctx.addIssue({ code: "custom", path: ["releaseId"], message: "A new release is made from the current draft." });
      }),
    authority: "sharing",
  },
  trigger_managebac_sync: {
    input: z.object({
      purpose: z.enum(AI_SYNC_PURPOSES as [AiSyncPurpose, ...AiSyncPurpose[]]),
      force: z.boolean().optional(),
      // past_tasks only: bring back one class's older tasks due between these dates (YYYY-MM-DD).
      classId: z.string().min(1).max(200).optional(),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }),
    authority: "managebac_sync",
  },
  select_managebac_classes: {
    input: z.object({
      recordIds: z.array(z.string().min(1)).max(100),
      expectedRevision: z.number().int().min(0).optional(),
      retention: z.enum(["keep_in_spectra", "archive_projection"]).optional(),
    }),
    authority: "managebac_selection",
  },
  set_school_sync_mode: {
    input: z.object({
      kind: z.enum(SCHOOL_SYNC_KINDS),
      // null clears a class's own choice so it follows the kind's mode again.
      mode: z.enum(SCHOOL_SYNC_MODES).nullable(),
      providerClassId: z.string().trim().min(1).max(200).optional(),
    }).refine((value) => value.mode !== null || value.providerClassId, { message: "Only a class's own choice can be cleared." }),
    authority: "managebac_selection",
  },
  manage_class_workspaces: {
    input: z.object({
      action: z.enum(["create", "release"]),
      recordIds: z.array(z.string().min(1)).min(1).max(100),
      retention: z.enum(["keep_in_spectra", "archive_projection"]).optional(),
    }),
    authority: "managebac_selection",
  },
  // A class resource from the shelf, copied into the Library; a retry reuses the copy already made.
  import_managebac_resource: {
    input: z.object({ sourceRecordId: z.string().trim().min(1).max(200), refresh: z.boolean().optional() }),
    authority: "managebac_resource_import",
  },
  insert_reference: {
    input: z.object({ hostWorkId: z.string(), targetWorkId: z.string(), label: z.string().max(160).optional(), after: z.string().max(200).optional(), before: z.string().max(200).optional(), at: z.enum(["start", "end"]).optional(), ...embedShow }),
    authority: "content",
  },
  // Calendar writes go through the same revision-checked gesture path as a drag.
  schedule_calendar_task: {
    input: z.object({
      taskItemId: z.string().optional(),
      planArtifactId: z.string().optional(),
      planTaskId: z.string().optional(),
      ...calendarTime,
      timezone: z.string(),
      idempotencyKey: z.string().min(8).max(240).optional(),
    }),
  },
  create_calendar_personal_event: {
    input: z.object({
      /** A plain to-do on the Tasks list instead of an event. */
      kind: z.enum(["personal_event", "task"]).optional(),
      title: z.string().min(1).max(500),
      ...calendarTime,
      timezone: z.string(),
      notes: z.string().max(20_000).optional(),
      allDay: z.boolean().optional(),
      linkedArtifactIds: z.array(z.string()).max(24).optional(),
      copiedFrom: z.object({ app: z.string().min(1).max(60), id: z.string().min(1).max(300) }).optional(),
      alsoAtLocal: z.array(z.object({ startLocal: z.string(), endLocal: z.string().optional() })).max(200).optional(),
    }),
  },
  move_calendar_block: {
    input: z.object({ itemId: z.string(), ...calendarTime, timezone: z.string().optional(), expectedRevision: z.number() }),
  },
  resize_calendar_block: {
    input: z.object({
      itemId: z.string(),
      endAt: z.number().optional(),
      endLocal: z.string().optional(),
      timezone: z.string().optional(),
      disambiguation: z.enum(["earlier", "later"]).optional(),
      expectedRevision: z.number(),
    }),
  },
  // Finishing or removing an item is the user's own reversible calendar work.
  complete_calendar_block: { input: z.object({ itemId: z.string().min(1), expectedRevision: z.number() }), authority: "content" },
  remove_calendar_event: { input: z.object({ itemId: z.string().min(1), andFollowing: z.boolean().optional() }), authority: "content" },
  // An email written for the person waits in Mail's Drafts; sending always asks (external_send).
  draft_email: { input: z.object(emailFields), authority: "content" },
  send_email: { input: z.object({ ...emailFields, sendAt: z.number().optional() }), authority: "content" },
};

export const APPLICATION_COMMAND_NAMES = Object.keys(COMMANDS);

/** Calendar commands also arrive under their older planner names. */
export function normalizeApplicationCommand(command: string) {
  return normalizeCalendarCommand(command) ?? command;
}

export function isApplicationCommand(command: string) {
  return Object.hasOwn(COMMANDS, normalizeApplicationCommand(command));
}

/**
 * Parse one command's arguments at the server boundary. Model-friendly
 * aliases are normalised before Zod strips unknown fields: the settings schema
 * accepts only persisted preference sections, so normalising after the parse
 * would turn a valid request into an empty write.
 */
export function parseApplicationCommand(command: string, args: Record<string, unknown>) {
  const name = normalizeApplicationCommand(command);
  const spec = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!spec) throw new Error(`APP_COMMAND_NOT_REGISTERED:${command}`);
  const normalized =
    name === "change_spectra_settings"
      ? { ...args, patch: normalizeAiPreferencePatch(args.patch) }
      : normalizeCalendarCommand(name)
        ? normalizeCalendarTimeInput(args)
        : args;
  return { command: name, args: spec.input.parse(normalized), authority: spec.authority };
}
