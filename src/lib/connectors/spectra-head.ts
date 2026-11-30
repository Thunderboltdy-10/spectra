import "server-only";

import { createHash } from "node:crypto";
import * as Y from "yjs";
import { createCollaborationGatewayBridgeClient } from "../../../scripts/collaboration-gateway-bridge-client.mjs";
import { applyStoredRoomUpdates } from "../../../scripts/collaboration-room-state.mjs";
import { artifactProjection } from "../../../scripts/collaboration-artifact-projection.mjs";
import { stateVectorHash } from "../../../scripts/collaboration-canonical-room.mjs";
import { contentDependencies } from "../../../shared/durable-dependencies.mjs";
import { boundedRegionClaims } from "../../../shared/region-claim-policy";
import { isDurableContentRef } from "../../../shared/durable-content";
import { planNativeArtifactYjsMutation } from "@/features/spectra/work/models/yjs/native-artifact-model";
import { getConvexUrl } from "@/lib/env";
import { readDeviceHead } from "./device-head";

/*
 * Spectra's side of a sync: the work as it is right now, and the change that
 * makes it what the merge decided. A work with a live room is read by
 * replaying the room (the stored row may be behind it) and changed by one
 * Yjs update, committed through convex/cloudGateway.ts with the room's
 * sequence as a fence. A work nobody has opened yet has no room and is
 * changed directly. Mirrors prepareCanonicalAiUpdate, as a human edit.
 */

export type SyncContext = {
  binding: {
    _id: string; kind: string; provider: string; externalId: string; externalUrl?: string; externalTitle?: string;
    remoteVersion?: string; pushedVersion?: string; baseHash?: string; pull: boolean; push: boolean;
    /** Only an open's version check: read the content only when the remote's version moved. */
    check?: boolean;
    /** Deleted at the source: read it one last time into Spectra, write nothing back. */
    final?: boolean;
    /** Restored in Spectra: take it out of the source's trash first. */
    untrash?: boolean;
    generation: number; sentGeneration?: number; accountId: string; baseUrl: string | null;
  };
  connection: { _id: string; provider: string; externalId: string; botId?: string; state: string;
    token: { ciphertext: string; nonce: string; authTag: string; keyVersion: number }; accountId: string };
  work: { _id: string; blueprintKey: string; status: string; title: string; summary?: string; tags: string[];
    ownerAccountId: string; schemaVersion: number; updatedAt: number; content?: unknown;
    /** Kept on a computer through Bridge (the default): its words are there, not here. */
    storageHome?: "device"; storageStoreId?: string; storageSeeded?: boolean };
  room: { _id: string; nextSequence: number; policyVersion: number } | null;
};

export type LiveValue = { title: string; summary?: string; tags: string[]; content: Record<string, unknown> };

type StoredRoom = { roomId: string; nextSequence: number; liveStateVectorHash?: string };
type Bridge = (operation: string, payload: Record<string, unknown>) => Promise<unknown>;

export type SpectraHead = {
  value: LiveValue;
  /** Builds the commit's `change` for a new value, or undefined when it changes nothing. */
  change: (next: LiveValue) => Promise<Record<string, unknown> | undefined>;
  dispose: () => void;
};

const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("base64url");
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

let bridge: Bridge | undefined;
const bridgeClient = () =>
  (bridge ??= createCollaborationGatewayBridgeClient({
    convexUrl: getConvexUrl(),
    bridgeKey: process.env.SPECTRA_COLLAB_BRIDGE_KEY!,
  }) as Bridge);

export async function readSpectraHead(context: SyncContext): Promise<SpectraHead> {
  const { work, room } = context;
  const typeKey = work.blueprintKey;
  const actor = { kind: "human" as const, accountId: context.binding.accountId, clientId: `cloud:${context.binding._id}` };
  if (work.storageHome === "device") return readDeviceHead(context);

  if (!room) {
    if (isDurableContentRef(work.content))
      throw new Error("WORK_TOO_LARGE: Open this work once in Spectra, then sync again.");
    const value: LiveValue = { title: work.title, summary: work.summary, tags: work.tags, content: record(work.content) };
    return {
      value,
      dispose: () => undefined,
      change: async (next) => {
        if (JSON.stringify(next) === JSON.stringify(value)) return undefined;
        return { kind: "direct", expectedUpdatedAt: work.updatedAt, title: next.title, summary: next.summary, tags: next.tags, content: next.content };
      },
    };
  }

  const scope = { artifactId: work._id, accountId: context.binding.accountId, partitionKey: "root", policyVersion: room.policyVersion };
  const stored = (await bridgeClient()("load", scope)) as StoredRoom | null;
  if (!stored || stored.roomId !== room._id || stored.nextSequence !== room.nextSequence) throw new Error("CONNECTOR_HEAD_STALE");
  const scratch = applyStoredRoomUpdates(Y, stored) as Y.Doc;
  if (stored.liveStateVectorHash && stateVectorHash(scratch) !== stored.liveStateVectorHash) {
    scratch.destroy();
    throw new Error("CONNECTOR_HEAD_STALE");
  }
  let beforeJson = artifactProjection(scratch, work.schemaVersion) as string | null;
  if (!beforeJson) {
    if (room.nextSequence > 1 || work.content == null || isDurableContentRef(work.content)) {
      scratch.destroy();
      throw new Error("CONNECTOR_HEAD_UNAVAILABLE");
    }
    beforeJson = JSON.stringify({ title: work.title, summary: work.summary, tags: work.tags, content: work.content,
      typeKey, schemaVersion: work.schemaVersion });
  }
  const before = JSON.parse(beforeJson) as LiveValue & { typeKey: string; schemaVersion: number };
  if (isDurableContentRef(before.content)) {
    scratch.destroy();
    throw new Error("WORK_TOO_LARGE");
  }

  async function storedProjection(json: string) {
    if (Buffer.byteLength(json) <= 256 * 1024) return json;
    const value = JSON.parse(json) as Record<string, unknown>;
    const bytes = Buffer.from(json);
    const hex = createHash("sha256").update(bytes).digest("hex");
    const payload = (await bridgeClient()("storeDurablePayload", { ...scope, kind: "projection", digest: hex,
      mediaType: "application/vnd.spectra.projection+json", bytesBase64: bytes.toString("base64"),
      dependencies: contentDependencies(value.content) })) as { payloadRef: string; dependencies: unknown };
    return JSON.stringify({ ...value, content: { spectraContentRef: { version: 1, artifactId: work._id,
      payloadRef: payload.payloadRef, digest: hex, byteLength: bytes.length, path: "content", dependencies: payload.dependencies } } });
  }

  return {
    value: { title: before.title, summary: before.summary, tags: before.tags ?? [], content: record(before.content) },
    dispose: () => scratch.destroy(),
    change: async (next) => {
      const baseStateVectorHash = stateVectorHash(scratch);
      const vector = Y.encodeStateVector(scratch);
      const plan = planNativeArtifactYjsMutation(scratch, typeKey as never, { ...before, ...next }, actor);
      if (!plan.regions.length) return undefined;
      scratch.transact(plan.apply, { kind: "cloud-connector", bindingId: context.binding._id });
      const update = Y.encodeStateAsUpdate(scratch, vector);
      if (update.byteLength <= 2) return undefined;
      // Past this the update would need a durable payload; a single sync this large is refused instead.
      if (update.byteLength > 760 * 1024) throw new Error("WORK_TOO_LARGE: This change is too large to sync at once.");
      const afterJson = artifactProjection(scratch, work.schemaVersion) as string | null;
      if (!afterJson) throw new Error("CONNECTOR_PROJECTION_INVALID");
      return {
        kind: "room",
        roomId: room._id,
        nextSequence: room.nextSequence,
        policyVersion: room.policyVersion,
        beforeJson: await storedProjection(beforeJson!),
        afterJson: await storedProjection(afterJson),
        baseStateVectorHash,
        stateVectorHash: stateVectorHash(scratch),
        update: Buffer.from(update).toString("base64"),
        regionIds: boundedRegionClaims(plan.regions).map((region: { regionId: string }) => region.regionId),
        projectionDigest: digest(afterJson),
      };
    },
  };
}
