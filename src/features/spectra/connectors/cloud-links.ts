"use client";

import { requestSpectra } from "../data/request";

/*
 * The browser's side of cloud links: what each provider is called, which
 * works it fits, and the app routes that make a link. Sync itself runs on the
 * server; nothing here holds a token beyond the Picker's short one.
 */

export type CloudProvider = "notion" | "google";
export type CloudKind = "notion_page" | "google_doc" | "google_sheet" | "google_slides";

export type CloudConnection = {
  _id: string;
  provider: CloudProvider;
  label: string;
  iconUrl?: string;
  state: "active" | "revoked";
  errorCode?: string;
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

export const PROVIDER_NAME: Record<CloudProvider, string> = { notion: "Notion", google: "Google" };

export const KIND_NAME: Record<CloudKind, string> = {
  notion_page: "Notion",
  google_doc: "Google Docs",
  google_sheet: "Google Sheets",
  google_slides: "Google Slides",
};

/** The cloud places a work of this type can sync with. */
export const KINDS_FOR_TYPE: Record<string, CloudKind[]> = {
  document: ["notion_page", "google_doc"],
  sheets: ["google_sheet"],
  presentation: ["google_slides"],
};

export const providerOfKind = (kind: CloudKind): CloudProvider => (kind === "notion_page" ? "notion" : "google");

export function connectHref(provider: CloudProvider, returnTo: string) {
  return `/api/spectra/connectors/${provider}/connect?return=${encodeURIComponent(returnTo)}`;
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

export function searchNotionPages(connectionId: string, query: string, cursor?: string | null) {
  return post<{ pages: NotionPageChoice[]; cursor: string | null }>(
    "/api/spectra/connectors/notion/search",
    { connectionId, query, ...(cursor ? { cursor } : {}) },
    "Notion didn't answer. Try again.",
  );
}

/** A new linked work from a page or file. */
export function importCloud(input: { provider: CloudProvider; connectionId: string; externalId: string; parentNodeId?: string | null }) {
  return post<{ workId: string }>(
    `/api/spectra/connectors/${input.provider}/link`,
    {
      mode: "import",
      connectionId: input.connectionId,
      ...(input.provider === "notion" ? { pageId: input.externalId } : { fileId: input.externalId }),
      ...(input.parentNodeId ? { parentNodeId: input.parentNodeId } : {}),
    },
    "That couldn't be brought in. Try again.",
  );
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

type PickerConfig = { accessToken: string; developerKey: string; appId: string };
type PickedDoc = { id: string; name?: string; mimeType?: string };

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

/** How a link stands, in a few words for its menu row. */
export function bindingStatus(binding: CloudBinding, now = Date.now()) {
  if (binding.connectionState !== "active") return "Reconnect to keep syncing";
  if (binding.state === "parked") return binding.lastError ? "Paused: needs a look" : "Paused";
  if (binding.state === "sending" || binding.state === "waiting" || binding.pull || binding.push) return "Syncing…";
  if (!binding.syncedAt) return "Waiting for the first sync";
  const minutes = Math.round((now - binding.syncedAt) / 60_000);
  if (minutes < 1) return "Synced just now";
  if (minutes < 60) return `Synced ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Synced ${hours} h ago`;
  return `Synced ${new Date(binding.syncedAt).toLocaleDateString()}`;
}
