import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { parseBatch, verifyBatch } from "../shared/provider-events";
import { writeIcs } from "../shared/outside-calendar";

/*
 * Webhooks from cloud providers (docs/connectors/README.md). Each one is
 * checked and flips at most one flag; nothing about a page is fetched here.
 * Every answer is quick and 200 once the request is genuine, so a provider
 * never retries something we already took in.
 */

const http = httpRouter();
const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer) {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameText(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

async function notionSignature(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `sha256=${hex(await crypto.subtle.sign("HMAC", key, encoder.encode(body)))}`;
}

const NOTION_PAGE_EVENTS = new Set([
  "page.content_updated", "page.properties_updated", "page.created", "page.deleted", "page.undeleted",
]);

http.route({
  path: "/connectors/notion",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = await request.text();
    if (body.length > 200_000) return new Response("Too large", { status: 413 });
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(body) as Record<string, unknown>;
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    // The one-time handshake when the subscription is made: the token is shown
    // once so the operator can paste it into Notion and into this deployment.
    // Once it is in place nobody else's is worth writing down.
    if (typeof event.verification_token === "string" && !event.type) {
      if (!process.env.NOTION_WEBHOOK_VERIFICATION_TOKEN?.trim()) console.log(`[connectors] Notion verification token: ${event.verification_token.slice(0, 200)}`);
      return new Response(null, { status: 200 });
    }
    const secret = process.env.NOTION_WEBHOOK_VERIFICATION_TOKEN?.trim();
    if (!secret) return new Response("Not configured", { status: 503 });
    const signature = request.headers.get("x-notion-signature") ?? "";
    if (!sameText(signature, await notionSignature(secret, body))) return new Response("Forbidden", { status: 401 });

    const type = typeof event.type === "string" ? event.type : "";
    const entity = event.entity as { id?: unknown; type?: unknown } | undefined;
    if (!NOTION_PAGE_EVENTS.has(type) || entity?.type !== "page" || typeof entity.id !== "string")
      return new Response(null, { status: 200 });
    const authors = (Array.isArray(event.authors) ? event.authors : [])
      .slice(0, 20)
      .map((author) => author as { id?: unknown; type?: unknown })
      .filter((author) => typeof author.id === "string" && typeof author.type === "string")
      .map((author) => ({ id: author.id as string, type: author.type as string }));
    // A new page says where it was made, so one under a synced page tree can follow it in.
    const data = event.data as { parent?: { id?: unknown; type?: unknown } } | undefined;
    const parentId = data?.parent?.type === "page" && typeof data.parent.id === "string" ? data.parent.id : undefined;
    await ctx.runMutation(internal.cloudSync.notionEvent, {
      type,
      pageId: entity.id,
      ...(parentId ? { parentId } : {}),
      workspaceId: typeof event.workspace_id === "string" ? event.workspace_id : "",
      authors,
    });
    return new Response(null, { status: 200 });
  }),
});

http.route({
  path: "/connectors/google",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const channelId = request.headers.get("x-goog-channel-id") ?? "";
    const token = request.headers.get("x-goog-channel-token") ?? "";
    const state = request.headers.get("x-goog-resource-state") ?? "";
    if (!channelId || !token || channelId.length > 200 || token.length > 200) return new Response(null, { status: 200 });
    await ctx.runMutation(internal.cloudSync.googlePing, { channelId, token, state });
    return new Response(null, { status: 200 });
  }),
});

/**
 * One gathered batch from the events Worker (03, "One change pipeline"): the
 * Worker already checked each ping, and signs the batch with the events key.
 * One Convex call however many pings it holds.
 */
http.route({
  path: "/connectors/batch",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const key = process.env.SPECTRA_EVENTS_KEY?.trim();
    if (!key) return new Response("Not configured", { status: 503 });
    const body = await request.text();
    if (body.length > 1_000_000) return new Response("Too large", { status: 413 });
    if (!(await verifyBatch(key, body, request.headers.get("x-spectra-signature")))) return new Response("Forbidden", { status: 401 });
    const batch = parseBatch(body);
    if (!batch) return new Response("Bad request", { status: 400 });
    const answer = await ctx.runMutation(internal.providerChannels.batch, { events: batch.events, pings: batch.pings });
    return Response.json(answer);
  }),
});

/**
 * A person's Spectra events for another calendar app (04, "Spectra's events
 * elsewhere"): /calendar/<secret>.ics. The secret is the only key; resetting
 * it in Spectra stops the old link.
 */
http.route({
  pathPrefix: "/calendar/",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const token = new URL(request.url).pathname.slice("/calendar/".length).replace(/\.ics$/, "");
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return new Response("Not found", { status: 404 });
    const events = await ctx.runQuery(internal.calendarLayers.feedItems, { token });
    if (!events) return new Response("Not found", { status: 404 });
    return new Response(writeIcs("Spectra", events.map((event) => ({ ...event, id: String(event.id) }))), {
      headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=900" },
    });
  }),
});

export default http;
