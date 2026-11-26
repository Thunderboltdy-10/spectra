import type { Id } from "../../../../convex/_generated/dataModel";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { sha256Payload } from "./docx-lens";
import { NATIVE_MEDIA_TYPES } from "../../../../shared/native-formats";

export const nativeMediaTypes: Record<string, string> = { ...NATIVE_MEDIA_TYPES };

export type NativePayloadTruth = {
  url: string | null;
  bytes: number;
  hash: string;
  mediaType: string;
  payloadRef: string;
  replicaId: string;
  replicaKind: "cloud" | "local";
  nativeObservationId?: Id<"syncOperations">;
  nativeReadback?: boolean;
  revision: string;
  baseRevision?: string;
  state: string;
  nativeFormat: string;
  fidelityMap?: unknown;
  projectionBasePayloadRef?: string;
  projectionBaseRevision?: string;
  projectionBaseContent?: unknown;
  projectionBaseContentHash?: string;
  projectionBaseTextIndex?: string;
  projectionBaseFidelityMap?: unknown;
  compatibilityProfile: "strict-native" | "enhanced" | "spectra-native";
};

/*
 * Verified bytes by their hash. One document with thirty pictures asks for its
 * whole package thirty times in a second; it is brought from storage once.
 * Who may read it is still asked of Convex on every request (the query that
 * hands out the address), and the hash names the bytes, so a kept copy can
 * never be another revision. Callers get their own copy to change.
 */
const KEPT_PAYLOAD_BYTES = 96_000_000;
const KEPT_PAYLOAD_MS = 5 * 60_000;
const keptPayloads = new Map<string, { bytes: Promise<Uint8Array>; size: number; at: number }>();

async function verifiedBytes(truth: { url: string | null; bytes: number; hash: string }) {
  const now = Date.now();
  for (const [hash, kept] of keptPayloads) if (now - kept.at > KEPT_PAYLOAD_MS) keptPayloads.delete(hash);
  const kept = keptPayloads.get(truth.hash);
  if (kept && kept.size === truth.bytes) {
    keptPayloads.delete(truth.hash);
    keptPayloads.set(truth.hash, { ...kept, at: now });
    return (await kept.bytes).slice();
  }
  const bytes = (async () => {
    const response = await fetch(truth.url!, { cache: "no-store" });
    if (!response.ok) throw new Error("NATIVE_PAYLOAD_FETCH_FAILED");
    const payload = new Uint8Array(await response.arrayBuffer());
    if (payload.byteLength !== truth.bytes || (await sha256Payload(payload)) !== truth.hash)
      throw new Error("NATIVE_PAYLOAD_VERIFICATION_FAILED");
    return payload;
  })();
  keptPayloads.set(truth.hash, { bytes, size: truth.bytes, at: now });
  bytes.catch(() => keptPayloads.delete(truth.hash));
  let total = 0;
  for (const entry of keptPayloads.values()) total += entry.size;
  for (const [hash, entry] of keptPayloads) {
    if (total <= KEPT_PAYLOAD_BYTES) break;
    total -= entry.size;
    keptPayloads.delete(hash);
  }
  return (await bytes).slice();
}

export async function fetchVerifiedNativePayload(
  workId: Id<"spectraArtifacts">,
  prefer: "cloud" | "local-latest" = "cloud",
) {
  const truth = await convexQuery<
    { workId: Id<"spectraArtifacts">; prefer: typeof prefer },
    NativePayloadTruth | null
  >("replicas:payloadForWork", { workId, prefer });
  if (!truth?.url) throw new Error("NATIVE_PAYLOAD_UNAVAILABLE");
  return { truth, payload: await verifiedBytes(truth) };
}

export async function fetchVerifiedNativePayloadByHash(
  hash: string,
  workId?: Id<"spectraArtifacts">,
) {
  const truth = await convexQuery<
    { hash: string; workId?: Id<"spectraArtifacts"> },
    { url: string | null; bytes: number; mediaType: string; hash: string } | null
  >("payloads:get", { hash, ...(workId ? { workId } : {}) });
  if (!truth?.url) throw new Error("NATIVE_PAYLOAD_UNAVAILABLE");
  return { truth, payload: await verifiedBytes(truth) };
}

export async function fetchStoredNativeBase(
  workId: Id<"spectraArtifacts">,
  truth: NativePayloadTruth,
  fallback: Uint8Array,
) {
  const hash = truth.projectionBaseRevision ?? truth.baseRevision;
  if (!hash) throw new Error("EXTERNAL_NATIVE_BASE_UNAVAILABLE");
  if (await sha256Payload(fallback) === hash) return fallback;
  return (await fetchVerifiedNativePayloadByHash(hash, workId)).payload;
}

export async function uploadNativePayload(
  workId: Id<"spectraArtifacts">,
  payload: Uint8Array,
  hash: string,
  nativeFormat: string,
  /** A payload that is not the format itself (a OneNote change set). */
  mediaTypeOverride?: string,
) {
  const mediaType = mediaTypeOverride ?? nativeMediaTypes[nativeFormat] ?? "application/octet-stream";
  const uploadUrl = await convexMutation<{ workId: Id<"spectraArtifacts"> }, string>(
    "payloads:issueUpload",
    { workId },
  );
  const response = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": mediaType },
    body: Buffer.from(payload),
  });
  const stored = (await response.json().catch(() => null)) as
    | { storageId?: string }
    | null;
  if (!response.ok || !stored?.storageId)
    throw new Error("NATIVE_PAYLOAD_UPLOAD_FAILED");
  return convexMutation<
    {
      hash: string;
      workId: Id<"spectraArtifacts">;
      storageId: Id<"_storage">;
      bytes: number;
      mediaType: string;
    },
    { payloadRef: string; deduplicated: boolean }
  >("payloads:put", {
    workId,
    hash,
    storageId: stored.storageId as Id<"_storage">,
    bytes: payload.byteLength,
    mediaType,
  });
}

/** Legacy Library imports kept their exact original but lacked a native replica.
 * Adopt a separate verified copy into the existing payload/replica lifecycle. */
export async function ensureImportedNativePayload(workId: Id<"spectraArtifacts">) {
  const existing = await convexQuery("replicas:payloadForWork",{workId,prefer:"cloud"});
  if (existing) return;
  const original = await convexQuery<{artifactId:Id<"spectraArtifacts">},{url:string|null;hash:string;bytes:number;nativeFormat:string;content:unknown}|null>("artifactImports:nativeOriginal",{artifactId:workId});
  if (!original?.url) return;
  const response = await fetch(original.url,{cache:"no-store"});
  if (!response.ok) throw new Error("NATIVE_PAYLOAD_FETCH_FAILED");
  const payload = new Uint8Array(await response.arrayBuffer());
  if (payload.byteLength !== original.bytes || await sha256Payload(payload) !== original.hash) throw new Error("NATIVE_PAYLOAD_VERIFICATION_FAILED");
  const stored = await uploadNativePayload(workId,payload,original.hash,original.nativeFormat);
  await convexMutation("replicas:attachPortablePayload",{workId,payloadRef:stored.payloadRef,contentHash:original.hash,nativeFormat:original.nativeFormat,projectionBaseContent:original.content});
}
