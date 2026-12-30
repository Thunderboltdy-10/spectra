import "server-only";

import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { getConvexUrl } from "@/lib/env";

/*
 * The app's side of convex/cloudGateway.ts: every read or write of connector
 * state from a sync is one signed exchange. The key is derived from
 * SPECTRA_COLLAB_BRIDGE_KEY for this purpose only, so it can't sign anything
 * the collaboration bridge or the scheduler accepts.
 */

export type GatewayOperation = "context" | "connection" | "commit" | "seed" | "token" | "changes" | "channel" | "refreshLease" | "calendar" | "mail" | "payload" | "signIn" | "place" | "github" | "model";

const exchange = makeFunctionReference<"action">("cloudGateway:exchange");
/** Convex caps a function's arguments; past this the work is too large to sync. */
const MAX_PAYLOAD_BYTES = 7_500_000;

let client: ConvexHttpClient | undefined;

function gatewayKey() {
  const base = process.env.SPECTRA_COLLAB_BRIDGE_KEY?.trim();
  if (!base || base.length < 32) throw new Error("CONNECTOR_UNCONFIGURED: Configure SPECTRA_COLLAB_BRIDGE_KEY.");
  return createHmac("sha256", base).update("spectra-connector-gateway:v1").digest("base64url");
}

export async function connectorGateway<T = unknown>(operation: GatewayOperation, payload: Record<string, unknown>): Promise<T> {
  const payloadJson = JSON.stringify(payload);
  if (Buffer.byteLength(payloadJson) > MAX_PAYLOAD_BYTES) throw new Error("WORK_TOO_LARGE");
  const timestamp = Date.now();
  const nonce = randomBytes(24).toString("base64url");
  const digest = createHash("sha256").update(payloadJson).digest("base64url");
  const signature = createHmac("sha256", gatewayKey()).update([operation, timestamp, nonce, digest].join("|")).digest("base64url");
  client ??= new ConvexHttpClient(getConvexUrl(), { logger: false });
  return (await client.action(exchange, { operation, payloadJson, timestamp, nonce, signature })) as T;
}
