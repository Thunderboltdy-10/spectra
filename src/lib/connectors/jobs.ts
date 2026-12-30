import "server-only";

import { openTokens, type TokenEnvelope } from "./crypto";
import { revokeNotionToken } from "./notion/api";
import { syncNotionLink } from "./notion/sync";

/*
 * What convex/cloudSync.ts `send` can ask for, signed: sync one link, scan a
 * Google connection's changes, renew its push channel, find where an older
 * OneDrive folder is in its drive, go on bringing a synced folder in, or revoke a token after a disconnect. Each answers a state or throws a coded error the binding row
 * understands (parked, dropped, rate limited, retried).
 */

export type ConnectorJob =
  | { kind: "binding"; bindingId: string; generation: number; provider?: string }
  | { kind: "changes"; connectionId: string; provider?: string }
  | { kind: "channel"; connectionId: string; provider?: string }
  | { kind: "calendarWatch"; connectionId: string; provider?: string }
  | { kind: "calendar"; connectionId: string; provider?: string; layerId?: string }
  | { kind: "taskDone"; connectionId: string; provider?: string; itemId: string; listId: string; taskId: string; done: boolean }
  | { kind: "mailSend"; envelopeId: string; connectionId: string; provider?: string }
  | { kind: "mailStore"; connectionId: string; provider?: string; round?: number; older?: number }
  | { kind: "place"; sourceMountId: string; connectionId: string; itemId: string; provider: "microsoft" }
  | { kind: "walk"; sourceMountId: string; connectionId: string; provider: "microsoft" | "google"; clerkId: string }
  | { kind: "revoke"; provider: "notion" | "google" | "microsoft"; accountId: string; token: TokenEnvelope; channelId?: string; channelResourceId?: string };

const PROVIDERS = new Set(["notion", "google", "microsoft"]);

export function parseJob(raw: string): ConnectorJob | null {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (value.kind === "binding" && typeof value.bindingId === "string" && typeof value.generation === "number")
      return value as ConnectorJob;
    if ((value.kind === "changes" || value.kind === "channel" || value.kind === "calendar" || value.kind === "calendarWatch" || value.kind === "mailStore") && typeof value.connectionId === "string") return value as ConnectorJob;
    if (value.kind === "mailSend" && typeof value.envelopeId === "string" && typeof value.connectionId === "string") return value as ConnectorJob;
    if (value.kind === "taskDone" && typeof value.connectionId === "string" && typeof value.listId === "string" &&
        typeof value.taskId === "string" && typeof value.done === "boolean")
      return value as ConnectorJob;
    if (value.kind === "place" && value.provider === "microsoft" && typeof value.sourceMountId === "string" &&
        typeof value.connectionId === "string" && typeof value.itemId === "string")
      return value as ConnectorJob;
    if (value.kind === "walk" && (value.provider === "microsoft" || value.provider === "google") && typeof value.sourceMountId === "string" &&
        typeof value.connectionId === "string" && typeof value.clerkId === "string")
      return value as ConnectorJob;
    if (value.kind === "revoke" && PROVIDERS.has(String(value.provider)) && typeof value.accountId === "string" &&
        value.token && typeof value.token === "object")
      return value as ConnectorJob;
    return null;
  } catch {
    return null;
  }
}

type Google = typeof import("./google/jobs");
const google = (): Promise<Google> => import("./google/jobs");
type Microsoft = typeof import("./microsoft/jobs");
const microsoft = (): Promise<Microsoft> => import("./microsoft/jobs");

export async function runJob(job: ConnectorJob): Promise<{ state: string; messageId?: string }> {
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
      if (provider === "microsoft") return (await microsoft()).syncMicrosoftLink(job);
      return (await google()).syncGoogleLink(job);
    }
    case "changes":
      // Jobs queued before Convex named the provider were Google's: only Google scanned then.
      if (job.provider === "microsoft") return (await microsoft()).scanMicrosoftChanges(job.connectionId);
      return (await google()).scanGoogleChanges(job.connectionId);
    case "channel": {
      // Calendars first: an account may have them on and its files off.
      await (await import("./calendar")).watchCalendars(job.connectionId).catch((error) =>
        console.warn("[connectors] calendars not watched", error instanceof Error ? error.message.slice(0, 200) : "FAILED"));
      if (job.provider === "microsoft") return (await microsoft()).renewMicrosoftChannel(job.connectionId);
      return (await google()).renewGoogleChannel(job.connectionId);
    }
    case "calendarWatch":
      return (await import("./calendar")).watchCalendars(job.connectionId);
    case "calendar":
      return (await import("./calendar")).syncCalendars(job.connectionId, job.layerId);
    case "mailSend":
      return (await import("./mail")).sendQueuedEmail(job.envelopeId);
    case "mailStore":
      return (await import("./mail-store")).keepMail(job.connectionId, job.round ?? 0, job.older);
    case "taskDone":
      return (await import("./calendar")).setOutsideTaskDone(job.connectionId, job.listId, job.taskId, job.done);
    case "place":
      return (await microsoft()).placeMicrosoftFolder(job);
    case "walk":
      return (await import("./walk-job")).walkFolderJob(job);
    case "revoke": {
      let tokens;
      try {
        tokens = openTokens(job.token, job.accountId, job.provider);
      } catch {
        return { state: "unreadable" };
      }
      if (job.provider === "notion") await revokeNotionToken(tokens.accessToken);
      else if (job.provider === "microsoft") await (await microsoft()).revokeMicrosoft(tokens, job.channelId);
      else await (await google()).revokeGoogle(tokens, job.channelId, job.channelResourceId);
      return { state: "revoked" };
    }
  }
}
