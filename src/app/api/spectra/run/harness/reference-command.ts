import { createHash } from "node:crypto";
import { applyAiArtifactMutation } from "@/features/spectra/ai/yjs-artifact-operation";
import { insertOperationReference, NOT_A_HOST, type OperationReference } from "@/features/spectra/operations/reference-content";
import { resolveShown, withEmbedShown, withEmbedSize, type EmbedShow } from "../../../../../../shared/embed-sections";
import { TEXT_HOLDS_EMBEDS } from "../../../../../../shared/text-embeds";
import { embedCapabilitiesFor } from "@/features/spectra/capabilities";
import { throwIfAborted } from "./abort";
import { mutate, query } from "./io";

/** Types used where they sit: a visualisation run, a quiz answered. */
const USABLE: ReadonlySet<string> = new Set(
  (["code", "quiz", "flashcard_deck", "presentation", "planner_task", "timetable", "sheets", "document", "whiteboard", "agent"] as const).filter(
    (type) => embedCapabilitiesFor(type, "interact").length > 0,
  ),
);

type ReferenceReceipt = { embedId: string; operationId: string; versionId: string; phase: "canonical_write" };

export async function executeReferenceInsertion(input: {
  actorClerkId: string; runId: string; executionId: string; operationId: string;
  hostWorkId: string; targetWorkId: string; label?: string; after?: string; before?: string; at?: "start" | "end"; show?: EmbedShow; sections?: string[]; chart?: string; range?: string;
  item?: string; field?: string; slide?: string; x?: number; y?: number; width?: number; height?: number; signal?: AbortSignal;
}) {
  throwIfAborted(input.signal);
  const host = await query<{ actorClerkId: string; artifactId: string }, { blueprintKey: string; compatibilityProfile?: string }>(
    "spectraArtifacts:get", { actorClerkId: input.actorClerkId, artifactId: input.hostWorkId });
  if (!["document", "whiteboard", "presentation"].includes(host.blueprintKey) && !TEXT_HOLDS_EMBEDS.has(host.blueprintKey)) throw new Error(NOT_A_HOST);
  if (host.compatibilityProfile === "strict-native")
    throw new Error("An Office file holds only what Office can, so artifacts can't be embedded in it.");
  const target = await query<{ actorClerkId: string; artifactId: string }, { title: string; blueprintKey: string; schemaVersion?: number; content?: unknown; storageHome?: string }>(
    "spectraArtifacts:get", { actorClerkId: input.actorClerkId, artifactId: input.targetWorkId });
  const shown = resolveShown(target.blueprintKey, target.content, input, target.storageHome);
  const containerRegionId = `reference:${createHash("sha256").update(input.operationId).digest("hex").slice(0, 32)}`;
  const sourceAnchor = { workId: input.targetWorkId, workType: target.blueprintKey, kind: "work:root",
    path: ["work", "root"], stableIds: { workId: input.targetWorkId }, schemaVersion: target.schemaVersion ?? 1 };
  // Presentation labels are not part of placement identity: a source title can
  // change between persistence and receipt reconciliation.
  const placement = { containerType: "artifact", containerId: input.hostWorkId, containerRegionId,
    sourceArtifactId: input.targetWorkId, mode: "compact", interaction: USABLE.has(target.blueprintKey) ? "interact" : "read", versionPolicy: "live",
    contextPolicy: "summary", placementOperationId: input.operationId,
    displayPreferences: withEmbedSize(shown
      ? withEmbedShown({ sourceWorkType: target.blueprintKey, anchorKind: "work:root", sourceAnchor }, shown)
      : { sourceWorkType: target.blueprintKey, anchorKind: "work:root", sourceAnchor }, input) };
  throwIfAborted(input.signal);
  const created = await mutate<typeof placement, { embedId: string }>("artifactEmbeds:create", placement);
  const readReceipt = () => query<{ embedId: string; placementOperationId: string }, ReferenceReceipt | null>(
    "artifactEmbeds:getPlacementReceipt", { embedId: created.embedId, placementOperationId: input.operationId });
  const existing = await readReceipt();
  if (existing) return { ok: true, status: "canonical_write", receipt: existing, replayed: true,
    hostWorkId: input.hostWorkId, targetWorkId: input.targetWorkId };
  const reference: OperationReference = { ...placement, embedId: created.embedId, state: "ready",
    // Not the source's own name: people who can't open it read the host too.
    ...(input.label?.trim() ? { label: input.label.trim() } : {}) };
  throwIfAborted(input.signal);
  await applyAiArtifactMutation({
    artifactId: input.hostWorkId, runId: input.runId, executionId: input.executionId, operationId: input.operationId,
    signal: input.signal, operations: [host.blueprintKey === "document" ? "document.insert.reference" : "app.reference.insert"],
    beforeCommit: async () => { throwIfAborted(input.signal); }, receipt: "placement",
    resolveDesired: (current) => ({ ...current, content: insertOperationReference(host.blueprintKey, current.content, reference, { after: input.after, before: input.before, at: input.at, item: input.item, field: input.field, slide: input.slide, x: input.x, y: input.y }) }),
  });
  // The existing change-group writer confirms placements in the transaction
  // that stores the immutable version. A room ack alone is insufficient.
  for (let attempt = 0; attempt < 8; attempt++) {
    const receipt = await readReceipt();
    if (receipt) return { ok: true, status: "canonical_write", receipt, replayed: false,
      hostWorkId: input.hostWorkId, targetWorkId: input.targetWorkId };
    throwIfAborted(input.signal);
    if (attempt < 7) await new Promise<void>((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("REFERENCE_RECEIPT_PENDING: The live edit was sent, but its saved version is not acknowledged yet. Reconcile this operation before reporting completion.");
}
