/*
 * Spectra's events Worker (docs/workspace/03-connections.md, "One change
 * pipeline for every provider"). Every provider's push lands here, never in
 * Convex directly:
 *
 *   POST /google     Drive's and Calendar's channel pings (X-Goog-Channel-* headers)
 *   POST /microsoft  Graph's change and lifecycle notifications, and its validation handshake
 *   POST /notion     Notion's signed webhooks
 *   POST /test       a correctly signed fake event per provider (LOCAL=1 only; /dev's "Send a test event")
 *   GET  /health
 *
 * Each ping is checked here, then handed to the Durable Object of its
 * connection, which gathers for a few seconds and sends Convex one signed
 * batch. Repeats inside the window cost Convex nothing.
 */

import { DurableObject } from "cloudflare:workers";
import {
  channelToken, dedupeEvents, dropEchoes, gatherWindowMs, googleEvent, graphEvents, notionEvents, notionSignature,
  readChannelToken, sameText, signBatch, type BatchAnswer, type ProviderEvent,
} from "../../../shared/provider-events";

export type Env = {
  GATHERER: DurableObjectNamespace<Gatherer>;
  EVENTS_KEY?: string;
  NOTION_WEBHOOK_VERIFICATION_TOKEN?: string;
  CONVEX_SITE_URL: string;
  LOCAL: string;
};

const MAX_BODY = 200_000;
/** Bot ids Convex named as our own are trusted for an hour, as 03 says of channel rows. */
const ECHO_TTL_MS = 3_600_000;
/** A batch Convex didn't take is tried again this much later, at most this many times. */
const RETRY_MS = 30_000;
const RETRIES = 5;

type Held = { events: ProviderEvent[]; pings: number; tries: number; ignore?: { authors: string[]; until: number };
  /** On its way to Convex. Kept apart, so a ping that lands meanwhile is not taken for sent. */
  sending?: ProviderEvent[] };

/** One per connection (or Notion workspace): holds what changed until its window ends. */
export class Gatherer extends DurableObject<Env> {
  private async held(): Promise<Held> {
    return (await this.ctx.storage.get<Held>("held")) ?? { events: [], pings: 0, tries: 0 };
  }

  async add(events: ProviderEvent[]) {
    const held = await this.held();
    const now = Date.now();
    const ignore = held.ignore && held.ignore.until > now ? held.ignore.authors : [];
    const kept = dropEchoes(events, ignore);
    held.pings += events.length;
    held.events = dedupeEvents([...held.events, ...kept]);
    await this.ctx.storage.put("held", held);
    // The window starts at the first ping; pings inside it only join the set.
    if (held.events.length && (await this.ctx.storage.getAlarm()) === null) {
      const window = Math.min(...held.events.map((event) => gatherWindowMs(event.ability)));
      await this.ctx.storage.setAlarm(now + window);
    }
    return { kept: kept.length, dropped: events.length - kept.length };
  }

  async alarm() {
    const held = await this.held();
    const sending = dedupeEvents([...(held.sending ?? []), ...held.events]);
    if (!sending.length) return;
    const body = JSON.stringify({ events: sending, pings: held.pings, sentAt: Date.now() });
    await this.ctx.storage.put("held", { ...held, events: [], pings: 0, sending });
    let answer: BatchAnswer | null = null;
    try {
      if (!this.env.EVENTS_KEY) throw new Error("EVENTS_KEY missing");
      const response = await fetch(`${this.env.CONVEX_SITE_URL.replace(/\/$/, "")}/connectors/batch`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-spectra-signature": await signBatch(this.env.EVENTS_KEY, body) },
        body,
      });
      if (response.ok) answer = (await response.json().catch(() => ({ ok: true }))) as BatchAnswer;
    } catch (error) {
      console.warn(`[events] batch not sent: ${error instanceof Error ? error.message : String(error)}`);
    }
    // What came in while it was on its way waits for the next one, whose alarm add() has set.
    const { events, pings } = await this.held();
    if (!answer) {
      // Providers retry their own pushes for hours; a batch Convex didn't take waits a little and goes again.
      if (held.tries + 1 < RETRIES) {
        await this.ctx.storage.put("held", { events: dedupeEvents([...sending, ...events]), pings: held.pings + pings, tries: held.tries + 1, ignore: held.ignore });
        await this.ctx.storage.setAlarm(Date.now() + RETRY_MS * (held.tries + 1));
      } else {
        // The 6-hourly channel job and the check on open catch up on what this batch said.
        await this.ctx.storage.put("held", { events, pings, tries: 0, ignore: held.ignore });
      }
      return;
    }
    const authors = Object.values(answer.ignoreAuthors ?? {}).flat();
    await this.ctx.storage.put("held", {
      events: dropEchoes(events, authors), pings, tries: 0,
      ...(authors.length ? { ignore: { authors, until: Date.now() + ECHO_TTL_MS } } : held.ignore ? { ignore: held.ignore } : {}),
    });
  }
}

async function gather(env: Env, events: ProviderEvent[]) {
  const byKey = new Map<string, ProviderEvent[]>();
  for (const event of events) byKey.set(event.key, [...(byKey.get(event.key) ?? []), event]);
  await Promise.all([...byKey].map(([key, group]) => env.GATHERER.get(env.GATHERER.idFromName(key)).add(group)));
}

const ok = () => new Response(null, { status: 202 });

async function readBody(request: Request) {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY) return null;
  const text = await request.text();
  return text.length > MAX_BODY ? null : text;
}

async function google(request: Request, env: Env) {
  if (!env.EVENTS_KEY) return new Response("Not configured", { status: 503 });
  const connectionId = await readChannelToken(env.EVENTS_KEY, "google", request.headers.get("x-goog-channel-token"));
  // Drive retries anything but a 2xx; a ping that isn't ours is answered and forgotten.
  if (!connectionId) return ok();
  const event = googleEvent({ channelId: request.headers.get("x-goog-channel-id"), state: request.headers.get("x-goog-resource-state"), uri: request.headers.get("x-goog-resource-uri") }, connectionId);
  if (event) await gather(env, [event]);
  return ok();
}

async function microsoft(request: Request, env: Env) {
  // Graph's handshake when a subscription is made: echo the token as plain text within 10 s.
  const validation = new URL(request.url).searchParams.get("validationToken");
  if (validation !== null) return new Response(validation.slice(0, 1_000), { status: 200, headers: { "content-type": "text/plain" } });
  if (!env.EVENTS_KEY) return new Response("Not configured", { status: 503 });
  const text = await readBody(request);
  if (text === null) return new Response("Too large", { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const events = await graphEvents(env.EVENTS_KEY, body);
  if (events.length) await gather(env, events);
  return ok();
}

async function notion(request: Request, env: Env) {
  const text = await readBody(request);
  if (text === null) return new Response("Too large", { status: 413 });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  // The one-time handshake when the subscription is made: the operator copies the token into this Worker's secrets.
  if (typeof body.verification_token === "string" && !body.type) {
    // Once it is in place nobody else's is worth writing down.
    if (!env.NOTION_WEBHOOK_VERIFICATION_TOKEN?.trim()) console.log(`[events] Notion verification token: ${body.verification_token.slice(0, 200)}`);
    return new Response(null, { status: 200 });
  }
  const secret = env.NOTION_WEBHOOK_VERIFICATION_TOKEN?.trim();
  if (!secret) return new Response("Not configured", { status: 503 });
  if (!sameText(request.headers.get("x-notion-signature") ?? "", await notionSignature(secret, text)))
    return new Response("Forbidden", { status: 401 });
  const events = notionEvents(body);
  if (events.length) await gather(env, events);
  return new Response(null, { status: 200 });
}

/**
 * /dev's "Send a test event": builds a ping exactly as the provider would
 * sign it and sends it through this Worker's own route, so the whole pipeline
 * runs locally without a tunnel.
 */
async function test(request: Request, env: Env, origin: string) {
  if (env.LOCAL !== "1") return new Response("Not found", { status: 404 });
  if (!env.EVENTS_KEY) return new Response("EVENTS_KEY missing", { status: 503 });
  const input = (await request.json().catch(() => ({}))) as { provider?: string; connectionId?: string; workspaceId?: string; pageId?: string };
  const connectionId = String(input.connectionId ?? "");
  if (input.provider === "google") {
    return google(new Request(`${origin}/google`, { method: "POST", headers: {
      "x-goog-channel-id": `test-${crypto.randomUUID()}`, "x-goog-channel-token": await channelToken(env.EVENTS_KEY, "google", connectionId),
      "x-goog-resource-state": "change",
    } }), env);
  }
  if (input.provider === "microsoft") {
    const body = JSON.stringify({ value: [{ subscriptionId: `test-${crypto.randomUUID()}`, resource: "me/drive/root",
      clientState: await channelToken(env.EVENTS_KEY, "microsoft", connectionId), changeType: "updated" }] });
    return microsoft(new Request(`${origin}/microsoft`, { method: "POST", headers: { "content-type": "application/json" }, body }), env);
  }
  if (input.provider === "notion") {
    const secret = env.NOTION_WEBHOOK_VERIFICATION_TOKEN?.trim();
    if (!secret) return new Response("NOTION_WEBHOOK_VERIFICATION_TOKEN missing", { status: 503 });
    const body = JSON.stringify({ type: "page.content_updated", workspace_id: input.workspaceId ?? "", authors: [{ id: "test-person", type: "person" }],
      entity: { id: input.pageId ?? "", type: "page" } });
    return notion(new Request(`${origin}/notion`, { method: "POST", headers: { "content-type": "application/json", "x-notion-signature": await notionSignature(secret, body) }, body }), env);
  }
  return new Response("Unknown provider", { status: 400 });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") return Response.json({ ok: true });
    if (request.method !== "POST") return new Response("Not found", { status: 404 });
    switch (url.pathname) {
      case "/google": return google(request, env);
      case "/microsoft": return microsoft(request, env);
      case "/notion": return notion(request, env);
      case "/test": return test(request, env, url.origin);
      default: return new Response("Not found", { status: 404 });
    }
  },
} satisfies ExportedHandler<Env>;
