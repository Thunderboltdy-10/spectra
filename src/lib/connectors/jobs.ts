import "server-only";

import { openTokens, type TokenEnvelope } from "./crypto";
import { revokeNotionToken } from "./notion/api";
import { syncNotionLink } from "./notion/sync";

/*
 * What convex/cloudSync.ts `send` can ask for, signed: sync one link, scan a
 * Google connection's changes, renew its push channel, or revoke a token after
 * a disconnect. Each answers a state or throws a coded error the binding row
 * understands (parked, dropped, rate limited, retried).
 */

export type ConnectorJob =
  | { kind: "binding"; bindingId: string; generation: number; provider?: string }
  | { kind: "changes"; connectionId: string }
  | { kind: "channel"; connectionId: string }
  | { kind: "revoke"; provider: "notion" | "google"; accountId: string; token: TokenEnvelope; channelId?: string; channelResourceId?: string };

export function parseJob(raw: string): ConnectorJob | null {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (value.kind === "binding" && typeof value.bindingId === "string" && typeof value.generation === "number")
      return value as ConnectorJob;
    if ((value.kind === "changes" || value.kind === "channel") && typeof value.connectionId === "string") return value as ConnectorJob;
    if (value.kind === "revoke" && (value.provider === "notion" || value.provider === "google") && typeof value.accountId === "string" &&
        value.token && typeof value.token === "object")
      return value as ConnectorJob;
    return null;
  } catch {
    return null;
  }
}

type Google = typeof import("./google/jobs");
const google = (): Promise<Google> => import("./google/jobs");

export async function runJob(job: ConnectorJob): Promise<{ state: string }> {
  switch (job.kind) {
    case "binding": {
      let provider = job.provider;
      if (!provider) {
        // A job queued before Convex named the provider in it.
        const { connectorGateway } = await import("./gateway");
        const context = await connectorGateway<{ binding: { provider: string } } | null>("context", { bindingId: job.bindingId });
        if (!context) throw new Error("BINDING_NOT_FOUND");
        provider = context.binding.provider;
      }
      if (provider === "notion") return syncNotionLink(job);
      return (await google()).syncGoogleLink(job);
    }
    case "changes":
      return (await google()).scanGoogleChanges(job.connectionId);
    case "channel":
      return (await google()).renewGoogleChannel(job.connectionId);
    case "revoke": {
      let tokens;
      try {
        tokens = openTokens(job.token, job.accountId, job.provider);
      } catch {
        return { state: "unreadable" };
      }
      if (job.provider === "notion") await revokeNotionToken(tokens.accessToken);
      else await (await google()).revokeGoogle(tokens, job.channelId, job.channelResourceId);
      return { state: "revoked" };
    }
  }
}
