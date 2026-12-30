import "server-only";

import { randomUUID } from "node:crypto";
import { connectorGateway } from "../gateway";
import { WAIT_HERE_MS, pacer } from "../pace";
import { openTokens, sealTokens, type ConnectorTokens, type TokenEnvelope } from "../crypto";

/*
 * Google, as one connection sees it (docs/connectors/README.md). The scope is
 * `drive.file`: Spectra sees only the files the student picked in Google's
 * Picker or that Spectra made, never the rest of their Drive. Access tokens
 * last an hour and are refreshed ahead of time; the refreshed token is stored
 * (sealed) so the next sync doesn't pay for another refresh. A 429 or a quota
 * refusal becomes RATE_LIMITED:<seconds>, which the binding waits out.
 */

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/drive.file",
];
/** What each ability asks Google for, on top of the sign-in scopes (03, "An account's abilities"). */
export const GOOGLE_ABILITY_SCOPES = {
  files: ["https://www.googleapis.com/auth/drive.file"],
  calendar: ["https://www.googleapis.com/auth/calendar"],
  tasks: ["https://www.googleapis.com/auth/tasks"],
  // Sending is what switches Mail on; reading (below) is asked for with it.
  mail: ["https://www.googleapis.com/auth/gmail.send"],
} as const;
export type GoogleAbility = keyof typeof GOOGLE_ABILITY_SCOPES;

/**
 * Reading Gmail (05, "Stage B"): folders, bodies, attachments, archive, trash
 * and read marks, straight from Google to the page. A restricted scope:
 * Google's own review is needed before a public launch, so a deployment says
 * who is asked for it: SPECTRA_GMAIL_READ=1 for everyone, a list of the emails
 * people sign in to Spectra with for only them, and unset or 0 for nobody
 * (Gmail then only sends).
 */
export const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
export function gmailReadAsked(email?: string | null) {
  const asked = process.env.SPECTRA_GMAIL_READ?.trim().toLowerCase();
  if (asked === "1") return true;
  return Boolean(email && asked?.split(/[\s,]+/).includes(email.trim().toLowerCase()));
}

/**
 * Browsing the whole Drive inside Spectra's Add sheet, without Google's
 * picker. Nothing is copied or synced until the student picks it; the scope
 * only lets Spectra list folders. Also restricted (Google's review before a
 * public launch), so a deployment opts in with SPECTRA_DRIVE_BROWSE=1, and
 * only a student who asks for it is asked.
 */
export const GOOGLE_DRIVE_ALL_SCOPE = "https://www.googleapis.com/auth/drive";
export const driveBrowseOffered = () => process.env.SPECTRA_DRIVE_BROWSE === "1";
export const driveBrowseAllowed = (scopes: readonly string[] | undefined) => !!scopes?.includes(GOOGLE_DRIVE_ALL_SCOPE);

export function googleScopes(abilities: readonly GoogleAbility[], options: { browse?: boolean; email?: string | null } = {}) {
  const read = abilities.includes("mail") && gmailReadAsked(options.email) ? [GMAIL_READ_SCOPE] : [];
  const browse = options.browse && driveBrowseOffered() ? [GOOGLE_DRIVE_ALL_SCOPE] : [];
  return [...new Set([...GOOGLE_SCOPES.slice(0, 3), ...abilities.flatMap((ability) => GOOGLE_ABILITY_SCOPES[ability]), ...read, ...browse])];
}

/** Which abilities Google's granted scopes switch on. */
export function googleAbilitiesOfScope(scope: string | undefined): GoogleAbility[] {
  const granted = new Set((scope ?? "").split(/\s+/));
  return (Object.keys(GOOGLE_ABILITY_SCOPES) as GoogleAbility[]).filter((ability) => GOOGLE_ABILITY_SCOPES[ability].every((name) => granted.has(name)));
}

const TOKEN_URL = "https://oauth2.googleapis.com/token";
/** The usual gap between calls; a busy account slows it by itself (pace.ts). */
const SPACING_MS = 25;
const TIMEOUT_MS = 25_000;
/** A file's bytes: a long video-heavy deck takes longer than an answer. */
const DOWNLOAD_TIMEOUT_MS = 120_000;
/** Refresh this long before Google's own expiry, so a long sync never runs on a dying token. */
const REFRESH_AHEAD_MS = 5 * 60_000;

export const GOOGLE_MIME = {
  doc: "application/vnd.google-apps.document",
  sheet: "application/vnd.google-apps.spreadsheet",
  slides: "application/vnd.google-apps.presentation",
  folder: "application/vnd.google-apps.folder",
} as const;

export type GoogleKind = "google_doc" | "google_sheet" | "google_slides";

export const kindOfMime = (mime: string | undefined): GoogleKind | undefined =>
  mime === GOOGLE_MIME.doc ? "google_doc" : mime === GOOGLE_MIME.sheet ? "google_sheet" : mime === GOOGLE_MIME.slides ? "google_slides" : undefined;

export type GoogleConnection = {
  _id: string;
  accountId: string;
  externalId: string;
  token: TokenEnvelope;
};

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  version?: string;
  modifiedTime?: string;
  /** Bytes, for files that aren't Google's own (Docs, Sheets and Slides have none). */
  size?: string;
  md5Checksum?: string;
  webViewLink?: string;
  trashed?: boolean;
  iconLink?: string;
  capabilities?: { canEdit?: boolean };
};

const pace = pacer(SPACING_MS);

export function googleCredentials() {
  const id = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!id || !secret) throw new Error("CONNECTOR_UNCONFIGURED: Google isn't set up on this deployment.");
  return { id, secret };
}

/** What the browser needs for Google's Picker. The developer key is a browser key, restricted to the Picker API. */
export function googlePickerConfig() {
  const developerKey = process.env.NEXT_PUBLIC_GOOGLE_PICKER_KEY?.trim();
  const appId = process.env.NEXT_PUBLIC_GOOGLE_APP_ID?.trim();
  if (!developerKey || !appId) return null;
  return { developerKey, appId, clientId: googleCredentials().id };
}

export type GoogleGrant = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  id_token?: string;
};

async function tokenRequest(body: Record<string, string>): Promise<GoogleGrant> {
  const { id, secret } = googleCredentials();
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ ...body, client_id: id, client_secret: secret }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const value = (await response.json().catch(() => ({}))) as GoogleGrant & { error?: string };
  if (response.status === 400 || response.status === 401) {
    if (value.error === "invalid_grant") throw new Error("CONNECTION_REVOKED: Google ended this connection.");
    throw new Error(`GOOGLE_TOKEN_REFUSED: ${value.error ?? response.status}`);
  }
  if (!response.ok || !value.access_token) throw new Error(`GOOGLE_TOKEN_FAILED: ${response.status}`);
  return value;
}

export function exchangeGoogleCode(code: string, redirectUri: string) {
  return tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
}

/** The account a grant belongs to. The id token came straight from Google's token endpoint over TLS, so its claims are read, not re-verified. */
export function grantIdentity(grant: GoogleGrant) {
  const part = grant.id_token?.split(".")[1];
  if (!part) throw new Error("GOOGLE_TOKEN_FAILED: no identity");
  const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as {
    sub?: string; email?: string; name?: string; picture?: string; aud?: string;
  };
  if (!claims.sub || claims.aud !== googleCredentials().id) throw new Error("GOOGLE_TOKEN_FAILED: identity");
  return { sub: claims.sub, email: claims.email, name: claims.name, picture: claims.picture };
}

export function tokensOf(grant: GoogleGrant, previous?: ConnectorTokens): ConnectorTokens {
  return {
    accessToken: grant.access_token,
    // Google sends a refresh token only on consent; a refresh keeps the one we have.
    refreshToken: grant.refresh_token ?? previous?.refreshToken,
    expiresAt: Date.now() + Math.max(60, grant.expires_in ?? 3_600) * 1_000,
    scope: grant.scope ?? previous?.scope,
  };
}

export async function revokeGoogleToken(token: string) {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => undefined);
}

export class GoogleError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
    message: string,
  ) {
    super(message);
  }
}

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** One connection's client. Its access token is refreshed ahead of expiry and once more on a 401. */
export function googleClient(connection: GoogleConnection) {
  let tokens: ConnectorTokens = openTokens(connection.token, connection.accountId, "google");
  let refreshedOnce = false;
  let refreshing: Promise<void> | null = null;

  /** Several files come in at once: they share one refresh. */
  const refresh = () => (refreshing ??= refreshNow().finally(() => {
    refreshing = null;
  }));

  async function refreshNow() {
    if (!tokens.refreshToken) {
      await connectorGateway("token", { connectionId: connection._id, revoked: "GOOGLE_NO_REFRESH" }).catch(() => undefined);
      throw new Error("CONNECTION_REVOKED: Google no longer accepts this connection. Connect again.");
    }
    let grant: GoogleGrant;
    try {
      grant = await tokenRequest({ grant_type: "refresh_token", refresh_token: tokens.refreshToken });
    } catch (error) {
      if (String(error).includes("CONNECTION_REVOKED"))
        await connectorGateway("token", { connectionId: connection._id, revoked: "GOOGLE_REFRESH_REFUSED" }).catch(() => undefined);
      throw error;
    }
    tokens = tokensOf(grant, tokens);
    // Kept so the next sync within the hour skips the refresh. Losing this write only costs a refresh.
    await connectorGateway("token", { connectionId: connection._id, token: sealTokens(tokens, connection.accountId, "google") })
      .catch(() => undefined);
  }

  async function accessToken() {
    if (!tokens.expiresAt || tokens.expiresAt - REFRESH_AHEAD_MS < Date.now()) await refresh();
    return tokens.accessToken;
  }

  async function request<T>(method: Method, url: string, body?: unknown, options: { raw?: boolean; headers?: Record<string, string> } = {}): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      await pace.turn(connection._id);
      const token = await accessToken();
      let response: Response;
      try {
        response = await fetch(url, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            accept: "application/json",
            ...(body === undefined ? {} : { "content-type": "application/json" }),
            ...options.headers,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(options.raw ? DOWNLOAD_TIMEOUT_MS : TIMEOUT_MS),
          redirect: options.raw ? "manual" : "follow",
        });
      } catch (error) {
        if (method === "GET" && attempt < 2) continue;
        throw error;
      }
      if (response.ok) {
        pace.eased(connection._id);
        if (options.raw) return response as T;
        return (response.status === 204 ? {} : await response.json().catch(() => ({}))) as T;
      }
      const detail = (await response.json().catch(() => ({}))) as {
        error?: { message?: string; status?: string; errors?: Array<{ reason?: string }> };
      };
      const reason = detail.error?.errors?.[0]?.reason ?? detail.error?.status ?? String(response.status);
      if (response.status === 429 || (response.status === 403 && /rateLimit|RESOURCE_EXHAUSTED|quota/i.test(reason))) {
        // Its own wait, or a longer one each time when it names none.
        const wait = Math.max(1, Math.min(3_600, Number(response.headers.get("retry-after")) || (attempt < 3 ? 2 ** (attempt + 1) : 60)));
        pace.slowed(connection._id, wait * 1_000 <= WAIT_HERE_MS ? wait * 1_000 : 0);
        // A short wait is sat out here: the rest of an import goes on, a little slower.
        if (wait * 1_000 <= WAIT_HERE_MS && attempt < 4) continue;
        throw new Error(`RATE_LIMITED:${wait}`);
      }
      // Another call refreshed the token while this one was out.
      if (response.status === 401 && token !== tokens.accessToken && attempt < 4) continue;
      if (response.status === 401 && !refreshedOnce) {
        refreshedOnce = true;
        await refresh();
        continue;
      }
      if (response.status === 401) {
        await connectorGateway("token", { connectionId: connection._id, revoked: "GOOGLE_UNAUTHORIZED" }).catch(() => undefined);
        throw new Error("CONNECTION_REVOKED: Google no longer accepts this connection. Connect again.");
      }
      if (response.status >= 500 && method === "GET" && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        continue;
      }
      throw new GoogleError(response.status, reason, `GOOGLE_${response.status}: ${detail.error?.message ?? reason}`.slice(0, 300));
    }
  }

  const DRIVE = "https://www.googleapis.com/drive/v3";
  const FILE_FIELDS = "id,name,mimeType,version,modifiedTime,webViewLink,trashed,iconLink,capabilities(canEdit)";

  return {
    request,
    accessToken,
    file: (fileId: string) => request<DriveFile>("GET", `${DRIVE}/files/${encodeURIComponent(fileId)}?fields=${FILE_FIELDS}&supportsAllDrives=true`),
    /** A new, empty Google file of one kind; drive.file lets Spectra edit what it made. */
    createFile: (name: string, mimeType: string, parentId?: string) =>
      request<DriveFile>("POST", `${DRIVE}/files?fields=${FILE_FIELDS}&supportsAllDrives=true`, {
        name, mimeType, ...(parentId ? { parents: [parentId] } : {}),
      }),
    /**
     * What a folder holds, as far as Spectra may see it. With drive.file a
     * folder picked in Drive's picker may come back empty: Google decides
     * whether picking a folder shares what is in it.
     */
    children: async (folderId: string, limit = 100) =>
      (await request<{ files?: DriveFile[] }>(
        "GET",
        `${DRIVE}/files?q=${encodeURIComponent(`'${folderId.replace(/'/g, "")}' in parents and trashed = false`)}&fields=${encodeURIComponent(`files(${FILE_FIELDS})`)}&pageSize=${Math.min(limit, 100)}&supportsAllDrives=true&includeItemsFromAllDrives=true`,
      )).files ?? [],
    /** Everything Spectra may see in a folder, page after page, up to `max` (a folder walk, folder-walk.ts). */
    allChildren: async (folderId: string, max = 10_000) => {
      const found: DriveFile[] = [];
      let pageToken: string | undefined;
      const fields = encodeURIComponent(`nextPageToken,files(${FILE_FIELDS},size,md5Checksum)`);
      const q = encodeURIComponent(`'${folderId.replace(/'/g, "")}' in parents and trashed = false`);
      do {
        const page: { files?: DriveFile[]; nextPageToken?: string } = await request("GET",
          `${DRIVE}/files?q=${q}&fields=${fields}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true` +
          (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""));
        found.push(...(page.files ?? []));
        pageToken = page.nextPageToken;
      } while (pageToken && found.length < max);
      return { items: found.slice(0, max), more: Boolean(pageToken) || found.length > max };
    },
    /** A file's own bytes (a PDF, a picture): not for Google's own files, which only export. */
    download: async (fileId: string) => {
      const response = await request<Response>("GET", `${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`, undefined, { raw: true })
        .catch(googleRemoteError);
      return new Uint8Array(await response.arrayBuffer());
    },
    untrashFile: (fileId: string) =>
      request("PATCH", `${DRIVE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`, { trashed: false }),
    trashFile: (fileId: string) =>
      request("PATCH", `${DRIVE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`, { trashed: true }),
    rename: (fileId: string, name: string) =>
      request<DriveFile>("PATCH", `${DRIVE}/files/${encodeURIComponent(fileId)}?fields=${FILE_FIELDS}&supportsAllDrives=true`, { name }),
    startPageToken: async () =>
      (await request<{ startPageToken: string }>("GET", `${DRIVE}/changes/startPageToken?supportsAllDrives=true`)).startPageToken,
    changes: (pageToken: string) =>
      request<{
        nextPageToken?: string;
        newStartPageToken?: string;
        changes: Array<{ fileId?: string; removed?: boolean; file?: { name?: string; version?: string; md5Checksum?: string; trashed?: boolean; mimeType?: string; parents?: string[] } }>;
      }>(
        "GET",
        `${DRIVE}/changes?pageToken=${encodeURIComponent(pageToken)}&pageSize=1000&includeRemoved=true&supportsAllDrives=true` +
          `&includeItemsFromAllDrives=true&fields=${encodeURIComponent("nextPageToken,newStartPageToken,changes(fileId,removed,file(name,version,md5Checksum,trashed,mimeType,parents))")}`,
      ),
    watch: (pageToken: string, address: string, token: string, expiration: number) =>
      request<{ id: string; resourceId: string; expiration?: string }>(
        "POST",
        `${DRIVE}/changes/watch?pageToken=${encodeURIComponent(pageToken)}&supportsAllDrives=true&includeItemsFromAllDrives=true`,
        { id: randomUUID(), type: "web_hook", address, token, expiration },
      ),
    stopChannel: (id: string, resourceId: string) => request("POST", `${DRIVE}/channels/stop`, { id, resourceId }),
  };
}

export type GoogleClient = ReturnType<typeof googleClient>;

/** Gone or no longer ours, said the way the binding row understands. */
export function googleRemoteError(error: unknown): never {
  if (error instanceof GoogleError) {
    if (error.status === 404) throw new Error("REMOTE_GONE: The Google file was deleted or Spectra lost access to it.");
    if (error.status === 403) throw new Error("REMOTE_FORBIDDEN: Spectra can't edit this Google file. Pick it again in Spectra.");
  }
  throw error;
}

/** The file, checked: in the trash counts as gone, except for the last read before Spectra lets it rest. */
export async function liveFile(client: GoogleClient, fileId: string, trashedToo = false) {
  const file = await client.file(fileId).catch(googleRemoteError);
  if (file.trashed && !trashedToo) throw new Error("REMOTE_GONE: The Google file is in the trash.");
  return file;
}
