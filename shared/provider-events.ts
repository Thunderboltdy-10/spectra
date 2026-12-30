/*
 * One change pipeline for every provider (docs/workspace/03-connections.md,
 * "One change pipeline for every provider"). Shared by the events Worker on
 * Cloudflare, which checks and gathers pings, and Convex, which takes one
 * call per gathered batch. Web Crypto only, so both runtimes run it as is.
 *
 *   ping → verify (here) → gather per connection (Durable Object) → one signed
 *   batch → Convex lists what changed
 */

export type EventProvider = "google" | "microsoft" | "notion";
export type EventAbility = "files" | "calendar" | "mail" | "tasks";

/** One change worth telling Convex about, after the Worker checked it. */
export type ProviderEvent = {
  provider: EventProvider;
  /** The Durable Object that gathers it: a connection id, or `notion:<workspace>`. */
  key: string;
  ability: EventAbility;
  /** What changed, for de-duplication inside the window: a drive, a page, a calendar. */
  resource: string;
  connectionId?: string;
  channelId?: string;
  /** Notion's page event, as Convex's `applyNotionEvent` takes it. */
  notion?: { type: string; pageId: string; parentId?: string; workspaceId: string; authors: Array<{ id: string; type: string }> };
  /** A Graph subscription said it was removed, missed pings, or needs authorising again. */
  lifecycle?: "reauthorizationRequired" | "subscriptionRemoved" | "missed";
};

export type EventBatch = { events: ProviderEvent[]; pings: number; sentAt: number };
/** Convex's answer: Notion bots whose edits are our own, so the Worker drops them for an hour. */
export type BatchAnswer = { ok: true; ignoreAuthors?: Record<string, string[]> };

/** How long a Durable Object gathers after the first ping (03): files 5 s, mail and calendars 10 s. */
export function gatherWindowMs(ability: EventAbility) {
  return ability === "files" ? 5_000 : 10_000;
}

/** Events in one window that say the same thing become one. Later ones win, so a lifecycle note isn't lost. */
export function dedupeEvents(events: readonly ProviderEvent[]) {
  const seen = new Map<string, ProviderEvent>();
  for (const event of events) {
    const id = `${event.provider}|${event.ability}|${event.resource}|${event.notion?.type ?? ""}|${event.lifecycle ?? ""}`;
    seen.set(id, event);
  }
  return [...seen.values()];
}

/** Drops Notion events whose every author is one of the connection's own bots (Spectra's edits coming back). */
export function dropEchoes(events: readonly ProviderEvent[], ignoreAuthors: readonly string[]) {
  if (!ignoreAuthors.length) return [...events];
  const ours = new Set(ignoreAuthors);
  return events.filter((event) => {
    const authors = event.notion?.authors ?? [];
    return !(authors.length > 0 && authors.every((author) => author.type === "bot" && ours.has(author.id)));
  });
}

// ---------------------------------------------------------------- signing

const encoder = new TextEncoder();

async function hmac(secret: string, message: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

function hex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64url(bytes: Uint8Array) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Compares without leaking where two strings first differ. */
export function sameText(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

/**
 * The secret a channel carries back on every ping (Drive's channel token,
 * Graph's clientState): the connection id and a signature over it. Nothing is
 * stored; the Worker checks it with the events key alone.
 */
export async function channelToken(eventsKey: string, provider: EventProvider, connectionId: string) {
  const signature = base64url(await hmac(eventsKey, `channel:${provider}:${connectionId}`)).slice(0, 32);
  return `${connectionId}.${signature}`;
}

/** The connection a channel token names, or null when it wasn't made with this key. */
export async function readChannelToken(eventsKey: string, provider: EventProvider, token: string | null | undefined) {
  if (!token || token.length > 256) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const connectionId = token.slice(0, dot);
  if (!/^[a-z0-9]{8,64}$/i.test(connectionId)) return null;
  return sameText(token, await channelToken(eventsKey, provider, connectionId)) ? connectionId : null;
}

/** A batch's signature header: `sha256=<hex HMAC of the body>`. */
export async function signBatch(eventsKey: string, body: string) {
  return `sha256=${hex(await hmac(eventsKey, `batch:${body}`))}`;
}

export async function verifyBatch(eventsKey: string, body: string, header: string | null) {
  if (!header) return false;
  return sameText(header, await signBatch(eventsKey, body));
}

/** Notion signs the raw body with the subscription's verification token. */
export async function notionSignature(verificationToken: string, body: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(verificationToken), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `sha256=${hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body))))}`;
}

// ---------------------------------------------------------------- reading pings

const NOTION_PAGE_EVENTS = new Set(["page.content_updated", "page.properties_updated", "page.created", "page.deleted", "page.undeleted"]);

/** A Notion webhook body as events (one per page event; anything else is dropped). */
export function notionEvents(body: unknown): ProviderEvent[] {
  const event = body as { type?: unknown; workspace_id?: unknown; entity?: { id?: unknown; type?: unknown }; authors?: unknown; data?: { parent?: { id?: unknown; type?: unknown } } };
  const type = typeof event?.type === "string" ? event.type : "";
  if (!NOTION_PAGE_EVENTS.has(type) || event.entity?.type !== "page" || typeof event.entity.id !== "string") return [];
  const workspaceId = typeof event.workspace_id === "string" ? event.workspace_id : "";
  if (!workspaceId) return [];
  const authors = (Array.isArray(event.authors) ? event.authors : [])
    .slice(0, 20)
    .map((author) => author as { id?: unknown; type?: unknown })
    .filter((author): author is { id: string; type: string } => typeof author.id === "string" && typeof author.type === "string")
    .map((author) => ({ id: author.id, type: author.type }));
  const parent = event.data?.parent;
  const parentId = parent?.type === "page" && typeof parent.id === "string" ? parent.id : undefined;
  const pageId = event.entity.id;
  return [{
    provider: "notion", key: `notion:${workspaceId}`, ability: "files", resource: pageId,
    notion: { type, pageId, ...(parentId ? { parentId } : {}), workspaceId, authors },
  }];
}

/** A Drive or Calendar push: Drive has one channel per connection, Calendar one per calendar. The state "sync" is only the hello after watching. */
export function googleEvent(headers: { channelId: string | null; state: string | null; uri?: string | null }, connectionId: string): ProviderEvent | null {
  if (!headers.channelId || headers.state === "sync") return null;
  const calendar = /\/calendar\/v3\/calendars\/([^/?]+)\/events/.exec(headers.uri ?? "")?.[1];
  if (calendar) {
    let id = calendar;
    try {
      id = decodeURIComponent(calendar);
    } catch {
      // As it came: Convex goes by the channel.
    }
    return { provider: "google", key: connectionId, ability: "calendar", resource: id.slice(0, 300), connectionId, channelId: headers.channelId };
  }
  return { provider: "google", key: connectionId, ability: "files", resource: "drive", connectionId, channelId: headers.channelId };
}

type GraphNotification = { subscriptionId?: unknown; clientState?: unknown; resource?: unknown; lifecycleEvent?: unknown };

/** Which ability a Graph resource path belongs to. */
export function graphAbility(resource: string): EventAbility {
  if (/\/(events|calendars?)\b/i.test(resource)) return "calendar";
  if (/\/(messages|mailFolders)\b/i.test(resource)) return "mail";
  if (/\/todo\//i.test(resource)) return "tasks";
  return "files";
}

/**
 * Graph's change and lifecycle notifications, each checked by its
 * clientState. Notifications that don't carry a valid one are dropped.
 */
export async function graphEvents(eventsKey: string, body: unknown): Promise<ProviderEvent[]> {
  const value = (body as { value?: unknown })?.value;
  if (!Array.isArray(value)) return [];
  const events: ProviderEvent[] = [];
  for (const raw of value.slice(0, 100) as GraphNotification[]) {
    const connectionId = await readChannelToken(eventsKey, "microsoft", typeof raw.clientState === "string" ? raw.clientState : null);
    if (!connectionId) continue;
    const resource = typeof raw.resource === "string" ? raw.resource.slice(0, 300) : "drive";
    const lifecycle = raw.lifecycleEvent;
    events.push({
      provider: "microsoft", key: connectionId, connectionId, ability: graphAbility(resource),
      resource, ...(typeof raw.subscriptionId === "string" ? { channelId: raw.subscriptionId } : {}),
      ...(lifecycle === "reauthorizationRequired" || lifecycle === "subscriptionRemoved" || lifecycle === "missed" ? { lifecycle } : {}),
    });
  }
  return events;
}

/** A batch as Convex reads it: anything malformed is left out rather than failing the rest. */
export function parseBatch(raw: string): EventBatch | null {
  try {
    const value = JSON.parse(raw) as Partial<EventBatch>;
    if (!Array.isArray(value.events) || typeof value.pings !== "number") return null;
    const events = value.events.slice(0, 500).filter((event): event is ProviderEvent =>
      !!event && typeof event === "object" &&
      (event.provider === "google" || event.provider === "microsoft" || event.provider === "notion") &&
      (event.ability === "files" || event.ability === "calendar" || event.ability === "mail" || event.ability === "tasks") &&
      typeof event.key === "string" && typeof event.resource === "string");
    return { events, pings: Math.max(0, Math.min(1_000_000, Math.floor(value.pings))), sentAt: Number(value.sentAt) || 0 };
  } catch {
    return null;
  }
}
