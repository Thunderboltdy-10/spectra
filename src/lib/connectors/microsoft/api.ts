import "server-only";

import { connectorGateway } from "../gateway";
import { WAIT_HERE_MS, pacer } from "../pace";
import { openTokens, sealTokens, type ConnectorTokens, type TokenEnvelope } from "../crypto";

/*
 * Microsoft, as one connection sees it (docs/workspace/03-connections.md,
 * "Microsoft"). One app for work, school and personal accounts, on the
 * `common` endpoint. Each ability asks only for its own permission
 * (incremental consent), so a school account that only shares files is never
 * asked about mail. Access tokens last about an hour; the refresh token
 * rotates on every refresh, so the new one is stored each time. A 429
 * becomes RATE_LIMITED:<seconds>, which the binding waits out.
 */

const AUTHORITY = "https://login.microsoftonline.com/common/oauth2/v2.0";
export const GRAPH = "https://graph.microsoft.com/v1.0";
/** The usual gap between calls; a busy account slows it by itself (pace.ts). */
const SPACING_MS = 25;
const TIMEOUT_MS = 25_000;
/** A file's bytes: a long video-heavy deck takes longer than an answer. */
const DOWNLOAD_TIMEOUT_MS = 120_000;
const REFRESH_AHEAD_MS = 5 * 60_000;

/** Always asked: who the account is, and staying signed in. */
const IDENTITY_SCOPES = ["openid", "email", "profile", "offline_access", "User.Read"];

/** What each ability asks Microsoft for, in Graph's own words. */
export const MICROSOFT_ABILITY_SCOPES = {
  files: ["Files.ReadWrite"],
  calendar: ["Calendars.ReadWrite"],
  mail: ["Mail.ReadWrite", "Mail.Send"],
  tasks: ["Tasks.ReadWrite"],
} as const;
export type MicrosoftAbility = keyof typeof MICROSOFT_ABILITY_SCOPES;

export function microsoftScopes(abilities: readonly MicrosoftAbility[]) {
  return [...new Set([...IDENTITY_SCOPES, ...abilities.flatMap((ability) => MICROSOFT_ABILITY_SCOPES[ability])])];
}

/** Which abilities a granted scope string switches on. Graph answers scopes with or without its address in front. */
export function abilitiesOfScope(scope: string | undefined): MicrosoftAbility[] {
  const granted = new Set((scope ?? "").split(/\s+/).map((entry) => entry.replace(/^https:\/\/graph\.microsoft\.com\//i, "").toLowerCase()));
  return (Object.keys(MICROSOFT_ABILITY_SCOPES) as MicrosoftAbility[])
    .filter((ability) => MICROSOFT_ABILITY_SCOPES[ability].every((name) => granted.has(name.toLowerCase())));
}

/** The plain words for a school whose IT hasn't allowed outside apps (AADSTS65001, 90094, 90095 and friends). */
export const SCHOOL_REFUSED =
  "Your school's Microsoft account doesn't allow outside apps yet. Ask your school's IT, or connect a personal Microsoft account.";

export function isAdminConsentError(code: string | null | undefined, description: string | null | undefined) {
  const text = `${code ?? ""} ${description ?? ""}`;
  return /AADSTS(65001|90094|90095|65004|50105)|admin.?consent|need admin approval/i.test(text);
}

export type MicrosoftConnection = {
  _id: string;
  accountId: string;
  externalId: string;
  token: TokenEnvelope;
};

export type DriveItem = {
  id: string;
  name: string;
  eTag?: string;
  cTag?: string;
  size?: number;
  webUrl?: string;
  lastModifiedDateTime?: string;
  file?: { mimeType?: string; hashes?: { quickXorHash?: string; sha1Hash?: string; sha256Hash?: string } };
  folder?: { childCount?: number };
  deleted?: { state?: string };
  parentReference?: { driveId?: string; driveType?: string; id?: string; path?: string };
};

/**
 * Where a OneDrive folder is in its drive, hashed the way the Bridge hashes a
 * folder on a computer (bridge-core cloud_drive.rs: "spectra-cloud-place:",
 * the drive, then the path below the drive's top, lower case), so the same
 * folder reached online and on a computer is one source. Personal drives only:
 * a work or school drive is named on a computer by its organisation, which
 * Graph doesn't give here.
 */
export function oneDrivePlaceKey(folder: Pick<DriveItem, "name" | "parentReference">, digest: (value: string) => string) {
  const parent = folder.parentReference;
  if (parent?.driveType !== "personal") return undefined;
  const parts = pathBelowTop(folder);
  return parts ? digest(`spectra-cloud-place:onedrive/personal:${parts.join("/")}`) : undefined;
}

/** A folder's path below its drive's top, lower case, ending in its own name. */
function pathBelowTop(folder: Pick<DriveItem, "name" | "parentReference">) {
  return namesBelowTop(folder)?.map((part) => part.toLowerCase()) ?? null;
}

function namesBelowTop(folder: Pick<DriveItem, "name" | "parentReference">) {
  const path = folder.parentReference?.path;
  if (typeof path !== "string") return null;
  const below = path.split("root:")[1];
  if (below === undefined) return null;
  return [...decoded(below).split("/"), folder.name].map((part) => part.trim()).filter(Boolean);
}

function decoded(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * What names a drive alike online and on a computer (bridge-core
 * cloud_drive.rs `drive_identity`): a personal drive by its account number,
 * lower case and without leading zeros; a work or school drive by its web
 * address, without scheme, case or trailing slash.
 */
export function oneDriveIdentity(drive: { driveType?: string; id?: string; webUrl?: string }) {
  if (drive.driveType === "personal") {
    const cid = (drive.id ?? "").trim().toLowerCase().replace(/^0+/, "");
    return cid && cid.length <= 32 && /^[a-f0-9]+$/.test(cid) ? `onedrive-personal/${cid}` : undefined;
  }
  const address = decoded((drive.webUrl ?? "").trim()).toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/\/+$/, "");
  return address ? `url/${address}` : undefined;
}

/**
 * Where a folder is, drive and all (bridge-core cloud_drive.rs `drive_key`):
 * two personal drives, or two schools' drives, never share a key, so the same
 * folder reached online and on a computer is one source only when it is in
 * the same drive.
 */
export function oneDriveDriveKey(folder: Pick<DriveItem, "name" | "parentReference">, identity: string | undefined, digest: (value: string) => string) {
  const parts = identity ? pathBelowTop(folder) : null;
  return parts ? digest(`spectra-drive-place:${identity}:${parts.join("/")}`) : undefined;
}

/**
 * A folder's place keys, given the person's own drive. A folder shared from
 * someone else's drive is not where a computer keeps it: it gets none.
 */
export function oneDriveKeys(
  folder: Pick<DriveItem, "name" | "parentReference">,
  drive: { id?: string; driveType?: string; webUrl?: string } | undefined,
  digest: (value: string) => string,
): { placeKey?: string; driveKey?: string } {
  const driveId = folder.parentReference?.driveId;
  if (drive?.id && driveId && driveId.toLowerCase() !== drive.id.toLowerCase()) return {};
  const placeKey = oneDrivePlaceKey(folder, digest);
  const driveKey = drive ? oneDriveDriveKey(folder, oneDriveIdentity(drive), digest) : undefined;
  return { ...(placeKey ? { placeKey } : {}), ...(driveKey ? { driveKey } : {}) };
}

/** One folder above another in its drive, with the names from it down to that one. */
export type FolderAbove = { placeKey?: string; driveKey?: string; rest: string[] };

/**
 * The folders above an item in its drive, nearest first, each with its place
 * keys (convex/nestedSources.ts): whether something synced another way is
 * around it. The drive's own top is left out: a computer never syncs that.
 */
export function oneDriveAbove(
  item: Pick<DriveItem, "name" | "parentReference">,
  drive: { id?: string; driveType?: string; webUrl?: string } | undefined,
  digest: (value: string) => string,
): FolderAbove[] {
  const names = namesBelowTop(item);
  if (!names) return [];
  const parent = item.parentReference!;
  const above: FolderAbove[] = [];
  for (let depth = names.length - 1; depth > 0 && above.length < 20; depth -= 1) {
    const at = { name: names[depth - 1]!, parentReference: { ...parent, path: `/drive/root:/${names.slice(0, depth - 1).map(encodeURIComponent).join("/")}` } };
    const keys = oneDriveKeys(at, drive, digest);
    if (keys.placeKey || keys.driveKey) above.push({ ...keys, rest: names.slice(depth) });
  }
  return above;
}

const pace = pacer(SPACING_MS);

export function microsoftCredentials() {
  const id = process.env.MICROSOFT_CLIENT_ID?.trim();
  const secret = process.env.MICROSOFT_CLIENT_SECRET?.trim();
  if (!id || !secret) throw new Error("CONNECTOR_UNCONFIGURED: Microsoft isn't set up on this deployment.");
  return { id, secret };
}

export function microsoftConfigured() {
  return !!process.env.MICROSOFT_CLIENT_ID?.trim() && !!process.env.MICROSOFT_CLIENT_SECRET?.trim();
}

export function microsoftAuthorizeUrl(input: { redirectUri: string; state: string; abilities: readonly MicrosoftAbility[]; loginHint?: string }) {
  const url = new URL(`${AUTHORITY}/authorize`);
  url.searchParams.set("client_id", microsoftCredentials().id);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("response_mode", "query");
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", microsoftScopes(input.abilities).join(" "));
  url.searchParams.set("state", input.state);
  // Adding a permission to an account already connected goes straight to that account.
  if (input.loginHint) url.searchParams.set("login_hint", input.loginHint);
  else url.searchParams.set("prompt", "select_account");
  return url;
}

export type MicrosoftGrant = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  id_token?: string;
};

async function tokenRequest(body: Record<string, string>): Promise<MicrosoftGrant> {
  const { id, secret } = microsoftCredentials();
  const response = await fetch(`${AUTHORITY}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ ...body, client_id: id, client_secret: secret }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const value = (await response.json().catch(() => ({}))) as MicrosoftGrant & { error?: string; error_description?: string };
  if (response.status === 400 || response.status === 401) {
    if (isAdminConsentError(value.error, value.error_description)) throw new Error(`MICROSOFT_ADMIN_CONSENT: ${SCHOOL_REFUSED}`);
    if (value.error === "invalid_grant") throw new Error("CONNECTION_REVOKED: Microsoft ended this connection.");
    throw new Error(`MICROSOFT_TOKEN_REFUSED: ${value.error ?? response.status}`);
  }
  if (!response.ok || !value.access_token) throw new Error(`MICROSOFT_TOKEN_FAILED: ${response.status}`);
  return value;
}

export function exchangeMicrosoftCode(code: string, redirectUri: string, abilities: readonly MicrosoftAbility[]) {
  return tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri, scope: microsoftScopes(abilities).join(" ") });
}

/**
 * The account a grant belongs to. The id token came straight from
 * Microsoft's token endpoint over TLS, so its claims are read, not
 * re-verified. `oid` plus `tid` names one account in one directory.
 */
export function grantIdentity(grant: MicrosoftGrant) {
  const part = grant.id_token?.split(".")[1];
  if (!part) throw new Error("MICROSOFT_TOKEN_FAILED: no identity");
  const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as {
    oid?: string; tid?: string; sub?: string; email?: string; preferred_username?: string; name?: string; aud?: string;
  };
  const id = claims.oid ?? claims.sub;
  if (!id || claims.aud !== microsoftCredentials().id) throw new Error("MICROSOFT_TOKEN_FAILED: identity");
  const email = claims.email ?? (claims.preferred_username?.includes("@") ? claims.preferred_username : undefined);
  return { externalId: claims.tid ? `${claims.tid}!${id}` : id, email, name: claims.name };
}

export function tokensOf(grant: MicrosoftGrant, previous?: ConnectorTokens): ConnectorTokens {
  return {
    accessToken: grant.access_token,
    // Microsoft rotates the refresh token: the newest one is the one that works.
    refreshToken: grant.refresh_token ?? previous?.refreshToken,
    expiresAt: Date.now() + Math.max(60, grant.expires_in ?? 3_600) * 1_000,
    scope: grant.scope ?? previous?.scope,
  };
}

export class GraphError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type RequestOptions = { body?: BodyInit; contentType?: string; headers?: Record<string, string>; raw?: boolean };

/** One connection's Graph client. Its access token is refreshed ahead of expiry and once more on a 401. */
export function graphClient(connection: MicrosoftConnection) {
  let tokens: ConnectorTokens = openTokens(connection.token, connection.accountId, "microsoft");
  let refreshedOnce = false;
  let refreshing: Promise<void> | null = null;

  /** Several files come in at once: they share one refresh. */
  const refresh = () => (refreshing ??= refreshNow().finally(() => {
    refreshing = null;
  }));

  async function refreshNow() {
    if (!tokens.refreshToken) {
      await connectorGateway("token", { connectionId: connection._id, revoked: "MICROSOFT_NO_REFRESH" }).catch(() => undefined);
      throw new Error("CONNECTION_REVOKED: Microsoft no longer accepts this connection. Connect again.");
    }
    let grant: MicrosoftGrant;
    try {
      grant = await tokenRequest({ grant_type: "refresh_token", refresh_token: tokens.refreshToken });
    } catch (error) {
      if (/CONNECTION_REVOKED|MICROSOFT_ADMIN_CONSENT/.test(String(error)))
        await connectorGateway("token", { connectionId: connection._id, revoked: "MICROSOFT_REFRESH_REFUSED" }).catch(() => undefined);
      throw error;
    }
    tokens = tokensOf(grant, tokens);
    // The rotated refresh token must be kept, or the next refresh fails.
    await connectorGateway("token", { connectionId: connection._id, token: sealTokens(tokens, connection.accountId, "microsoft") });
  }

  async function accessToken() {
    if (!tokens.expiresAt || tokens.expiresAt - REFRESH_AHEAD_MS < Date.now()) await refresh();
    return tokens.accessToken;
  }

  async function request<T>(method: Method, path: string, json?: unknown, options: RequestOptions = {}): Promise<T> {
    const url = path.startsWith("https://") ? path : `${GRAPH}${path}`;
    // The person's token goes along, so a kept "next page" address is only followed to Microsoft.
    if (new URL(url).origin !== new URL(GRAPH).origin) throw new Error("MICROSOFT_ADDRESS_REFUSED");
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
            ...(json !== undefined ? { "content-type": "application/json" } : options.contentType ? { "content-type": options.contentType } : {}),
            ...options.headers,
          },
          ...(json !== undefined ? { body: JSON.stringify(json) } : options.body !== undefined ? { body: options.body } : {}),
          signal: AbortSignal.timeout(options.raw ? DOWNLOAD_TIMEOUT_MS : TIMEOUT_MS),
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
      const detail = (await response.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      const code = detail.error?.code ?? String(response.status);
      if (response.status === 429 || response.status === 503 && response.headers.get("retry-after")) {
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
        await connectorGateway("token", { connectionId: connection._id, revoked: "MICROSOFT_UNAUTHORIZED" }).catch(() => undefined);
        throw new Error("CONNECTION_REVOKED: Microsoft no longer accepts this connection. Connect again.");
      }
      if (response.status >= 500 && method === "GET" && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        continue;
      }
      throw new GraphError(response.status, code, `MICROSOFT_${response.status}: ${detail.error?.message ?? code}`.slice(0, 300));
    }
  }

  const ITEM_FIELDS = "id,name,eTag,cTag,size,webUrl,lastModifiedDateTime,file,folder,deleted,parentReference";
  const item = (itemId: string) => `/me/drive/items/${encodeURIComponent(itemId)}`;

  return {
    request,
    accessToken,
    me: () => request<{ id: string; mail?: string; userPrincipalName?: string; displayName?: string }>("GET", "/me?$select=id,mail,userPrincipalName,displayName"),
    item: (itemId: string) => request<DriveItem>("GET", `${item(itemId)}?$select=${ITEM_FIELDS}`),
    /** Folders and files in the person's drive whose name matches, as OneDrive's own search finds them. */
    searchItems: async (term: string) =>
      (await request<{ value?: DriveItem[] }>("GET", `/me/drive/root/search(q='${encodeURIComponent(term.replace(/'/g, "''"))}')?$select=${ITEM_FIELDS}&$top=50`)).value ?? [],
    /** The same, inside one folder. */
    searchInside: async (folderId: string, term: string) =>
      (await request<{ value?: DriveItem[] }>("GET", `${item(folderId)}/search(q='${encodeURIComponent(term.replace(/'/g, "''"))}')?$select=${ITEM_FIELDS}&$top=25`)).value ?? [],
    /** The person's own drive: what names it (oneDriveIdentity). */
    drive: () => request<{ id: string; driveType?: string; webUrl?: string }>("GET", "/me/drive?$select=id,driveType,webUrl"),
    children: async (itemId: string, limit = 200) =>
      (await request<{ value?: DriveItem[] }>("GET", `${item(itemId)}/children?$select=${ITEM_FIELDS}&$top=${Math.min(limit, 200)}`)).value ?? [],
    /** Everything a folder holds, page after page, up to `max` (a folder walk, folder-walk.ts). */
    allChildren: async (itemId: string, max = 10_000) => {
      const found: DriveItem[] = [];
      let next: string | null = `${item(itemId)}/children?$select=${ITEM_FIELDS}&$top=200`;
      while (next && found.length < max) {
        const page: { value?: DriveItem[]; "@odata.nextLink"?: string } = await request("GET", next);
        found.push(...(page.value ?? []));
        const link = page["@odata.nextLink"];
        next = link && link.startsWith(`${GRAPH}/`) ? link : null;
      }
      return { items: found.slice(0, max), more: Boolean(next) || found.length > max };
    },
    /** The file's bytes. Graph answers with a redirect to a short-lived download address, which fetch follows. */
    download: async (itemId: string) => {
      const response = await request<Response>("GET", `${item(itemId)}/content`, undefined, { raw: true });
      return new Uint8Array(await response.arrayBuffer());
    },
    /**
     * Writes new bytes only if the file is still the version Spectra read
     * (its eTag), so an edit made meanwhile is merged, never overwritten.
     * Files over 4 MB go through an upload session.
     */
    upload: async (itemId: string, bytes: Uint8Array, eTag: string | undefined): Promise<DriveItem> => {
      const ifMatch = eTag ? { "if-match": eTag } : undefined;
      try {
        if (bytes.byteLength <= 4 * 1024 * 1024)
          return await request<DriveItem>("PUT", `${item(itemId)}/content`, undefined, {
            body: bytes as unknown as BodyInit, contentType: "application/octet-stream", headers: ifMatch,
          });
        const session = await request<{ uploadUrl: string }>("POST", `${item(itemId)}/createUploadSession`,
          { item: { "@microsoft.graph.conflictBehavior": "replace" } }, { headers: ifMatch });
        const CHUNK = 5 * 320 * 1024 * 4;
        let answer: DriveItem | undefined;
        for (let start = 0; start < bytes.byteLength; start += CHUNK) {
          const end = Math.min(bytes.byteLength, start + CHUNK);
          // The session's address carries its own authorisation and takes no bearer token.
          const response = await fetch(session.uploadUrl, {
            method: "PUT",
            headers: { "content-range": `bytes ${start}-${end - 1}/${bytes.byteLength}`, "content-length": String(end - start) },
            body: bytes.slice(start, end) as unknown as BodyInit,
            signal: AbortSignal.timeout(60_000),
          });
          if (response.status === 412) throw new GraphError(412, "preconditionFailed", "MICROSOFT_412");
          if (!response.ok) throw new GraphError(response.status, "uploadFailed", `MICROSOFT_${response.status}: upload`);
          if (response.status === 200 || response.status === 201) answer = (await response.json()) as DriveItem;
        }
        if (!answer) throw new GraphError(500, "uploadIncomplete", "MICROSOFT_500: upload incomplete");
        return answer;
      } catch (error) {
        // Someone saved in Word since Spectra read it: start over from the new version.
        if (error instanceof GraphError && (error.status === 412 || error.code === "preconditionFailed")) throw new Error("CONNECTOR_REMOTE_MOVED");
        throw error;
      }
    },
    /** A new, empty file in the drive's root (or a folder), for a work sent to OneDrive. */
    createFile: (name: string, bytes: Uint8Array, parentId?: string) =>
      request<DriveItem>("PUT", `/me/drive/items/${encodeURIComponent(parentId ?? "root")}:/${encodeURIComponent(name)}:/content?@microsoft.graph.conflictBehavior=rename`,
        undefined, { body: bytes as unknown as BodyInit, contentType: "application/octet-stream" }),
    rename: (itemId: string, name: string) => request<DriveItem>("PATCH", item(itemId), { name }),
    deleteItem: (itemId: string) => request("DELETE", item(itemId)),
    /** The drive's change list from a saved cursor (a full delta link), or from now when there is none. */
    delta: (link: string | null) =>
      request<{ value?: DriveItem[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string }>(
        "GET", link ?? `/me/drive/root/delta?$select=${ITEM_FIELDS}&token=latest`),
    subscribe: (input: { resource: string; notificationUrl: string; clientState: string; expiresAt: number; changeType?: string }) =>
      request<{ id: string; expirationDateTime: string }>("POST", "/subscriptions", {
        changeType: input.changeType ?? "updated",
        notificationUrl: input.notificationUrl,
        lifecycleNotificationUrl: input.notificationUrl,
        resource: input.resource,
        expirationDateTime: new Date(input.expiresAt).toISOString(),
        clientState: input.clientState,
      }),
    renewSubscription: (id: string, expiresAt: number) =>
      request<{ id: string; expirationDateTime: string }>("PATCH", `/subscriptions/${encodeURIComponent(id)}`, {
        expirationDateTime: new Date(expiresAt).toISOString(),
      }),
    unsubscribe: (id: string) => request("DELETE", `/subscriptions/${encodeURIComponent(id)}`),
  };
}

export type GraphClient = ReturnType<typeof graphClient>;

/** Gone or no longer ours, said the way the binding row understands. */
export function graphRemoteError(error: unknown): never {
  if (error instanceof GraphError) {
    if (error.status === 404) throw new Error("REMOTE_GONE: The OneDrive file was deleted or Spectra lost access to it.");
    if (error.status === 403) throw new Error("REMOTE_FORBIDDEN: Spectra can't edit this OneDrive file. Pick it again in Spectra.");
    if (error.status === 423) throw new Error("RATE_LIMITED:60");
  }
  throw error;
}

/** The kind of link a OneDrive file makes, by its name. */
export type OneDriveKind = "onedrive_docx" | "onedrive_xlsx" | "onedrive_pptx";
export function kindOfName(name: string | undefined): OneDriveKind | undefined {
  const extension = name?.toLowerCase().match(/\.([a-z]+)$/)?.[1];
  return extension === "docx" ? "onedrive_docx" : extension === "xlsx" ? "onedrive_xlsx" : extension === "pptx" ? "onedrive_pptx" : undefined;
}
