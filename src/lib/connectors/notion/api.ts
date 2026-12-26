import "server-only";

import { connectorGateway } from "../gateway";
import { WAIT_HERE_MS, pacer } from "../pace";
import { openTokens, sealTokens, type ConnectorTokens, type TokenEnvelope } from "../crypto";

/*
 * The Notion REST API, as one connection sees it. Notion allows about three
 * requests a second per integration, so requests for one token are spaced
 * here; a 429 becomes RATE_LIMITED:<seconds>, which the binding waits out
 * (convex/cloudSync.ts) instead of retrying. Notion rotates refresh tokens on
 * every refresh, so the new pair is stored before it is used, and only one
 * sync of a connection refreshes at a time: the others take its new token.
 */

export const NOTION_VERSION = "2026-03-11";
const API = "https://api.notion.com/v1";
const SPACING_MS = 340;
const TIMEOUT_MS = 25_000;

export type NotionConnection = {
  _id: string;
  accountId: string;
  externalId: string;
  botId?: string;
  token: TokenEnvelope;
};

export type NotionBlock = {
  object: "block";
  id: string;
  type: string;
  has_children?: boolean;
  in_trash?: boolean;
  archived?: boolean;
  [key: string]: unknown;
};

export type NotionPage = {
  object: "page";
  id: string;
  url?: string;
  last_edited_time: string;
  in_trash?: boolean;
  archived?: boolean;
  properties?: Record<string, { type?: string; title?: Array<{ plain_text?: string }> }>;
  icon?: unknown;
  parent?: { type?: string };
};

const pace = pacer(SPACING_MS);

export function notionCredentials() {
  const id = process.env.NOTION_CLIENT_ID?.trim();
  const secret = process.env.NOTION_CLIENT_SECRET?.trim();
  if (!id || !secret) throw new Error("CONNECTOR_UNCONFIGURED: Notion isn't set up on this deployment.");
  return { id, secret, basic: Buffer.from(`${id}:${secret}`).toString("base64") };
}

export type NotionGrant = {
  access_token: string;
  refresh_token?: string | null;
  bot_id: string;
  workspace_id: string;
  workspace_name?: string | null;
  workspace_icon?: string | null;
};

async function tokenRequest(body: Record<string, string>): Promise<NotionGrant> {
  const { basic } = notionCredentials();
  const response = await fetch(`${API}/oauth/token`, {
    method: "POST",
    headers: {
      authorization: `Basic ${basic}`,
      "content-type": "application/json",
      accept: "application/json",
      "notion-version": NOTION_VERSION,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const value = (await response.json().catch(() => ({}))) as NotionGrant & { error?: string };
  if (response.status === 400 || response.status === 401) {
    if (value.error === "invalid_grant") throw new Error("CONNECTION_REVOKED: Notion ended this connection.");
    throw new Error(`NOTION_TOKEN_REFUSED: ${value.error ?? response.status}`);
  }
  if (!response.ok || !value.access_token) throw new Error(`NOTION_TOKEN_FAILED: ${response.status}`);
  return value;
}

export function exchangeNotionCode(code: string, redirectUri: string) {
  return tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
}

export async function revokeNotionToken(token: string) {
  const { basic } = notionCredentials();
  await fetch(`${API}/oauth/revoke`, {
    method: "POST",
    headers: { authorization: `Basic ${basic}`, "content-type": "application/json", "notion-version": NOTION_VERSION },
    body: JSON.stringify({ token }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => undefined);
}

export class NotionError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type List<T> = { results: T[]; has_more: boolean; next_cursor: string | null };

type Lease = { status: "granted" | "busy" | "revoked" } | { status: "changed"; token: TokenEnvelope };

const LEASE_WAIT_MS = 1_500;
const LEASE_WAITS = 8;

/** One connection's client. Refreshes once on a 401 when Notion gave a refresh token. */
export function notionClient(connection: NotionConnection) {
  let envelope: TokenEnvelope = connection.token;
  let tokens: ConnectorTokens = openTokens(envelope, connection.accountId, "notion");
  let refreshed = false;
  let refreshing: Promise<boolean> | null = null;

  /** Another sync already stored a newer token: use it instead of refreshing. */
  function adopt(next: TokenEnvelope) {
    envelope = next;
    tokens = openTokens(next, connection.accountId, "notion");
    return true;
  }

  async function lease(): Promise<Lease> {
    return connectorGateway<Lease>("refreshLease", { connectionId: connection._id, ciphertext: envelope.ciphertext });
  }

  /** Several pages come in at once: they share one refresh. */
  const refresh = () => (refreshing ??= refreshNow().finally(() => {
    refreshing = null;
  }));

  async function refreshNow() {
    if (refreshed || !tokens.refreshToken) return false;
    refreshed = true;
    let held = await lease();
    for (let waited = 0; held.status === "busy" && waited < LEASE_WAITS; waited += 1) {
      await new Promise((resolve) => setTimeout(resolve, LEASE_WAIT_MS));
      held = await lease();
    }
    if (held.status === "changed") return adopt(held.token);
    if (held.status === "revoked") throw new Error("CONNECTION_REVOKED: Notion no longer accepts this connection. Connect again.");
    // Still refreshing elsewhere: try the whole sync again shortly rather than refresh twice.
    if (held.status === "busy") throw new Error("RATE_LIMITED:30");
    let grant: NotionGrant;
    try {
      grant = await tokenRequest({ grant_type: "refresh_token", refresh_token: tokens.refreshToken });
    } catch (error) {
      if (String(error).includes("CONNECTION_REVOKED"))
        await connectorGateway("token", { connectionId: connection._id, revoked: "NOTION_REFRESH_REFUSED" }).catch(() => undefined);
      throw error;
    }
    const next: ConnectorTokens = { accessToken: grant.access_token, refreshToken: grant.refresh_token ?? undefined };
    // Rotated: the old refresh token is dead the moment this one exists.
    const sealed = sealTokens(next, connection.accountId, "notion");
    await connectorGateway("token", { connectionId: connection._id, token: sealed });
    envelope = sealed;
    tokens = next;
    return true;
  }

  async function request<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      await pace.turn(connection._id);
      const token = tokens.accessToken;
      let response: Response;
      try {
        response = await fetch(`${API}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            "notion-version": NOTION_VERSION,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        // Only reads are safe to repeat blind; a write that timed out may have landed.
        if (method === "GET" && attempt < 2) continue;
        throw error;
      }
      if (response.ok) {
        pace.eased(connection._id);
        return (await response.json()) as T;
      }
      const detail = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
      const code = detail.code ?? String(response.status);
      if (response.status === 429) {
        const wait = Math.max(1, Math.min(3_600, Number(response.headers.get("retry-after")) || (attempt < 3 ? 2 ** (attempt + 1) : 60)));
        pace.slowed(connection._id, wait * 1_000 <= WAIT_HERE_MS ? wait * 1_000 : 0);
        // Too many requests were turned away, not half done: a short wait is sat out here.
        if (wait * 1_000 <= WAIT_HERE_MS && attempt < 4) continue;
        throw new Error(`RATE_LIMITED:${wait}`);
      }
      if (response.status === 401) {
        if (token !== tokens.accessToken && attempt < 4) continue;
        if (await refresh()) continue;
        await connectorGateway("token", { connectionId: connection._id, revoked: "NOTION_UNAUTHORIZED" }).catch(() => undefined);
        throw new Error("CONNECTION_REVOKED: Notion no longer accepts this connection. Connect again.");
      }
      if (response.status >= 500 && method === "GET" && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        continue;
      }
      throw new NotionError(response.status, code, `NOTION_${response.status}: ${detail.message ?? code}`.slice(0, 300));
    }
  }

  async function children(blockId: string) {
    const blocks: NotionBlock[] = [];
    let cursor: string | undefined;
    do {
      const query = `page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ""}`;
      const page = await request<List<NotionBlock>>("GET", `/blocks/${blockId}/children?${query}`);
      blocks.push(...page.results);
      cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
      if (blocks.length > 5_000) throw new Error("WORK_TOO_LARGE: This Notion page has too many blocks to sync.");
    } while (cursor);
    return blocks.filter((block) => !block.in_trash && !block.archived);
  }

  return {
    request,
    children,
    page: (pageId: string) => request<NotionPage>("GET", `/pages/${pageId}`),
    updatePage: (pageId: string, body: Record<string, unknown>) => request<NotionPage>("PATCH", `/pages/${pageId}`, body),
    createPage: (body: Record<string, unknown>) => request<NotionPage>("POST", "/pages", body),
    /** Inserts after `afterId`, or first when it is null. */
    insert: (parentId: string, blocks: unknown[], afterId: string | null) =>
      request<List<NotionBlock>>("PATCH", `/blocks/${parentId}/children`, {
        children: blocks,
        position: afterId ? { type: "after_block", after_block: { id: afterId } } : { type: "start" },
      }),
    update: (blockId: string, body: Record<string, unknown>) => request<NotionBlock>("PATCH", `/blocks/${blockId}`, body),
    remove: (blockId: string) => request<NotionBlock>("DELETE", `/blocks/${blockId}`),
    search: (query: string, cursor?: string) =>
      request<List<NotionPage>>("POST", "/search", {
        query: query.slice(0, 200),
        filter: { property: "object", value: "page" },
        sort: { direction: "descending", timestamp: "last_edited_time" },
        page_size: 25,
        ...(cursor ? { start_cursor: cursor } : {}),
      }),
  };
}

export type NotionClient = ReturnType<typeof notionClient>;

export const notionId = (id: string) => id.replace(/-/g, "").toLowerCase();

export function notionPageTitle(page: NotionPage) {
  for (const property of Object.values(page.properties ?? {})) {
    if (property?.type === "title") return (property.title ?? []).map((part) => part.plain_text ?? "").join("").trim();
  }
  return "";
}
