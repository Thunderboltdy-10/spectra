import "server-only";
import type { Id } from "../../convex/_generated/dataModel";
import type { QueueMaterializationArgs, CloudMaterializationArgs } from "../../convex/replicaMaterialization";
import type { NativeMaterializationCandidate, QueuedNativeMaterialization } from "../features/spectra/lenses/native-materialization-options";
import { convexQuery, storeArtifactContent } from "./convex-server";
import { createCollaborationGatewayBridgeClient } from "../../scripts/collaboration-gateway-bridge-client.mjs";
import { getConvexUrl } from "./env";
import type { EffectiveSyncPolicy } from "../../shared/sync-policy";

/** Native bytes still advance in Spectra when desktop writeback is disabled. */
export async function writableNativeReplica<T extends { kind: string; state: string; mountId?: Id<"bridgeMounts"> }>(workId: Id<"spectraArtifacts">, replicas: readonly T[]) {
  // The newest present copy: with one folder synced on two computers, an older
  // copy may not have caught up yet.
  const local = replicas
    .filter(replica => replica.kind === "local" && replica.state !== "unavailable")
    .sort((left, right) => ((right as { updatedAt?: number }).updatedAt ?? 0) - ((left as { updatedAt?: number }).updatedAt ?? 0))[0];
  if (!local) return undefined;
  const policy = await convexQuery<{ itemId: Id<"spectraArtifacts">; mountId?: Id<"bridgeMounts"> }, EffectiveSyncPolicy>(
    "syncPolicy:effective", { itemId: workId, ...(local.mountId ? { mountId: local.mountId } : {}) });
  return policy.protectedOriginal || policy.contentDirection === "bidirectional" || policy.contentDirection === "spectra-to-local" ? local : undefined;
}

/**
 * Spectra's copy already holds everything but the file on the computer is an
 * older version of it (saving to files was off, or the computer was away):
 * queues the copy Spectra has. Null when the file is in step or can't be written.
 */
export async function queueBehindFile(
  workId: Id<"spectraArtifacts">,
  replicas: readonly { _id: string; kind: string; state: string; contentHash?: string; mountId?: Id<"bridgeMounts"> }[],
  truth: { payloadRef: string; hash: string; revision: string },
  projection: { content: unknown; hash: string; fidelityMap: unknown },
): Promise<QueuedNativeMaterialization | null> {
  const local = await writableNativeReplica(workId, replicas);
  if (!local || local.state !== "behind" || local.contentHash === truth.hash) return null;
  try {
    return await queueHumanNativeMaterialization({
      workId, payloadRef: truth.payloadRef, contentHash: truth.hash, baseRevision: truth.revision,
      projectionContent: projection.content, projectionContentHash: projection.hash, fidelityMap: projection.fidelityMap,
      regionIds: [], partNames: [], localReplicaId: local._id as Id<"workReplicas">,
    });
  } catch (error) {
    if (error instanceof Error && /LOCAL_REPLICA_UNAVAILABLE|MATERIALIZATION_BASE_STALE|NATIVE_WRITES_DISABLED/.test(error.message)) return null;
    throw error;
  }
}

/** Keep the signed envelope bounded using the existing immutable content
 * lifecycle. No replica or canonical write occurs while retaining these bodies. */
export async function retainNativeCandidate(candidate: NativeMaterializationCandidate): Promise<NativeMaterializationCandidate> {
  if (candidate.destination === "none") return candidate;
  const args = candidate.destination === "bridge" ? candidate.queue : candidate.cloud;
  const projectionContent = args.projectionContent === undefined ? undefined
    : await storeArtifactContent(args.workId, args.projectionContent);
  if (candidate.destination === "cloud") return { destination: "cloud", cloud: { ...candidate.cloud, projectionContent } };
  const baseContent = candidate.queue.baseContent === undefined ? undefined
    : await storeArtifactContent(args.workId, candidate.queue.baseContent);
  return { destination: "bridge", queue: { ...candidate.queue, projectionContent,
    ...(baseContent === undefined ? {} : { baseContent }) } };
}

async function commitHuman(candidate: Exclude<NativeMaterializationCandidate, { destination: "none" }>) {
  candidate = structuredClone(candidate);
  const workId = candidate.destination === "bridge" ? candidate.queue.workId : candidate.cloud.workId;
  // Derived from the authenticated Clerk/worker session, never a route body.
  const { accountId } = await convexQuery<{ workId: Id<"spectraArtifacts"> }, { accountId: Id<"accounts"> }>(
    "nativeMaterialization:head", { workId });
  const retained = await retainNativeCandidate(candidate);
  const bridge = createCollaborationGatewayBridgeClient({ convexUrl: getConvexUrl(),
    bridgeKey: process.env.SPECTRA_COLLAB_BRIDGE_KEY! });
  return bridge("materializeNative", { artifactId: workId, accountId, partitionKey: "root", candidate: retained });
}

export async function queueHumanNativeMaterialization(args: QueueMaterializationArgs): Promise<QueuedNativeMaterialization> {
  return commitHuman({ destination: "bridge", queue: args });
}

export async function commitHumanCloudMaterialization(args: CloudMaterializationArgs): Promise<{ state: string }> {
  return commitHuman({ destination: "cloud", cloud: args });
}
