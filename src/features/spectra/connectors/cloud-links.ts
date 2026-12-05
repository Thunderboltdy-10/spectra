"use client";

import { cueFromBinding } from "../sync/states";
import { requestSpectra } from "../data/request";

/*
 * The browser's side of cloud links: what each provider is called, which
 * works it fits, and the app routes that make a link. Sync itself runs on the
 * server; nothing here holds a token beyond the Picker's short one.
 */

export type CloudProvider = "notion" | "google" | "microsoft";
export type CloudKind = "notion_page" | "google_doc" | "google_sheet" | "google_slides" | "onedrive_docx" | "onedrive_xlsx" | "onedrive_pptx";
export type Ability = "files" | "calendar" | "mail" | "tasks";
export type AbilityState = "off" | "on" | "needs_permission" | "not_yet";
export type ConnectionColour = "blue" | "green" | "violet" | "orange" | "red" | "yellow";
export const CONNECTION_PALETTE: readonly ConnectionColour[] = ["blue", "green", "violet", "orange", "red", "yellow"];

export type CloudConnection = {
  _id: string;
  provider: CloudProvider;
  label: string;
  /** "Google · school": what the person calls it; shown everywhere it appears. */
  nickname: string;
  colour?: ConnectionColour;
  abilities: Record<Ability, AbilityState>;
  iconUrl?: string;
  state: "active" | "revoked";
  errorCode?: string;
  /** Past its daily budget: automatic syncs carry on at this time. */
  waitingUntil?: number;
  createdAt: number;
};

export type CloudBinding = {
  _id: string;
  provider: CloudProvider;
  kind: CloudKind;
  externalUrl?: string;
  externalTitle?: string;
  connectionLabel: string;
  connectionState: string;
  state: "waiting" | "sending" | "parked" | "settled";
  pull: boolean;
  push: boolean;
  syncedAt?: number;
  lastError?: string;
  note?: string;
};

export const PROVIDER_NAME: Record<CloudProvider, string> = { notion: "Notion", google: "Google", microsoft: "Microsoft" };

export const KIND_NAME: Record<CloudKind, string> = {
  notion_page: "Notion",
  google_doc: "Google Docs",
  google_sheet: "Google Sheets",
  google_slides: "Google Slides",
  onedrive_docx: "Word in OneDrive",
  onedrive_xlsx: "Excel in OneDrive",
  onedrive_pptx: "PowerPoint in OneDrive",
};

/** The cloud places a work of this type can sync with. */
export const KINDS_FOR_TYPE: Record<string, CloudKind[]> = {
  document: ["notion_page", "google_doc"],
  sheets: ["google_sheet"],
  presentation: ["google_slides"],
};

export const providerOfKind = (kind: CloudKind): CloudProvider =>
  kind === "notion_page" ? "notion" : kind.startsWith("onedrive_") ? "microsoft" : "google";

/** The provider's own sign-in; Microsoft is asked only for `abilities`, and `connectionId` adds them to that account. */
export function connectHref(provider: CloudProvider, returnTo: string, options: { abilities?: readonly Ability[]; connectionId?: string; browse?: boolean } = {}) {
  // Signing in again to an account already here (more permissions, a lapsed token) comes back
  // marked, so the page says it's done instead of asking to name a new connection.
  let back = returnTo;
  if (options.connectionId) {
    const url = new URL(returnTo, "http://spectra.local");
    url.searchParams.set("again", "1");
    back = `${url.pathname}${url.search}${url.hash}`;
  }
  const query = new URLSearchParams({ return: back });
  if (options.browse) query.set("browse", "1");
  if (options.abilities?.length) query.set("abilities", options.abilities.join(","));
  if (options.connectionId) query.set("connection", options.connectionId);
  return `/api/spectra/connectors/${provider}/connect?${query.toString()}`;
}

/** Where to come back to after a provider's own sign-in screen. */
export function hereForReturn() {
  if (typeof window === "undefined") return "/";
  const url = new URL(window.location.href);
  url.searchParams.delete("connector");
  return `${url.pathname}${url.search}`;
}

const FAILURES: Array<[RegExp, string]> = [
  [/ALREADY_LINKED/, ""],
  [/WORK_TYPE_UNSUPPORTED/, "This kind of work can't sync there."],
  [/CONNECTION_NOT_FOUND|CONNECTOR_REAUTH/, "That connection needs signing in again. Reconnect it from your profile."],
  [/REMOTE_GONE/, ""],
  [/REMOTE_FORBIDDEN|REMOTE_INVALID/, ""],
  [/CONNECTOR_UNCONFIGURED/, "This isn't set up on this Spectra yet."],
  [/WORK_TOO_LARGE/, "That file is too large to sync."],
];

async function failureOf(response: Response, fallback: string) {
  if (response.status === 401) return "Sign in again to continue.";
  const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } | string } | null;
  const error = typeof body?.error === "string" ? { code: body.error, message: "" } : body?.error;
  const raw = `${error?.code ?? ""}: ${error?.message ?? ""}`;
  for (const [test, copy] of FAILURES) {
    if (!test.test(raw)) continue;
    return copy || error?.message || fallback;
  }
  return error?.code && error.code !== "INTERNAL_ERROR" && error.message ? error.message : fallback;
}

async function post<T>(path: string, body: Record<string, unknown>, fallback: string): Promise<T> {
  const response = await requestSpectra(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await failureOf(response, fallback));
  return (await response.json()) as T;
}

export type NotionPageChoice = { id: string; title: string; url?: string; editedAt?: string; icon?: string; inDatabase?: boolean };

export type NotionTreePage = { id: string; title: string; icon?: string; editedAt?: string; parentId?: string; group?: string };
export type NotionTreeContainer = { id: string; title: string; kind: "database" | "page" };

/** Every page shared with Spectra, with the database and group each sits in, so the Add sheet can browse it like folders. */
export function notionTree(connectionId: string) {
  return post<{ pages: NotionTreePage[]; containers: NotionTreeContainer[]; more: boolean }>(
    "/api/spectra/connectors/notion/tree",
    { connectionId },
    "Notion didn't answer. Try again.",
  );
}

export function searchNotionPages(connectionId: string, query: string, cursor?: string | null) {
  return post<{ pages: NotionPageChoice[]; cursor: string | null }>(
    "/api/spectra/connectors/notion/search",
    { connectionId, query, ...(cursor ? { cursor } : {}) },
    "Notion didn't answer. Try again.",
  );
}

/** A new work from a page or file: linked (Sync), or Spectra's own (`copy`). */
export function importCloud(input: { provider: CloudProvider; connectionId: string; externalId: string; parentNodeId?: string | null; copy?: boolean }) {
  return post<{ workId: string; reused?: boolean }>(
    `/api/spectra/connectors/${input.provider}/link`,
    {
      mode: "import",
      connectionId: input.connectionId,
      ...(input.provider === "notion" ? { pageId: input.externalId } : input.provider === "microsoft" ? { itemIds: [input.externalId] } : { fileId: input.externalId }),
      ...(input.parentNodeId ? { parentNodeId: input.parentNodeId } : {}),
      ...(input.copy ? { copy: true } : {}),
    },
    "That couldn't be brought in. Try again.",
  );
}

type TreeStep = {
  added: number;
  skipped: number;
  folders: number;
  folderNodeId: string | null;
  sourceMountId: string | null;
  rootNodeId?: string;
  next: unknown[] | null;
};

/**
 * A Notion page with its subpages, as a synced folder (a page without any is
 * just a page). Big trees take several requests; `onStep` hears each one, so
 * the sheet can count up while it works.
 */
export async function importNotionTree(
  /** `scan`: a tree already synced, walked again for what's new. */
  input: { connectionId: string; pageId: string; parentNodeId?: string | null; copy?: boolean; scan?: boolean },
  onStep?: (added: number) => void,
) {
  let added = 0;
  let skipped = 0;
  let step = null as TreeStep | null;
  for (let round = 0; round < 40; round += 1) {
    step = await post<TreeStep>(
      "/api/spectra/connectors/notion/link",
      {
        mode: "tree",
        connectionId: input.connectionId,
        pageId: input.pageId,
        ...(input.parentNodeId ? { parentNodeId: input.parentNodeId } : {}),
        ...(input.copy ? { copy: true } : {}),
        ...(input.scan ? { scan: true } : {}),
        ...(step?.next ? { queue: step.next, sourceMountId: step.sourceMountId ?? undefined, rootNodeId: step.rootNodeId } : {}),
      },
      "That page couldn't be brought in. Try again.",
    );
    added += step.added;
    skipped += step.skipped;
    onStep?.(added);
    if (!step.next) break;
  }
  return { added, skipped, folderNodeId: step?.folderNodeId ?? null, more: Boolean(step?.next) };
}

/** A Drive folder's Docs, Sheets and Slides, once, into a Library folder of its name. */
export function importDriveFolder(input: { connectionId: string; folderId: string; parentNodeId?: string | null; copy?: boolean }) {
  return post<{ added: number; folderNodeId: string | null; skipped?: number }>(
    "/api/spectra/connectors/google/link",
    {
      mode: "folder",
      connectionId: input.connectionId,
      fileId: input.folderId,
      ...(input.parentNodeId ? { parentNodeId: input.parentNodeId } : {}),
      ...(input.copy ? { copy: true } : {}),
    },
    "That folder couldn't be brought in. Try again.",
  );
}

/** A OneDrive folder's Word, Excel and PowerPoint files, as a synced folder (or copies). */
export function importOneDriveFolder(input: { connectionId: string; folderId: string; parentNodeId?: string | null; copy?: boolean }) {
  return post<{ added: number; folderNodeId: string | null; skipped?: number }>(
    "/api/spectra/connectors/microsoft/link",
    {
      mode: "folder",
      connectionId: input.connectionId,
      itemId: input.folderId,
      ...(input.parentNodeId ? { parentNodeId: input.parentNodeId } : {}),
      ...(input.copy ? { copy: true } : {}),
    },
    "That folder couldn't be brought in. Try again.",
  );
}

/* ---------------------------------------------------------------- OneDrive */

export type OneDriveEntry = { id: string; name: string; folder: boolean; kind?: CloudKind; count?: number };

const ONEDRIVE_KIND: Record<string, CloudKind> = { docx: "onedrive_docx", xlsx: "onedrive_xlsx", pptx: "onedrive_pptx" };
const tokens = new Map<string, { token: string; until: number }>();

/** A short-lived Graph token for this account, kept in memory only and asked again before it runs out. */
async function graphToken(connectionId: string) {
  const kept = tokens.get(connectionId);
  if (kept && kept.until > Date.now()) return kept.token;
  const response = await requestSpectra(`/api/spectra/connectors/microsoft/picker?connection=${encodeURIComponent(connectionId)}`, { cache: "no-store" });
  if (!response.ok) throw new Error(await failureOf(response, "OneDrive didn't answer. Try again."));
  const { accessToken } = (await response.json()) as { accessToken: string };
  tokens.set(connectionId, { token: accessToken, until: Date.now() + 40 * 60_000 });
  return accessToken;
}

/**
 * One OneDrive folder's folders and Office files, read by the browser straight
 * from Microsoft (03, Decisions): nothing passes through Spectra.
 */
export async function listOneDrive(connectionId: string, folderId: string | null): Promise<OneDriveEntry[]> {
  const token = await graphToken(connectionId);
  const path = folderId ? `/me/drive/items/${encodeURIComponent(folderId)}/children` : "/me/drive/root/children";
  const response = await fetch(`https://graph.microsoft.com/v1.0${path}?$select=id,name,folder,file&$top=200&$orderby=name`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (response.status === 401) tokens.delete(connectionId);
  if (!response.ok) throw new Error(response.status === 404 ? "That folder isn't in OneDrive anymore." : "OneDrive didn't answer. Try again.");
  const body = (await response.json()) as { value?: Array<{ id: string; name: string; folder?: { childCount?: number }; file?: unknown }> };
  return (body.value ?? []).flatMap((item): OneDriveEntry[] => {
    if (item.folder) return [{ id: item.id, name: item.name, folder: true, count: item.folder.childCount }];
    const kind = ONEDRIVE_KIND[item.name.split(".").pop()?.toLowerCase() ?? ""];
    return kind ? [{ id: item.id, name: item.name, folder: false, kind }] : [];
  });
}

/** A new page or file for this work, linked; the first sync fills it. */
export function exportCloud(input: { kind: CloudKind; connectionId: string; workId: string; title: string; parentPageId?: string }) {
  const provider = providerOfKind(input.kind);
  return post<{ url?: string }>(
    `/api/spectra/connectors/${provider}/link`,
    {
      mode: "export",
      connectionId: input.connectionId,
      workId: input.workId,
      title: input.title,
      ...(provider === "google" ? { kind: input.kind } : { parentPageId: input.parentPageId }),
    },
    "The link couldn't be made. Try again.",
  );
}

/* ------------------------------------------------------------ Google Picker */

type PickerConfig = { accessToken: string; developerKey: string; appId: string; browse?: { offered: boolean; allowed: boolean } };
type PickedDoc = { id: string; name?: string; mimeType?: string };
export type DrivePick = { id: string; name: string; folder: boolean; kind?: CloudKind };

const PICKER_MIMES = [
  "application/vnd.google-apps.document",
  "application/vnd.google-apps.spreadsheet",
  "application/vnd.google-apps.presentation",
].join(",");

let pickerScript: Promise<void> | null = null;

function loadPicker() {
  pickerScript ??= new Promise<void>((resolve, reject) => {
    const ready = () => {
      const gapi = (window as unknown as { gapi?: { load: (name: string, done: () => void) => void } }).gapi;
      if (!gapi) return reject(new Error("Google's file picker didn't load."));
      gapi.load("picker", () => resolve());
    };
    if ((window as unknown as { gapi?: unknown }).gapi) return ready();
    const script = document.createElement("script");
    script.src = "https://apis.google.com/js/api.js";
    script.async = true;
    script.onload = ready;
    script.onerror = () => {
      pickerScript = null;
      reject(new Error("Google's file picker didn't load. Check the connection and try again."));
    };
    document.head.appendChild(script);
  });
  return pickerScript;
}

/**
 * Google's own picker. A file chosen there is shared with Spectra (drive.file)
 * and nothing else in the Drive is. Resolves with nothing when it is closed.
 */
export async function pickGoogleFile(connectionId: string, kinds: CloudKind[] = ["google_doc", "google_sheet", "google_slides"]): Promise<PickedDoc | null> {
  const response = await requestSpectra(`/api/spectra/connectors/google/picker?connection=${encodeURIComponent(connectionId)}`, { cache: "no-store" });
  if (!response.ok) throw new Error(await failureOf(response, "Google didn't answer. Try again."));
  const config = (await response.json()) as PickerConfig;
  await loadPicker();
  const google = (window as unknown as { google: { picker: Record<string, any> } }).google; // eslint-disable-line @typescript-eslint/no-explicit-any -- Google's picker has no types here
  const mimes = kinds.length === 3 ? PICKER_MIMES : kinds.map((kind) => PICKER_MIMES.split(",")[["google_doc", "google_sheet", "google_slides"].indexOf(kind)]).join(",");
  return new Promise<PickedDoc | null>((resolve) => {
    const view = new google.picker.DocsView(google.picker.ViewId.DOCS).setMimeTypes(mimes).setMode(google.picker.DocsViewMode.LIST);
    const picker = new google.picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(config.accessToken)
      .setDeveloperKey(config.developerKey)
      .setAppId(config.appId)
      .setOrigin(window.location.origin)
      .setCallback((data: { action: string; docs?: PickedDoc[] }) => {
        if (data.action === google.picker.Action.PICKED) resolve(data.docs?.[0] ?? null);
        else if (data.action === google.picker.Action.CANCEL) resolve(null);
      })
      .build();
    picker.setVisible(true);
  });
}

const KIND_OF_MIME: Record<string, CloudKind> = {
  "application/vnd.google-apps.document": "google_doc",
  "application/vnd.google-apps.spreadsheet": "google_sheet",
  "application/vnd.google-apps.presentation": "google_slides",
};

const driveTokens = new Map<string, { config: PickerConfig; until: number }>();

async function driveConfig(connectionId: string, fresh = false) {
  const kept = driveTokens.get(connectionId);
  if (!fresh && kept && kept.until > Date.now()) return kept.config;
  const response = await requestSpectra(`/api/spectra/connectors/google/picker?connection=${encodeURIComponent(connectionId)}`, { cache: "no-store" });
  if (!response.ok) throw new Error(await failureOf(response, "Google didn't answer. Try again."));
  const config = (await response.json()) as PickerConfig;
  driveTokens.set(connectionId, { config, until: Date.now() + 40 * 60_000 });
  return config;
}

/** Whether this Google account lets Spectra list its whole Drive, and whether this Spectra offers it. */
export async function driveAccess(connectionId: string) {
  const config = await driveConfig(connectionId);
  return { offered: !!config.browse?.offered, allowed: !!config.browse?.allowed, picker: !!config.developerKey };
}

/**
 * One Drive folder's folders, Docs, Sheets and Slides, read by the browser
 * straight from Google with the account's own short-lived token. Listing
 * copies nothing: a file comes into Spectra only once it is picked.
 */
export async function listDrive(connectionId: string, folderId: string | null): Promise<DrivePick[]> {
  const { accessToken } = await driveConfig(connectionId);
  const mimes = [...PICKER_MIMES.split(","), "application/vnd.google-apps.folder"].map((mime) => `mimeType = '${mime}'`).join(" or ");
  const q = `'${(folderId ?? "root").replace(/'/g, "")}' in parents and trashed = false and (${mimes})`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent("files(id,name,mimeType)")}&orderBy=${encodeURIComponent("folder,name")}&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  const response = await fetch(url, { headers: { authorization: `Bearer ${accessToken}` } });
  if (response.status === 401) driveTokens.delete(connectionId);
  if (!response.ok) throw new Error(response.status === 404 ? "That folder isn't in Drive anymore." : "Drive didn't answer. Try again.");
  const body = (await response.json()) as { files?: Array<{ id: string; name: string; mimeType: string }> };
  return (body.files ?? []).map((file) => ({
    id: file.id,
    name: file.name || "Untitled",
    folder: file.mimeType === "application/vnd.google-apps.folder",
    kind: KIND_OF_MIME[file.mimeType],
  }));
}

/**
 * Drive's own picker for the Add sheet: several files and folders at once.
 * Resolves with what was picked, or nothing when it is closed.
 */
export async function pickDriveItems(connectionId: string): Promise<DrivePick[]> {
  const config = await driveConfig(connectionId, true);
  if (!config.developerKey) throw new Error("Google's file picker isn't set up on this Spectra.");
  await loadPicker();
  const google = (window as unknown as { google: { picker: Record<string, any> } }).google; // eslint-disable-line @typescript-eslint/no-explicit-any -- Google's picker has no types here
  return new Promise<DrivePick[]>((resolve) => {
    const view = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setMimeTypes(`${PICKER_MIMES},application/vnd.google-apps.folder`)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMode(google.picker.DocsViewMode.LIST);
    const picker = new google.picker.PickerBuilder()
      .addView(view)
      .enableFeature(google.picker.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(config.accessToken)
      .setDeveloperKey(config.developerKey)
      .setAppId(config.appId)
      .setOrigin(window.location.origin)
      .setCallback((data: { action: string; docs?: PickedDoc[] }) => {
        if (data.action === google.picker.Action.PICKED)
          resolve((data.docs ?? []).map((doc) => ({
            id: doc.id,
            name: doc.name || "Untitled",
            folder: doc.mimeType === "application/vnd.google-apps.folder",
            kind: doc.mimeType ? KIND_OF_MIME[doc.mimeType] : undefined,
          })));
        else if (data.action === google.picker.Action.CANCEL) resolve([]);
      })
      .build();
    picker.setVisible(true);
  });
}

/** How a link stands, in a few words for its menu row. */
export function bindingStatus(binding: CloudBinding, now = Date.now()) {
  // The six states' words (sync/states.ts), so a link reads as the Library's rows do.
  const cue = cueFromBinding(binding);
  if (cue.state === "no-access") return "No access: reconnect to keep syncing";
  if (cue.state === "needs-you") return "Needs you";
  if (cue.state === "paused") return "Paused";
  if (cue.state === "syncing") return "Syncing";
  if (!binding.syncedAt) return "Waiting for the first sync";
  const minutes = Math.round((now - binding.syncedAt) / 60_000);
  if (minutes < 1) return "Synced just now";
  if (minutes < 60) return `Synced ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Synced ${hours} h ago`;
  return `Synced ${new Date(binding.syncedAt).toLocaleDateString()}`;
}
