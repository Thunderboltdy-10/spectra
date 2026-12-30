import * as z from "zod";
import { QUESTION_KINDS } from "../../../../shared/questions";
import { runItemRecordSchema } from "@/features/spectra/actions/protocol/run-item";
import { SPECTRA_PROTOCOL_VERSIONS } from "@/features/spectra/migrations/protocol";

export const resultCardActionSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    targetType: z.enum(["artifact", "thread", "run", "workspace"]).optional(),
    targetId: z.string().optional(),
  })
  .strict();

export const resultCardStreamViewSchema = z
  .object({
    id: z.string(),
    runId: z.string(),
    status: z.enum([
      "queued",
      "running",
      "awaiting_confirmation",
      "awaiting_resolution",
      "completed",
      "failed",
      "cancelled",
    ]),
    title: z.string(),
    summary: z.string().optional(),
    variant: z.enum(["status", "artifact", "thread", "operation", "error"]),
    actions: z.array(resultCardActionSchema).default([]),
    provenance: z
      .object({
        artifactIds: z.array(z.string()).optional(),
        artifactTitles: z.array(z.string()).optional(),
        artifactTypes: z.array(z.string()).optional(),
        createdIds: z.array(z.string()).optional(),
        regions: z.array(z.object({ artifactId: z.string(), regionId: z.string() })).optional(),
        threadId: z.string().optional(),
        workspaceId: z.string().optional(),
        workspaceTitle: z.string().optional(),
        attachmentNames: z.array(z.string()).optional(),
        agentId: z.string().optional(),
        agentVersionId: z.string().optional(),
        agentTitle: z.string().optional(),
        agentRoutingReason: z.string().optional(),
        agentRoutingSource: z
          .enum(["automatic", "continued", "explicit"])
          .optional(),
      })
      .optional(),
    updatedAt: z.number(),
  })
  .strict();

const affectedSchema = z.object({ type: z.string(), id: z.string() }).strict();

export const harnessInputOptionSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    description: z.string().optional(),
    /** The option is a thing in Spectra, shown as that thing. */
    item: z.object({ type: z.string(), id: z.string() }).strict().optional(),
    /** One version of several, in Markdown. */
    body: z.string().optional(),
  })
  .strict();

/** One part of a question (shared/questions.ts), as the run sent it. */
export const questionPartSchema = z
  .object({
    id: z.string(),
    kind: z.enum(QUESTION_KINDS),
    prompt: z.string(),
    options: z.array(harnessInputOptionSchema).optional(),
    several: z.boolean().optional(),
    about: z.string().optional(),
    time: z.boolean().optional(),
    minutes: z.number().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().optional(),
    unit: z.string().optional(),
    start: z.number().optional(),
  })
  .strict();

/** What was said to one part of it. */
const partAnswerSchema = z
  .object({
    id: z.string(),
    keys: z.array(z.string()).optional(),
    items: z.array(z.object({ type: z.string(), id: z.string(), title: z.string(), region: z.string().optional(), words: z.string().optional() }).strict()).optional(),
    text: z.string().optional(),
    day: z.string().optional(),
    time: z.string().optional(),
    amount: z.number().optional(),
  })
  .strict();

/** A question or approval the run is waiting on, in plain words. */
export const harnessInputSchema = z
  .object({
    kind: z.enum(["question", "approval"]),
    toolCallId: z.string(),
    executionId: z.string(),
    question: z.string(),
    options: z.array(harnessInputOptionSchema).optional(),
    parts: z.array(questionPartSchema).optional(),
    allowText: z.boolean().optional(),
    /** "Allow Library changes in this thread", when that can be said once for all of them. */
    alwaysAllowLabel: z.string().optional(),
  })
  .strict();

export const harnessArtifactTouchSchema = z
  .object({
    id: z.string(),
    type: z.string(),
    title: z.string(),
    action: z.enum(["created", "edited", "referenced"]),
    change: z.string().optional(),
    /** The first region an edit changed, so opening the work lands on it. */
    region: z.string().max(200).optional(),
  })
  .strict();

/** Who writes a reply, and where that changed (shared/model-switch.ts). */
const answererSchema = z.object({ maker: z.enum(["spectra", "claude", "codex"]), model: z.string().optional(), name: z.string(), level: z.string().optional() }).strict();
const moveSchema = z
  .object({ from: answererSchema, to: answererSchema, why: z.enum(["chosen", "limit", "back", "away"]), reason: z.string().optional(), until: z.number().optional(), at: z.number() })
  .strict();

export const spectraStreamEventSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("run_created"),
      runId: z.string(),
      card: resultCardStreamViewSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("thread_ready"),
      runId: z.string(),
      threadId: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal("text_delta"),
      runId: z.string(),
      content: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal("text_replace"),
      runId: z.string(),
      content: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal("status"),
      runId: z.string(),
      message: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal("progress"),
      runId: z.string(),
      title: z.string(),
      detail: z.string().optional(),
      activity: z.enum([
        "plan",
        "retrieve",
        "inspect",
        "create",
        "edit",
        "verify",
        "approval",
        "other",
      ]),
      operationIndex: z.number().int().nonnegative().optional(),
      artifactType: z.string().optional(),
      regionHint: z.string().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("agent_routed"),
      runId: z.string(),
      agentId: z.string(),
      agentVersionId: z.string().optional(),
      title: z.string(),
      confidence: z.number().min(0).max(1),
      reason: z.string(),
      source: z.enum(["automatic", "continued", "explicit"]),
      reversible: z.literal(true),
    })
    .strict(),
  z
    .object({
      type: z.literal("operation_preview"),
      runId: z.string(),
      operationId: z.string(),
      operationType: z.string(),
      preview: z
        .object({
          action: z.enum([
            "create",
            "update",
            "archive",
            "link",
            "place",
            "remove",
            "workspace",
          ]),
          title: z.string(),
          blueprintKey: z.string().optional(),
          targetId: z.string().optional(),
          pendingArtifactId: z.string().optional(),
        })
        .optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("artifact_patch"),
      runId: z.string(),
      operationId: z.string(),
      artifactId: z.string(),
      patch: z.record(z.string(), z.unknown()),
    })
    .strict(),
  z
    .object({
      type: z.literal("stopped"),
      runId: z.string(),
      partial: z.boolean(),
    })
    .strict(),
  z.object({ type: z.literal("interrupted"), runId: z.string() }).strict(),
  z
    .object({ type: z.literal("approval_accepted"), runId: z.string() })
    .strict(),
  z
    .object({ type: z.literal("approval_rejected"), runId: z.string() })
    .strict(),
  z
    .object({
      type: z.literal("choice_selected"),
      runId: z.string(),
      choiceTitle: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal("operation_commit"),
      runId: z.string(),
      operationId: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal("operation_result"),
      runId: z.string(),
      operationId: z.string(),
      affected: z.array(affectedSchema),
    })
    .strict(),
  z
    .object({
      type: z.literal("confirmation_required"),
      runId: z.string(),
      reasons: z.array(z.string()),
      card: resultCardStreamViewSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("result_card"),
      runId: z.string(),
      card: resultCardStreamViewSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("deferred_action"),
      runId: z.string(),
      executeAfter: z.literal("generation"),
      action: resultCardActionSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("ui_event"),
      runId: z.string(),
      key: z.string(),
      payload: z.record(z.string(), z.unknown()).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("step"),
      runId: z.string(),
      id: z.string(),
      label: z.string(),
      status: z.enum(["running", "done", "error"]),
      durationMs: z.number().optional(),
      /** The artifact a running step works in. */
      work: z.string().optional(),
      /** What it does, for Spectra's cursor to press as it happens (app-map/hand-places.ts). */
      hand: z
        .object({
          command: z.string(),
          target: z.string().optional(),
          to: z.string().optional(),
          way: z.string().optional(),
          setting: z.string().optional(),
          choice: z.string().optional(),
          name: z.string().optional(),
          kind: z.string().optional(),
          at: z.string().optional(),
          until: z.string().optional(),
        })
        .optional(),
      /** Why, in a few words, shown on hover ("Codex stopped responding"). */
      detail: z.string().max(200).optional(),
      /** Something ran by itself: what `ran:one` finds it by, so the line opens (convex/ran.ts). */
      ran: z.string().max(200).optional(),
      /** Lines a write added and removed. */
      added: z.number().optional(),
      removed: z.number().optional(),
    })
    .strict(),
  z
    // The end of what a command on the person's computer printed; all of it stays there.
    .object({ type: z.literal("step_output"), runId: z.string(), id: z.string(), output: z.string() })
    .strict(),
  z
    .object({
      type: z.literal("reasoning_delta"),
      runId: z.string(),
      /** One stretch of reasoning: one part of the trace. */
      id: z.string(),
      content: z.string(),
      /** The stretch has ended. */
      done: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      /** Runs from before reasoning was shown; nothing writes these now. */
      type: z.literal("caption"),
      runId: z.string(),
      text: z.string(),
      detail: z.string().optional(),
      final: z.boolean(),
      stepIds: z.array(z.string()),
    })
    .strict(),
  z
    .object({
      type: z.literal("input_required"),
      runId: z.string(),
      input: harnessInputSchema,
      card: resultCardStreamViewSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("input_answered"),
      runId: z.string(),
      toolCallId: z.string(),
      /** One line: "Allowed", "Not allowed", or the chosen answer. */
      label: z.string(),
      /** What was asked, for a view that never held the question open. */
      asked: harnessInputSchema.pick({ kind: true, question: true, parts: true }).optional(),
      said: z.array(partAnswerSchema).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("artifact_touched"),
      runId: z.string(),
      artifact: harnessArtifactTouchSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("todos"),
      runId: z.string(),
      todos: z.array(
        z.object({ content: z.string(), status: z.enum(["pending", "in_progress", "completed"]) }).strict(),
      ),
    })
    .strict(),
  z
    // What the run has read that its reply may cite, so far.
    .object({
      type: z.literal("sources"),
      runId: z.string(),
      sources: z.array(
        z.union([
          z.object({ id: z.string(), title: z.string(), workId: z.string() }).strict(),
          z.object({ id: z.string(), title: z.string(), url: z.string() }).strict(),
        ]),
      ).max(60),
    })
    .strict(),
  z
    .object({
      type: z.literal("widget"),
      runId: z.string(),
      id: z.string(),
      title: z.string(),
      html: z.string(),
      file: z.unknown().optional(),
    })
    .strict(),
  z
    // Who the conversation is with: at the start when it is an agent, then at each hand-off.
    .object({
      type: z.literal("agent"),
      runId: z.string(),
      agentId: z.string(),
      title: z.string(),
      start: z.literal(true).optional(),
      callId: z.string().optional(),
      reason: z.string().optional(),
    })
    .strict(),
  z
    // Who answers: once as the run begins, and wherever that changes.
    .object({ type: z.literal("answering"), runId: z.string(), by: answererSchema, move: moveSchema.optional() })
    .strict(),
  z
    // A visual or program while it is written. Live only, never in the durable log.
    .object({
      type: z.literal("visual_draft"),
      runId: z.string(),
      id: z.string(),
      withdrawn: z.literal(true).optional(),
      kind: z.enum(["widget", "code", "work"]).optional(),
      workType: z.string().optional(),
      title: z.string().optional(),
      workId: z.string().optional(),
      path: z.string().optional(),
      from: z.number().optional(),
      text: z.string().optional(),
      whole: z.literal(true).optional(),
    })
    .strict(),
  z
    .object({ type: z.literal("compacted"), runId: z.string() })
    .strict(),
  z
    // The message joined a working run; it reads it at its next turn.
    .object({ type: z.literal("steer_queued"), runId: z.string(), threadId: z.string().optional() })
    .strict(),
  z
    .object({ type: z.literal("thread_title"), runId: z.string(), title: z.string(), threadId: z.string().optional() })
    .strict(),
  z
    .object({
      type: z.literal("final"),
      runId: z.string(),
      summary: z.string(),
      card: resultCardStreamViewSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("error"),
      runId: z.string().optional(),
      message: z.string(),
      /** A typed failure the UI acts on, e.g. AI_AGENT_UNAVAILABLE. */
      code: z.string().optional(),
      card: resultCardStreamViewSchema.optional(),
    })
    .strict(),
]);

export type ResultCardStreamView = z.infer<typeof resultCardStreamViewSchema>;
export type HarnessInputView = z.infer<typeof harnessInputSchema>;
export type HarnessArtifactTouchView = z.infer<typeof harnessArtifactTouchSchema>;
export type SpectraStreamEvent = z.infer<typeof spectraStreamEventSchema>;

export function parseSpectraStreamEvent(value: unknown) {
  const record = z.record(z.string(), z.unknown()).parse(value);
  const hasEnvelope = "protocolVersion" in record || "runItem" in record;
  if (!hasEnvelope) return spectraStreamEventSchema.parse(record);

  const envelope = z
    .object({
      protocolVersion: z.literal(SPECTRA_PROTOCOL_VERSIONS.runItems),
      runItem: runItemRecordSchema,
    })
    .passthrough()
    .parse(record);
  const {
    protocolVersion: _protocolVersion,
    runItem: _runItem,
    ...legacyEvent
  } = envelope;
  const event = spectraStreamEventSchema.parse(legacyEvent);
  if (
    "runId" in event &&
    event.runId &&
    event.runId !== envelope.runItem.runId
  ) {
    throw new Error("Run item envelope does not match the stream event run.");
  }
  return event;
}
