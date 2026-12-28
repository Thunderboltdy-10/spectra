import * as z from "zod";
import { queryPermission } from "./network-permission";
import { humanizePublicFailure } from "./humanize";
import { accountStorageMatches, accountStorageRevision, assertAccountStorageRevision } from "@/lib/account-storage-scope";
import { BRIDGE_HTTP_ORIGIN } from "../../../../shared/bridge-port";

export const BRIDGE_URL = BRIDGE_HTTP_ORIGIN;
export const BRIDGE_PROTOCOL_VERSION = "1.0";
/** Health/status must not block revoke, pairing UI, or Saved/Queued truth. */
export const BRIDGE_REQUEST_TIMEOUT_MS = 2500;
/** A status read waits for the journal, which a long sync can hold for a moment. */
export const BRIDGE_STATUS_TIMEOUT_MS = 8000;
/** An explicit OneNote open can wait for an in-flight native page read. */
const BRIDGE_ONENOTE_OPEN_TIMEOUT_MS = 65_000;
/** Folder selection waits for the user to choose or cancel in the native picker. */
export const BRIDGE_FOLDER_PICKER_TIMEOUT_MS = 5 * 60 * 1000;

export function bridgeRequestSignal(
  signal?: AbortSignal | null,
  timeoutMs = BRIDGE_REQUEST_TIMEOUT_MS,
) {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeout;
  if (typeof AbortSignal.any === "function")
    return AbortSignal.any([signal, timeout]);
  return timeout;
}

const healthSchema = z
  .object({
    version: z.string(),
    paired: z.boolean(),
    protocolVersion: z.string(),
    port: z.number().optional(),
    bindError: z.string().nullable().optional(),
    /** Disconnected on purpose on this computer (or removed in Spectra): wait for a person to connect it again. */
    disconnectedHere: z.boolean().optional(),
    /** Spectra for desktop has downloaded this version and installs it on restart. */
    updateReady: z.string().optional(),
  })
  .passthrough();
export type BridgeHealth = z.infer<typeof healthSchema>;
const mountSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    // A kind this page does not know yet (from a newer Bridge) reads as a folder
    // rather than failing the whole status.
    selectionKind: z.enum(["file", "folder", "onenote"]).optional().catch(undefined),
    state: z.string(),
    detail: z.string(),
    synced: z.number().optional().default(0),
    total: z.number().optional().default(0),
    doubleSyncRisk: z.boolean().optional().default(false),
    /** "Documents › Biology": built on the computer, never sent to the cloud. */
    friendlyPath: z.string().optional().default(""),
    paused: z.boolean().optional().default(false),
    lastSyncAt: z.number().nullable().optional(),
    /** Files the folder holds that Spectra leaves out, each with why (Spectra for desktop after 0.1.3). */
    notIncluded: z
      .array(z.object({ path: z.string(), reason: z.string() }).passthrough())
      .optional()
      .default([])
      .catch([]),
  })
  .passthrough();
export type BridgeMount = z.infer<typeof mountSchema>;
const officeFileSchema = z.object({ folder: z.string(), name: z.string() }).passthrough();
export type BridgeOfficeFile = z.infer<typeof officeFileSchema>;
const syncLogSchema = z
  .object({
    at: z.number(),
    folder: z.string(),
    kind: z.string(),
    detail: z.string(),
    repeats: z.number().optional().default(0),
    /** Structured fields (Spectra for desktop after 0.1.3); older Bridges say it all in `detail`. */
    grantId: z.string().optional().catch(undefined),
    path: z.string().optional().catch(undefined),
    count: z.number().optional().catch(undefined),
  })
  .passthrough();
/** One thing Bridge is doing or about to do; an older Bridge lists none. */
const activitySchema = z
  .object({
    id: z.string(),
    grantId: z.string().optional(),
    folder: z.string().optional().default(""),
    path: z.string().optional().default(""),
    direction: z.enum(["toSpectra", "fromSpectra", "scan"]).catch("scan"),
    phase: z.enum(["queued", "running"]).catch("queued"),
    synced: z.number().optional(),
    total: z.number().optional(),
    reason: z.string().optional(),
    startedAt: z.number().optional(),
  })
  .passthrough();
export type BridgeActivity = z.infer<typeof activitySchema>;
export type BridgeSyncLogEntry = z.infer<typeof syncLogSchema>;
const statusSchema = z
  .object({
    version: z.string(),
    protocolVersion: z.string(),
    paired: z.boolean(),
    cloudConnected: z.boolean(),
    deviceId: z.string().nullable().optional(),
    deviceName: z.string().optional().default(""),
    /** Syncing is paused for every folder, from the tray or the Devices page. */
    paused: z.boolean().optional().default(false),
    lastSyncAt: z.number().nullable().optional(),
    mounts: z.array(mountSchema).optional().default([]),
    /** Files Office holds open in a selected folder right now. */
    officeFiles: z.array(officeFileSchema).optional().default([]),
    /** What syncing did lately on this computer, newest first (Bridge 0.1.3+). */
    syncLog: z.array(syncLogSchema).optional().default([]),
    /** What the last update attempt needs to say: it failed, or it is installing. */
    updateNote: z.string().nullable().optional(),
    /** OneNote on this computer (Windows, Bridge 0.3+): installed, and open now. */
    onenote: z
      .object({ available: z.boolean(), running: z.boolean(), reason: z.string().optional(), canOpenPage: z.boolean().optional() })
      .nullable()
      .optional()
      .catch(undefined),
    /** What Bridge is doing and about to do, live (Spectra for desktop after 0.1.3). */
    activity: z.array(activitySchema).optional().default([]).catch([]),
  })
  .passthrough();
export type BridgeStatus = z.infer<typeof statusSchema>;
export type BridgeConnectionState =
  | "connected"
  | "disconnected"
  | "paused"
  | "update-required";
export type BridgeDiscovery =
  | { kind: "running"; health: BridgeHealth }
  | { kind: "not-running" }
  | { kind: "port-taken" }
  /** This device has never connected Bridge, so Spectra does not look for it. */
  | { kind: "not-set-up" };
/** What Files and devices may say. Session pairing is not the same as process liveness. */
export type BridgeReachability =
  | "offline"
  | "not-set-up"
  | "not-running"
  | "port-taken"
  | "update-required"
  | "running"
  | "connected";
export const BRIDGE_SESSION_STORAGE_KEY = "spectra.bridge.session";
export const BRIDGE_STATUS_CACHE_KEY = "spectra.bridge.status";
/**
 * Set on this device the first time someone connects Bridge here. Until then
 * Spectra never probes the local Bridge port: an installed Bridge that is not
 * configured for this app answers without a CORS allowance, so every probe
 * would be a failed browser request on a device that never asked for Bridge.
 */
export const BRIDGE_DISCOVERY_STORAGE_KEY = "spectra.bridge.discovery";

function readStorage(storage: () => Storage, key: string) {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

/** Whether this device has connected Bridge before, so discovery may run. */
export function bridgeDiscoveryEnabled() {
  if (typeof window === "undefined") return false;
  if (readStorage(() => window.localStorage, BRIDGE_DISCOVERY_STORAGE_KEY))
    return true;
  // A device that paired before this flag existed still holds its session.
  const paired =
    readStorage(() => window.localStorage, BRIDGE_SESSION_STORAGE_KEY) ??
    readStorage(() => window.sessionStorage, BRIDGE_SESSION_STORAGE_KEY);
  if (paired) enableBridgeDiscovery();
  return Boolean(paired);
}

/*
 * This computer was removed from Devices on purpose. Spectra then stops joining
 * the Bridge here by itself (it would otherwise come straight back) until the
 * person pairs it again.
 */
const BRIDGE_REMOVED_KEY = "spectra.bridge.removedHere";

export function bridgeRemovedHere() {
  if (typeof window === "undefined") return false;
  return readStorage(() => window.localStorage, BRIDGE_REMOVED_KEY) === "1";
}

export function setBridgeRemovedHere(removed: boolean) {
  if (typeof window === "undefined") return;
  try {
    if (removed) window.localStorage.setItem(BRIDGE_REMOVED_KEY, "1");
    else window.localStorage.removeItem(BRIDGE_REMOVED_KEY);
  } catch {
    /* Without storage the choice lasts for this page. */
  }
}

export function enableBridgeDiscovery() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BRIDGE_DISCOVERY_STORAGE_KEY, "enabled");
  } catch {
    /* Storage can be blocked; discovery then stays per page. */
  }
}

/** The user disconnected this device on purpose: stop looking for Bridge. */
export function disableBridgeDiscovery() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(BRIDGE_DISCOVERY_STORAGE_KEY);
  } catch {
    /* Nothing to forget when storage is blocked. */
  }
}

/** First wait between automatic checks, and the longest wait after failures. */
export const BRIDGE_DISCOVERY_INTERVAL_MS = 15_000;
export const BRIDGE_DISCOVERY_MAX_INTERVAL_MS = 60_000;

/**
 * How long to wait before the next automatic check. A running Bridge is
 * checked at the base interval; each consecutive miss doubles the wait up to
 * the cap, so an absent or misconfigured Bridge is not polled every 15 s.
 */
export function bridgeDiscoveryDelay(consecutiveMisses: number) {
  const misses = Math.max(0, Math.floor(consecutiveMisses));
  return Math.min(
    BRIDGE_DISCOVERY_MAX_INTERVAL_MS,
    BRIDGE_DISCOVERY_INTERVAL_MS * 2 ** Math.min(misses, 10),
  );
}

export function protocolMajor(value: string) {
  const parsed = Number(value.split(".")[0]);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function parseBridgeHealth(body: unknown): BridgeHealth | null {
  const parsed = healthSchema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

/**
 * Distinguishes "Bridge is not running" from "something else owns the port"
 * (WC-1 / BR-8). A healthy JSON object with extra fields is still running
 * (WC-4): unknown keys must not look like a disconnect.
 */
export function interpretHealthPayload(input: {
  networkFailed: boolean;
  httpOk: boolean;
  body: unknown;
}): BridgeDiscovery {
  if (input.networkFailed) return { kind: "not-running" };
  const health = parseBridgeHealth(input.body);
  if (health) return { kind: "running", health };
  if (input.httpOk) return { kind: "port-taken" };
  return { kind: "not-running" };
}

export function presentBridgeReachability(input: {
  online: boolean;
  discovery: BridgeDiscovery;
  sessionPaired: boolean;
}): BridgeReachability {
  if (!input.online) return "offline";
  if (input.discovery.kind === "not-set-up") return "not-set-up";
  if (input.discovery.kind === "not-running") return "not-running";
  if (input.discovery.kind === "port-taken") return "port-taken";
  if (
    protocolMajor(input.discovery.health.protocolVersion) !==
    protocolMajor(BRIDGE_PROTOCOL_VERSION)
  ) {
    return "update-required";
  }
  return input.sessionPaired ? "connected" : "running";
}

export function bridgeReachabilityCopy(kind: BridgeReachability): {
  label: string;
  detail: string;
} {
  if (kind === "offline") {
    return {
      label: "Offline",
      detail:
        "You're offline. Spectra looks for the desktop app again once you're back.",
    };
  }
  if (kind === "not-set-up") {
    return {
      label: "Not connected",
      detail:
        "Connect this computer to work with the files on it.",
    };
  }
  if (kind === "not-running") {
    return {
      label: "Not running",
      detail:
        "Spectra for desktop isn't running. Open it from the Start menu (Applications on a Mac). Already open? Quit it from its icon near the clock and open it again.",
    };
  }
  if (kind === "port-taken") {
    return {
      label: "Blocked",
      detail:
        "Another app is using Spectra for desktop's connection. Quit Spectra from its icon near the clock and open it again.",
    };
  }
  if (kind === "update-required") {
    return {
      label: "Needs an update",
      detail:
        "This Spectra for desktop is too old to connect. Update it, or download it again and open the file.",
    };
  }
  if (kind === "running") {
    return {
      label: "Not connected",
      detail:
        "Spectra for desktop is open. Connect this browser to it to use the files on this computer.",
    };
  }
  return {
    label: "Connected",
    detail:
      "Runs quietly in the background. Files on this computer stay ordinary files.",
  };
}

export function rememberedFolderDetail(kind: BridgeReachability): string {
  if (kind === "offline") {
    return "Spectra remembers this folder. It checks it again once you're back online.";
  }
  if (kind === "running") {
    return "Spectra remembers this folder. Connect this browser to use it.";
  }
  if (kind === "not-set-up") {
    return "Spectra remembers this folder. Connect this computer to use it.";
  }
  if (kind === "port-taken") {
    return "Spectra remembers this folder. It waits until Spectra for desktop can connect.";
  }
  return "Spectra remembers this folder. Open Spectra for desktop to use it.";
}

/** Folder chips must not contradict the Bridge header. */
export function folderChipLabel(input: {
  state: string;
  discoveryFailed: boolean;
  reachability: BridgeReachability;
}): string {
  if (input.reachability === "offline") return "Offline";
  if (input.reachability === "running" || input.reachability === "not-set-up")
    return "Not connected";
  if (input.reachability === "port-taken") return "Blocked";
  if (input.reachability === "update-required") return "Needs an update";
  if (input.discoveryFailed) return "Waiting for Spectra";
  if (input.state === "selected" || input.state === "active") return "Ready";
  if (input.state === "scanning") return "Reading folder";
  if (input.state === "waiting") {
    return input.reachability === "connected"
      ? "Waiting to retry"
      : "Waiting for Spectra for desktop";
  }
  if (input.state === "disconnected") return "Waiting for Spectra for desktop";
  if (input.state === "unavailable") return "Not available";
  if (input.state === "error") return "Needs attention";
  return "Needs attention";
}

export function bridgeDiscoveryMessage(discovery: BridgeDiscovery): string {
  if (discovery.kind === "not-running") {
    return bridgeReachabilityCopy("not-running").detail;
  }
  if (discovery.kind === "port-taken") {
    return bridgeReachabilityCopy("port-taken").detail;
  }
  if (discovery.kind === "not-set-up") {
    return bridgeReachabilityCopy("not-set-up").detail;
  }
  return "";
}

export function pairingFailureMessage(
  error: unknown,
  discovery?: BridgeDiscovery | null,
  online = true,
): string {
  if (!online) return bridgeReachabilityCopy("offline").detail;
  if (discovery && discovery.kind !== "running") {
    return bridgeDiscoveryMessage(discovery);
  }
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  if (/pairing offer expired|pairing expired/i.test(raw)) {
    return "That took too long. Try connecting again.";
  }
  if (/PAIRING_ORIGIN_REFUSED/.test(raw)) {
    return "This Spectra for desktop only connects to spectra.ink. Open Connections there and connect again.";
  }
  if (/PAIRING_CHALLENGE_INVALID/.test(raw)) {
    return "Spectra could not confirm this computer. Connect again from Devices.";
  }
  return humanizePublicFailure(error);
}

/** How long a first look waits while the browser asks whether Spectra may reach this computer. */
const BRIDGE_PERMISSION_WAIT_MS = 45_000;

export async function discoverBridge(signal?: AbortSignal): Promise<BridgeDiscovery> {
  try {
    // While the browser's question is open the request waits on the person;
    // giving up after the usual moment would close it before they can answer.
    const asking = (await queryPermission().catch(() => "unknown")) === "prompt";
    const response = await fetch(`${BRIDGE_URL}/v1/health`, {
      signal: bridgeRequestSignal(signal, asking ? BRIDGE_PERMISSION_WAIT_MS : BRIDGE_REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
    const body = await response.json().catch(() => null);
    return interpretHealthPayload({
      networkFailed: false,
      httpOk: response.ok,
      body,
    });
  } catch {
    return { kind: "not-running" };
  }
}

export async function bridgeHealth(signal?: AbortSignal): Promise<BridgeHealth | null> {
  const discovery = await discoverBridge(signal);
  return discovery.kind === "running" ? discovery.health : null;
}

export function bridgeConnectionState(
  health: BridgeHealth | null,
): BridgeConnectionState {
  if (!health) return "disconnected";
  if (
    protocolMajor(health.protocolVersion) !==
    protocolMajor(BRIDGE_PROTOCOL_VERSION)
  ) {
    return "update-required";
  }
  return health.paired ? "connected" : "disconnected";
}

export function loadBridgeSession() {
  if (typeof window === "undefined") return null;
  if (!accountStorageMatches(accountStorageRevision())) return null;
  return (
    window.localStorage.getItem(BRIDGE_SESSION_STORAGE_KEY) ??
    window.sessionStorage.getItem(BRIDGE_SESSION_STORAGE_KEY)
  );
}

export function persistBridgeSession(token: string) {
  enableBridgeDiscovery();
  window.localStorage.setItem(BRIDGE_SESSION_STORAGE_KEY, token);
  window.sessionStorage.removeItem(BRIDGE_SESSION_STORAGE_KEY);
  window.dispatchEvent(new StorageEvent("storage", { key: BRIDGE_SESSION_STORAGE_KEY }));
}

export function clearBridgeSession() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(BRIDGE_SESSION_STORAGE_KEY);
  window.sessionStorage.removeItem(BRIDGE_SESSION_STORAGE_KEY);
}

export function clearBridgeStatusCache() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(BRIDGE_STATUS_CACHE_KEY);
}

export function loadBridgeStatusCache(): BridgeStatus | null {
  if (typeof window === "undefined") return null;
  if (!accountStorageMatches(accountStorageRevision())) return null;
  try {
    const raw = window.localStorage.getItem(BRIDGE_STATUS_CACHE_KEY);
    if (!raw) return null;
    return statusSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function persistBridgeStatusCache(status: BridgeStatus) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(BRIDGE_STATUS_CACHE_KEY, JSON.stringify(status));
}

/** Bridge answers its own refusals with a sentence; a route it does not know means it is older than this app. */
export const BRIDGE_OUTDATED = "This computer's Spectra for desktop is too old for this. Update it from Devices, then try again.";

/**
 * The session Bridge holds for this browser, or null once it has plainly said
 * there is none. A failed request throws and leaves the session alone: Bridge
 * being slow for a moment must never cost this browser its place.
 */
async function resumeBridgeSession(token: string, revision: string, signal?: AbortSignal) {
  const resume = await fetch(`${BRIDGE_URL}/v1/session/resume`, {
    method: "POST",
    signal: bridgeRequestSignal(signal),
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!accountStorageMatches(revision)) return null;
  if (!resume.ok) throw new Error("Bridge could not check this browser's session.");
  const result = z
    .object({ paired: z.boolean(), sessionToken: z.string().optional() })
    .passthrough()
    .parse(await resume.json());
  if (!accountStorageMatches(revision)) return null;
  if (result.paired && result.sessionToken) {
    persistBridgeSession(result.sessionToken);
    return result.sessionToken;
  }
  clearBridgeSession();
  return null;
}

export async function authorizedBridgeRequest(
  path: string,
  init: RequestInit = {},
  timeoutMs = BRIDGE_REQUEST_TIMEOUT_MS,
) {
  const revision = accountStorageRevision();
  if (!accountStorageMatches(revision)) return null;
  const token = loadBridgeSession();
  if (!token) return null;
  const send = (session: string) => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${session}`);
    return fetch(`${BRIDGE_URL}${path}`, {
      ...init,
      headers,
      signal: bridgeRequestSignal(init.signal ?? undefined, timeoutMs),
      cache: "no-store",
    });
  };
  let response = await send(token);
  if (!accountStorageMatches(revision)) return null;
  if (response.status === 401) {
    // Ask once for the current session. With none, BridgeConnection joins again.
    const current = await resumeBridgeSession(token, revision, init.signal ?? undefined);
    if (!current) return null;
    response = await send(current);
    if (!accountStorageMatches(revision)) return null;
    if (response.status === 401) {
      clearBridgeSession();
      return null;
    }
  }
  if (response.status === 404) throw new Error(BRIDGE_OUTDATED);
  if (!response.ok) {
    const error = await response.text();
    if (!accountStorageMatches(revision)) return null;
    throw new Error(error || "Bridge could not complete the request.");
  }
  return response;
}

export async function bridgeStatus(
  signal?: AbortSignal,
): Promise<BridgeStatus | null> {
  try {
    const revision = accountStorageRevision();
    const response = await authorizedBridgeRequest("/v1/status", { signal }, BRIDGE_STATUS_TIMEOUT_MS);
    const status = response ? statusSchema.parse(await response.json()) : null;
    return accountStorageMatches(revision) ? status : null;
  } catch {
    return null;
  }
}

async function bridgeControl(path: string, body: unknown, missing: string, timeoutMs?: number) {
  const response = await authorizedBridgeRequest(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  }, timeoutMs);
  if (!response) throw new Error(missing);
}

/** Lets Spectra's server start this computer's own Codex or Claude Code, or stops it. */
export function setBridgeAgentHub(enabled: boolean) {
  return bridgeControl("/v1/agent/hub", { enabled }, "Connect this computer first.");
}

/** Pause or resume syncing for every folder on this computer. */
export function pauseBridgeSync(paused: boolean) {
  return bridgeControl("/v1/sync/pause", { paused }, "Connect this computer before pausing syncing.");
}

/** Pause or resume one folder on this computer. */
export function pauseBridgeFolder(grantId: string, paused: boolean) {
  return bridgeControl("/v1/mount/pause", { grantId, paused }, "Connect this computer before pausing a folder.");
}

/** Open Bridge's log file on this computer, in the system's own viewer. */
export function openBridgeLogs() {
  return bridgeControl("/v1/logs/open", {}, "Connect this computer before opening its logs.");
}

/** A file in one of this computer's selected folders. */
export type BridgeFile = { grantId: string; relativePath: string };

/** Open a work's Office file on this computer, in its desktop app. */
export function openBridgeFile(file: BridgeFile) {
  return bridgeControl("/v1/file/open", file, "Connect this computer before opening its files.");
}

/** Open an explicitly requested notebook page on this computer. */
export function openBridgeOnenotePage(file: BridgeFile, pageKey: string) {
  return bridgeControl("/v1/onenote/open-page", { ...file, pageKey }, "Connect this computer before opening OneNote.", BRIDGE_ONENOTE_OPEN_TIMEOUT_MS);
}

/** Show a work's file selected in its folder on this computer. */
export function revealBridgeFile(file: BridgeFile) {
  return bridgeControl("/v1/file/reveal", file, "Connect this computer before showing its files.");
}

/**
 * Tell the local Bridge to forget this pairing: its credential, folders and
 * session. Files on the computer stay. A Bridge that is not running learns
 * from Spectra the next time it starts, so this is best effort.
 */
export async function unpairBridge() {
  try {
    await bridgeControl("/v1/unpair", {}, "This computer is not connected.");
  } catch {
    /* Revoking in Spectra is what counts; the local Bridge catches up. */
  }
}

/**
 * Which folder was chosen: its grant, null when the picker was closed, and
 * undefined from a Bridge too old to say.
 */
/**
 * The folder chosen in the native picker: null when none was. `relativePath` is
 * its place inside a larger folder that already syncs ("" when it is the whole
 * of it); a Bridge from before that says only which folder carries it.
 */
export async function selectBridgeFolder(): Promise<{ grantId: string; relativePath?: string } | null | undefined> {
  const revision = accountStorageRevision();
  const response = await authorizedBridgeRequest("/v1/mount/select", {
    method: "POST",
  }, BRIDGE_FOLDER_PICKER_TIMEOUT_MS);
  if (!response) throw new Error("Reconnect this device before selecting a folder.");
  const body = z.object({ grantId: z.string().nullable(), relativePath: z.string().optional() }).safeParse(await response.json().catch(() => null));
  assertAccountStorageRevision(revision);
  if (!body.success) return undefined;
  const { grantId, relativePath } = body.data;
  return grantId ? { grantId, relativePath } : null;
}

export type BridgeFilesSelected = {
  /** How many were newly brought in. */
  selected: number;
  added: BridgeFile[];
  /** Files already here, chosen alone before or through a folder. */
  existing: BridgeFile[];
};

const syncedFile = z.object({ grantId: z.string(), relativePath: z.string() });

/** Native multi-select grants just the chosen files, without their folder. */
export async function selectBridgeFiles(): Promise<BridgeFilesSelected> {
  const revision = accountStorageRevision();
  const response = await authorizedBridgeRequest("/v1/files/select", {
    method: "POST",
  }, BRIDGE_FOLDER_PICKER_TIMEOUT_MS);
  if (!response) throw new Error("Reconnect this device before selecting files.");
  const selected = z
    .object({
      selected: z.number().int().min(0).max(100),
      added: z.array(syncedFile).default([]),
      existing: z.array(syncedFile).default([]),
    })
    .parse(await response.json());
  assertAccountStorageRevision(revision);
  return selected;
}

/** Something Spectra AI named on this computer. Bridge asks the person there; null means they said no. */
export async function syncBridgeNamedPath(path: string): Promise<{ grantId: string; relativePath?: string } | null> {
  const revision = accountStorageRevision();
  const response = await authorizedBridgeRequest(
    "/v1/files/sync-named",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) },
    BRIDGE_FOLDER_PICKER_TIMEOUT_MS,
  );
  if (!response) throw new Error("Reconnect this device before syncing a file.");
  const selected = z.object({ grantId: z.string().nullable().optional(), relativePath: z.string().optional() }).parse(await response.json());
  assertAccountStorageRevision(revision);
  return selected.grantId ? { grantId: selected.grantId, relativePath: selected.relativePath } : null;
}

const foundSchema = z.object({
  /** Opaque: Bridge maps it back to the file while the sheet is open. */
  handle: z.string(),
  name: z.string(),
  /** The folders it is in, nearest last. */
  within: z.array(z.string()).default([]),
  folder: z.boolean().default(false),
  changedAt: z.number().nullable().optional(),
  size: z.number().default(0),
  /** A folder or an Office file stays in step; anything else comes in as a copy. */
  syncs: z.boolean().default(false),
  /** Syncing already: the grant that carries it, and its place in it. */
  grantId: z.string().nullable().optional(),
  relativePath: z.string().nullable().optional(),
});
export type BridgeFound = z.infer<typeof foundSchema>;

async function findRequest(path: string, body: unknown, timeout?: number) {
  const response = await authorizedBridgeRequest(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, timeout);
  if (!response) throw new Error("Reconnect this computer before searching it.");
  return response;
}

/**
 * Files and folders of this computer by name, from the index its Bridge keeps.
 * `covered` names the cloud drives a connected account answers for already.
 * Until the person has said yes on this computer it answers `allowed: false`.
 */
export async function findOnBridge(query: string, covered: readonly string[]) {
  const response = await findRequest("/v1/find", { query, covered });
  return z.object({ allowed: z.boolean(), searching: z.boolean().default(false), hits: z.array(foundSchema).default([]) }).parse(await response.json());
}

/** Asks on this computer, once, or takes the permission back. What holds afterwards. */
export async function allowBridgeFind(on: boolean) {
  const response = await findRequest("/v1/find/allow", { on }, BRIDGE_FOLDER_PICKER_TIMEOUT_MS);
  return z.object({ allowed: z.boolean() }).parse(await response.json()).allowed;
}

/** Syncs a found file or folder. */
export async function addFoundOnBridge(handle: string): Promise<BridgeFile> {
  const revision = accountStorageRevision();
  const response = await findRequest("/v1/find/add", { handle }, BRIDGE_FOLDER_PICKER_TIMEOUT_MS);
  const added = z.object({ grantId: z.string(), relativePath: z.string().default("") }).parse(await response.json());
  assertAccountStorageRevision(revision);
  return added;
}

/** What Spectra can take from a found folder, each by its path in it. */
export async function filesFoundOnBridge(handle: string) {
  const response = await findRequest("/v1/find/files", { handle }, BRIDGE_FOLDER_PICKER_TIMEOUT_MS);
  return z.object({ files: z.array(z.object({ handle: z.string(), path: z.string(), size: z.number() })), more: z.boolean().default(false) }).parse(await response.json());
}

/** A found file itself, to bring in as a copy. */
export async function readFoundOnBridge(handle: string, name: string) {
  const response = await findRequest("/v1/find/read", { handle }, BRIDGE_FOLDER_PICKER_TIMEOUT_MS);
  return new File([await response.blob()], name);
}

const notebookSchema = z.object({
  id: z.string(),
  name: z.string(),
  cloud: z.boolean().optional().default(false),
  synced: z.boolean().optional().default(false),
  /** "2 sections and 1 page", when only part of it syncs. */
  part: z.string().nullable().optional(),
});
export type BridgeNotebook = z.infer<typeof notebookSchema>;
/** A Bridge from before OneNote answers 404, which `authorizedBridgeRequest` turns into "update". */
async function onenoteRequest(path: string, body: unknown, timeout?: number) {
  const response = await authorizedBridgeRequest(
    path,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    timeout,
  );
  if (!response) throw new Error("Reconnect this computer before syncing OneNote.");
  return response;
}

/**
 * The notebooks open in OneNote on this computer. `start` opens OneNote first
 * when it is closed; without it a closed OneNote answers `running: false`.
 * Notebook ids are this computer's own and stay in this browser.
 */
export async function bridgeOnenoteNotebooks(start = false): Promise<{ running: boolean; notebooks: BridgeNotebook[] }> {
  const response = await onenoteRequest("/v1/onenote/notebooks", { start }, BRIDGE_FOLDER_PICKER_TIMEOUT_MS);
  return z
    .object({ running: z.boolean(), notebooks: z.array(notebookSchema).default([]) })
    .parse(await response.json());
}

const notebookContentsSchema = z.object({
  synced: z.boolean().default(false),
  choice: z.object({ sections: z.array(z.string()).default([]), pages: z.array(z.string()).default([]) }).nullable().optional(),
  sections: z.array(z.object({
    id: z.string(),
    name: z.string(),
    groups: z.array(z.string()).default([]),
    readable: z.boolean().default(true),
    pages: z.array(z.object({ id: z.string(), title: z.string(), subpages: z.number().default(0), changed: z.string().default("") })).default([]),
  })).default([]),
});
export type BridgeNotebookContents = z.infer<typeof notebookContentsSchema>;
/** Part of a notebook: whole sections, and single pages with their subpages. */
export type BridgeNotebookChoice = { sections: string[]; pages: string[] };

/** An open notebook's sections and pages, and which sync. A Bridge from before choosing answers BRIDGE_OUTDATED. */
export async function bridgeNotebookContents(notebookId: string): Promise<BridgeNotebookContents> {
  const response = await onenoteRequest("/v1/onenote/contents", { notebookId }, BRIDGE_FOLDER_PICKER_TIMEOUT_MS);
  return notebookContentsSchema.parse(await response.json());
}

/**
 * Start syncing an open notebook, or the chosen part of it. The same notebook
 * twice is the same grant, and a new choice replaces the one before. Only pass
 * a choice after `bridgeNotebookContents` answered: an older Bridge would take
 * the whole notebook.
 */
export async function selectBridgeNotebook(notebookId: string, choice?: BridgeNotebookChoice): Promise<string> {
  const revision = accountStorageRevision();
  const response = await onenoteRequest("/v1/onenote/select", { notebookId, ...(choice ? { choice } : {}) }, BRIDGE_FOLDER_PICKER_TIMEOUT_MS);
  const grantId = z.object({ grantId: z.string() }).parse(await response.json()).grantId;
  assertAccountStorageRevision(revision);
  return grantId;
}

/** Open a shared notebook in OneNote from its OneDrive or SharePoint link. */
export async function openBridgeNotebookLink(link: string) {
  await onenoteRequest("/v1/onenote/open-link", { link }, BRIDGE_FOLDER_PICKER_TIMEOUT_MS);
}

/** Focus a notebook from this computer's open OneNote list. */
export async function openBridgeNotebook(notebookId: string) {
  await onenoteRequest("/v1/onenote/open", { notebookId }, BRIDGE_FOLDER_PICKER_TIMEOUT_MS);
}

/** Links a notebook can be opened from: OneDrive, SharePoint, or OneNote's own. The Bridge checks again. */
export function isNotebookLink(value: string) {
  const link = value.trim();
  if (/^onenote:/i.test(link)) return true;
  try {
    const url = new URL(link);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && (host === "onedrive.live.com" || host === "1drv.ms" || host.endsWith(".sharepoint.com"));
  } catch {
    return false;
  }
}

export async function retryBridgeFolder(grantId: string) {
  const response = await authorizedBridgeRequest("/v1/mount/retry", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ grantId }),
  });
  if (!response) throw new Error("Reconnect this device before retrying the folder.");
}

export async function removeBridgeFolder(grantId: string) {
  const response = await authorizedBridgeRequest("/v1/mount/remove", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ grantId }),
  });
  if (!response) throw new Error("Reconnect this device before removing the folder.");
}

export async function requestBridgeUpdate(): Promise<string> {
  try {
    const response = await fetch(`${BRIDGE_URL}/v1/update`, {
      method: "POST",
      signal: bridgeRequestSignal(),
      cache: "no-store",
    });
    if (response.ok) {
      const body = (await response.json().catch(() => null)) as {
        message?: string;
      } | null;
      return (
        body?.message ??
        "Spectra is installing the update and will restart."
      );
    }
  } catch {
    /* Bridge 0.1.0 has no update route and no way to be told to update. */
  }
  return manualBridgeUpdateMessage(bridgePlatform());
}

/** Restart Spectra for desktop into the update it already downloaded. */
export async function restartForUpdate(): Promise<boolean> {
  try {
    const response = await fetch(`${BRIDGE_URL}/v1/update/restart`, {
      method: "POST",
      signal: bridgeRequestSignal(),
      cache: "no-store",
    });
    return response.ok;
  } catch {
    // The app closes as it restarts, which can cut this answer off.
    return true;
  }
}

/** How to update a Bridge that can't be updated from the page: install the new one over it. */
export function manualBridgeUpdateMessage(platform: BridgePlatform) {
  return platform === "macos"
    ? "This version of Spectra for desktop is too old to update from here. Download the new one, open it and drag Spectra into Applications to replace this one, then open it. Your folders stay connected."
    : "This version of Spectra for desktop is too old to update from here. Download the new one and run it: it installs over this one, and your folders stay connected.";
}

/**
 * What the last update attempt still has to say. Older versions of the app
 * never took back "Installing Spectra 0.2.0…" once they had become 0.2.0.
 */
export function standingUpdateNote(note: string | null | undefined, version: string | undefined) {
  if (!note) return undefined;
  const about = /Spectra (\d+\.\d+\.\d+)/.exec(note)?.[1];
  return about && version && !bridgeVersionOlder(version, about) ? undefined : note;
}

/** "0.1.0" is older than "0.1.2". Unknown versions are never called old. */
export function bridgeVersionOlder(version: string | undefined, latest: string | null | undefined) {
  const parts = (value: string) => value.split(/[.+-]/).slice(0, 3).map((part) => Number.parseInt(part, 10));
  if (!version || !latest) return false;
  const [a, b] = [parts(version), parts(latest)];
  if ([...a, ...b].some((part) => !Number.isFinite(part))) return false;
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return a[index]! < b[index]!;
  return false;
}

export async function offerPairing(input: {
  challenge: string;
  shortCode: string;
  browserOrigin: string;
  expiresAt: number;
}) {
  let response: Response;
  try {
    response = await fetch(`${BRIDGE_URL}/v1/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // The Bridge learns which deployment to sync with from the page it pairs with.
      body: JSON.stringify({ ...input, deploymentUrl: process.env.NEXT_PUBLIC_CONVEX_URL }),
      signal: bridgeRequestSignal(),
    });
  } catch (error) {
    throw new Error(pairingFailureMessage(error, { kind: "not-running" }));
  }
  if (!response.ok) {
    const text = await response.text();
    throw new Error(pairingFailureMessage(text || "PAIRING_OFFER_REJECTED"));
  }
}

export async function pairingStatus(challenge: string) {
  try {
    const response = await fetch(`${BRIDGE_URL}/v1/pair/status`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challenge }),
      signal: bridgeRequestSignal(),
    });
    if (!response.ok) return null;
    return z
      .object({
        paired: z.boolean(),
        sessionToken: z.string().optional(),
        /** Why pairing stopped on the computer, as a sentence (it was declined, or failed). */
        failure: z.string().optional(),
      })
      .passthrough()
      .parse(await response.json());
  } catch {
    return null;
  }
}

/** The Devices page, where everything about Bridge happens. */
export const DEVICES_HREF = "/connections/computers";

export type BridgePlatform = "windows" | "macos" | "other";

/** Which Bridge this computer needs, from what the browser says it runs on. */
export function bridgePlatform(nav: { userAgent?: string; platform?: string; userAgentData?: { platform?: string } } | undefined =
  typeof navigator === "undefined" ? undefined : (navigator as Navigator & { userAgentData?: { platform?: string } })): BridgePlatform {
  const hint = `${nav?.userAgentData?.platform ?? ""} ${nav?.platform ?? ""} ${nav?.userAgent ?? ""}`.toLowerCase();
  if (/iphone|ipad|android/.test(hint)) return "other";
  if (/win/.test(hint)) return "windows";
  if (/mac/.test(hint)) return "macos";
  return "other";
}

const BRIDGE_DOWNLOAD_BASE =
  process.env.NEXT_PUBLIC_SPECTRA_DESKTOP_DOWNLOAD_URL || process.env.NEXT_PUBLIC_SPECTRA_BRIDGE_DOWNLOAD_URL || "/desktop/download";

/** Where this computer downloads Bridge, or null when Bridge does not run on it. */
export function bridgeDownloadUrl(platform: BridgePlatform): string | null {
  if (platform === "other") return null;
  return `${BRIDGE_DOWNLOAD_BASE.replace(/\/+$/, "")}/${platform}`;
}

const officeRecentSchema = z
  .object({
    app: z.enum(["word", "powerpoint", "excel"]),
    name: z.string(),
    /** Where it is on the computer, said plainly ("Documents", "Desktop"); never the full path. */
    place: z.string().optional().default(""),
    openedAt: z.number().nullable().optional(),
    /** When it last changed, for an older file found on the computer (newer Bridges). */
    changedAt: z.number().nullable().optional(),
    /** Opaque to the page: Bridge maps it back to the file when opened or added. */
    handle: z.string(),
    /** Only in OneDrive or SharePoint, with no copy on this computer. */
    local: z.boolean().optional().default(true),
    /** Office holds it open right now. */
    open: z.boolean().optional().default(false),
    /** Already syncing: the grant that carries it (its own, or the folder it sits in). */
    grantId: z.string().nullable().optional(),
    /** Inside a synced folder, its path there. */
    relativePath: z.string().nullable().optional(),
  })
  .passthrough();
export type BridgeOfficeRecent = z.infer<typeof officeRecentSchema>;

/**
 * What was opened lately in Word, PowerPoint and Excel on this computer, newest
 * first (Spectra for desktop after 0.1.3). An older Bridge throws BRIDGE_OUTDATED; a computer
 * without Office answers an empty list.
 */
export async function bridgeOfficeRecents(): Promise<{ files: BridgeOfficeRecent[]; searching: boolean }> {
  const response = await authorizedBridgeRequest(
    "/v1/office/recent",
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
  );
  if (!response) throw new Error("Reconnect this computer to see its Office files.");
  // One file this page can't read (from a newer Bridge) is left out, not the whole list.
  const { files, searching } = z.object({ files: z.array(z.unknown()).default([]), searching: z.boolean().optional().default(false) }).parse(await response.json());
  return {
    searching,
    files: files.flatMap((file) => {
      const parsed = officeRecentSchema.safeParse(file);
      return parsed.success ? [parsed.data] : [];
    }),
  };
}

/** Sync one of the recent Office files: the same as choosing it in Add files. */
export async function addBridgeOfficeRecent(handle: string): Promise<string | null> {
  const revision = accountStorageRevision();
  const response = await authorizedBridgeRequest(
    "/v1/office/add",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle }) },
    BRIDGE_FOLDER_PICKER_TIMEOUT_MS,
  );
  if (!response) throw new Error("Reconnect this computer before adding a file.");
  const grantId = z.object({ grantId: z.string().nullable().optional() }).parse(await response.json()).grantId ?? null;
  assertAccountStorageRevision(revision);
  return grantId;
}

/** Open a document from the local Office list, without adding it to Spectra. */
export async function openBridgeOfficeRecent(handle: string) {
  const response = await authorizedBridgeRequest("/v1/office/open", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle }),
  });
  if (!response) throw new Error("Reconnect this computer before opening an Office file.");
}

