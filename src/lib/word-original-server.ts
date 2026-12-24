import "server-only";

import { createHash } from "node:crypto";
import * as Y from "yjs";
import type { Id } from "../../convex/_generated/dataModel";
import { createCollaborationGatewayBridgeClient } from "../../scripts/collaboration-gateway-bridge-client.mjs";
import { applyStoredRoomUpdates } from "../../scripts/collaboration-room-state.mjs";
import { createDurablePayloadManifest } from "../../scripts/collaboration-durable-capacity.mjs";
import { readNativeArtifactYjsDocument, takeWordProjection } from "@/features/spectra/work/models/yjs/native-artifact-model";
import { boundedRegionClaims } from "../../shared/region-claim-policy";
import { convexQuery } from "./convex-server";
import { getConvexUrl } from "./env";
import { storeCommitContent } from "./native-reconciliation-server";

const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("base64url");

export type LiveRoom = {
  artifactId: string;
  accountId: string;
  policyVersion: number;
  partitionKey: "root";
  roomId: string;
  schemaVersion: number;
  nextSequence: number;
};

/** Where a work's live document stands, or null before anyone has written in it. */
export const liveRoomOf = (artifactId: Id<"spectraArtifacts">) =>
  convexQuery<{ artifactId: Id<"spectraArtifacts"> }, LiveRoom | null>("artifactContent:liveRoom", { artifactId });

/**
 * Ties a live document to the Word file just written from it, as one edit of
 * it, so whoever has it open keeps typing where they were. The file holds the
 * words as they stood at `room`: "moved" when more have been written since.
 */
export async function tieLiveDocumentToWord(room: LiveRoom, content: unknown, fileHash: string) {
  const { artifactId, accountId, policyVersion, partitionKey, roomId, schemaVersion, nextSequence } = room;
  const context = { artifactId, accountId, policyVersion, partitionKey };
  const bridge = createCollaborationGatewayBridgeClient({ convexUrl: getConvexUrl(), bridgeKey: process.env.SPECTRA_COLLAB_BRIDGE_KEY! });
  const stored = await bridge("load", context);
  if (!stored || stored.roomId !== roomId || stored.nextSequence !== nextSequence) return { state: "moved" as const };
  const document = applyStoredRoomUpdates(Y, stored);
  try {
    if (!readNativeArtifactYjsDocument(document, "document")) return { state: "unread" as const };
    const baseStateVectorHash = digest(Y.encodeStateVector(document));
    const before = Y.encodeStateVector(document);
    const clientId = `word-original:${artifactId}`;
    const regions = takeWordProjection(document, content, { kind: "human", accountId, clientId });
    const after = readNativeArtifactYjsDocument(document, "document")!;
    const projection = { ...after, typeKey: "document", schemaVersion };
    const update = Y.encodeStateAsUpdate(document, before);
    let body: Record<string, unknown> = { update: Buffer.from(update).toString("base64") };
    if (update.byteLength > 600 * 1024) {
      const updateDigest = createHash("sha256").update(update).digest("hex");
      const uploaded = await bridge("storeDurablePayload", { ...context, kind: "yjs-update", digest: updateDigest,
        mediaType: "application/vnd.spectra.yjs-update", bytesBase64: Buffer.from(update).toString("base64") });
      body = { update: "", payloadRef: uploaded.payloadRef, payloadDigest: updateDigest, byteLength: update.byteLength,
        payloadManifest: createDurablePayloadManifest({ kind: "yjs-update", bytes: update, payloadRef: uploaded.payloadRef,
          mediaType: "application/vnd.spectra.yjs-update" }) };
    }
    await bridge("append", { ...context, ...body, actorKind: "human", clientId,
      idempotencyKey: `word-original:${fileHash}:${nextSequence}`, expectedRoomId: roomId, expectedNextSequence: nextSequence,
      baseStateVectorHash, stateVectorHash: digest(Y.encodeStateVector(document)),
      regionIds: boundedRegionClaims(regions).map((region) => region.regionId),
      projectionJson: JSON.stringify({ ...projection, content: await storeCommitContent(after.content, context, bridge) }),
      projectionHash: digest(JSON.stringify(projection)) });
    return { state: "tied" as const, content: after.content };
  } catch (error) {
    if (/COLLABORATION_BASE_STATE_STALE|COLLABORATION_REPLAY_GENERATION_CHANGED/.test(String(error))) return { state: "moved" as const };
    throw error;
  } finally {
    document.destroy();
  }
}
