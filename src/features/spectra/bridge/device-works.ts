"use client";

import { useSyncExternalStore } from "react";
import {
  authorizedBridgeRequest,
  BRIDGE_REQUEST_TIMEOUT_MS,
  loadBridgeSession,
} from "./client";
import { bridgeAvailability, bridgeIsAway } from "./availability";
import { wordsOf, type DeviceSeed } from "../collaboration/device-bytes";
import { requestSpectra } from "../data/request";
import { spectraBus } from "../events";
import { accountStorageRevision, assertAccountStorageRevision } from "@/lib/account-storage-scope";
import { forgetRelay, relayRoomAddress, relayStoreCall } from "./device-relay";

/*
 * Talking to the work kept on this computer. Bridge answers from its own file,
 * so nothing here counts against anything in the cloud.
 */

export type WorkStorage = "device_backup" | "device_only" | "cloud";

export const DEVICE_WORK_TYPES = new Set([
  "document", "flashcard_deck", "quiz", "presentation", "sheets", "code", "whiteboard",
]);

type DeviceState = {
  /** This computer's store, once Bridge has answered. */
  storeId: string | null;
  /** What this account chose; unset means they haven't been asked. */
  storage: WorkStorage | null;
  /** The account's choice has been read. */
  storageKnown: boolean;
  /** Bridge has been asked for its store, whatever it said. */
  storeAsked: boolean;
  /** This computer's Bridge moves works itself, with every page closed. */
  bridgeMoves: boolean;
};

const UNKNOWN: DeviceState = { storeId: null, storage: null, storageKnown: false, storeAsked: false, bridgeMoves: false };
let state: DeviceState = UNKNOWN;
let stateRevision: string | undefined;
const listeners = new Set<() => void>();

function deviceState() {
  const revision = accountStorageRevision();
  if (stateRevision !== revision) {
    stateRevision = revision;
    state = UNKNOWN;
    seeded.clear(); knownOnDevice.clear(); relayed.clear();
    forgetRelay();
  }
  return state;
}

export function publishDeviceState(next: Partial<DeviceState>) {
  deviceState();
  const merged = { ...state, ...next };
  if ((Object.keys(merged) as Array<keyof DeviceState>).every((key) => merged[key] === state[key])) return;
  state = merged;
  for (const listener of listeners) listener();
}

export function useDeviceState() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    deviceState,
    deviceState,
  );
}

/* What to do with work that should stay on this computer while its app is away. */
export type HomeAnswer = "retry" | "online" | "cancel";
export type HomeQuestion = { saving: boolean; answer: (answer: HomeAnswer) => void };
let question: HomeQuestion | null = null;
const questionListeners = new Set<() => void>();

function ask(saving: boolean): Promise<HomeAnswer> {
  question?.answer("cancel");
  return new Promise((resolve) => {
    const asked: HomeQuestion = {
      saving,
      answer: (answer) => {
        if (question === asked) question = null;
        for (const listener of questionListeners) listener();
        resolve(answer);
      },
    };
    question = asked;
    for (const listener of questionListeners) listener();
  });
}

export function useHomeQuestion() {
  return useSyncExternalStore(
    (listener) => {
      questionListeners.add(listener);
      return () => void questionListeners.delete(listener);
    },
    () => question,
    () => null,
  );
}

/** Someone backed out of making a work that couldn't be kept on this computer. */
export class WorkHomeCancelled extends Error {
  constructor() {
    super("Nothing was made. Open Spectra for desktop, then try again.");
  }
}

const SETTLE_MS = 2_500;

/** Opening Spectra and making something at once must not decide on a guess. */
async function deviceSettled() {
  const until = Date.now() + SETTLE_MS;
  for (;;) {
    const now = deviceState();
    const bridge = bridgeAvailability();
    if (now.storageKnown && (now.storage === "cloud" || (bridge !== "checking" && (bridge !== "ready" || now.storeAsked)))) return;
    if (Date.now() >= until) return;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

/** The store, if it answers right now. */
async function storeNow() {
  try {
    const summary = await deviceStoreSummary({ evenIfAway: true });
    publishDeviceState({ storeId: summary.storeId });
    return summary.storeId;
  } catch {
    return null;
  }
}

/**
 * Where a new work goes: this computer, unless the person chose online. With
 * Spectra for desktop closed, broken or not installed, nothing is put online
 * by itself: the person is asked to open (or install) it, or to make this one
 * online on purpose.
 */
async function newWorkHome(blueprintKey: string): Promise<{ storeId?: string }> {
  if (!DEVICE_WORK_TYPES.has(blueprintKey)) return {};
  await deviceSettled();
  const { storage, storeId } = deviceState();
  if (storage === "cloud") return {};
  if (storeId && !bridgeIsAway()) return { storeId };
  for (;;) {
    const answer = await ask(false);
    if (answer === "cancel") throw new WorkHomeCancelled();
    if (answer === "online") return {};
    const found = await storeNow();
    if (found) return { storeId: found };
  }
}

/** Makes a work where this person keeps theirs. `create` is the server's create call. */
export async function createKeptWork<T extends { artifactId: string }>(
  input: { blueprintKey: string; title: string; summary?: string; tags?: string[]; content?: unknown },
  create: (home: { storageStoreId?: string }) => Promise<T>,
): Promise<T> {
  const home = await newWorkHome(input.blueprintKey);
  const created = await create(home.storeId ? { storageStoreId: home.storeId } : {});
  if (home.storeId) await seedNewDeviceWork(created as T & { schemaVersion?: number }, input);
  return created;
}

async function spectraAction(action: string, body: Record<string, unknown>) {
  return requestSpectra("/api/spectra", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...body }),
  });
}

/** Works made online while this computer was away move here; one that can't (it was shared meanwhile) stays. */
export async function bringAwaitingWorks(artifactIds: readonly string[], storeId: string): Promise<number> {
  const revision = accountStorageRevision();
  let moved = 0;
  for (const artifactId of artifactIds) {
    assertAccountStorageRevision(revision);
    // Open right now: moving would restart its room under the person writing in it.
    if (document.querySelector(`.spectra-artifact-studio[data-artifact-id="${CSS.escape(artifactId)}"]`)) continue;
    try {
      const { getSpectraArtifact } = await import("../data/api");
      const work = await getSpectraArtifact(artifactId);
      assertAccountStorageRevision(revision);
      if (work.artifact.storageHome !== "device") await moveWorkToDevice(work.artifact, storeId);
      moved += 1;
    } catch {
      assertAccountStorageRevision(revision);
      if (bridgeIsAway()) return moved;
    }
    await spectraAction("stopAwaiting", { artifactIds: [artifactId] }).catch(() => undefined);
  }
  return moved;
}

export async function callWorks<T = unknown>(
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = BRIDGE_REQUEST_TIMEOUT_MS * 2,
  options: { evenIfAway?: boolean } = {},
): Promise<T> {
  const revision = accountStorageRevision();
  assertAccountStorageRevision(revision);
  if (bridgeIsAway() && !options.evenIfAway) throw new Error("Spectra for desktop isn't answering on this computer.");
  const response = await authorizedBridgeRequest(
    "/v1/works/call",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 1, method, params }),
    },
    timeoutMs,
  );
  if (!response) throw new Error("Spectra for desktop isn't connected to this browser.");
  if (!response.ok) throw new Error(`Bridge answered ${response.status}.`);
  const reply = (await response.json()) as { result?: T; error?: string };
  assertAccountStorageRevision(revision);
  if (reply.error) throw new Error(reply.error);
  return reply.result as T;
}

export type DeviceWorkRow = {
  artifactId: string;
  title?: string | null;
  summary?: string | null;
  tags?: string[] | null;
  blueprintKey?: string | null;
  schemaVersion?: number | null;
  content?: unknown;
  updatedAt?: number;
};

export type DeviceStoreSummary = {
  storeId: string;
  works: number;
  changedSinceBackup: number;
  bytes: number;
  lastBackupAt: number | null;
  /** From a Bridge that moves works itself. */
  moves?: boolean;
};

export function deviceStoreSummary(options: { evenIfAway?: boolean } = {}) {
  return callWorks<DeviceStoreSummary>("summary", {}, undefined, options);
}

/** A work's first version, built by the document model, which is read when it is first needed. */
const firstVersion = async (seed: DeviceSeed) => (await import("../collaboration/device-work")).deviceBaseline(seed);

/** A new work's words, into Bridge. If Bridge has gone, they go online rather than nowhere, unless the person keeps work only here. */
export async function seedNewDeviceWork(
  created: { artifactId: string; schemaVersion?: number },
  input: { blueprintKey: string; title: string; summary?: string; tags?: string[]; content?: unknown },
): Promise<void> {
  if (created.schemaVersion === undefined || input.content === undefined) return;
  const revision = accountStorageRevision();
  assertAccountStorageRevision(revision); deviceState();
  knownOnDevice.add(created.artifactId);
  const seed: DeviceSeed = {
    typeKey: input.blueprintKey,
    title: input.title,
    summary: input.summary,
    tags: input.tags ?? [],
    schemaVersion: created.schemaVersion,
    content: input.content,
  };
  try {
    const baseline = await firstVersion(seed);
    assertAccountStorageRevision(revision);
    await callWorks("seed", { artifactId: created.artifactId, stateBase64: baseline.stateBase64, projection: baseline.projection });
    assertAccountStorageRevision(revision);
    seeded.add(created.artifactId);
    void markSeeded(created.artifactId);
  } catch {
    assertAccountStorageRevision(revision);
    // Never online by itself: only when the person says so.
    const answer = await ask(true);
    assertAccountStorageRevision(revision);
    if (answer === "retry") return seedNewDeviceWork(created, input);
    // Left for now: the row keeps its place here and is filled when its room first opens.
    if (answer === "cancel") return;
    await sendWorkToCloud(created.artifactId, { ...input, tags: input.tags ?? [], text: wordsOf(input.content) });
    assertAccountStorageRevision(revision);
    knownOnDevice.delete(created.artifactId);
  }
}

/** From now on a missing copy of this work is a lost copy, never an empty new one. */
async function markSeeded(artifactId: string) {
  await requestSpectra("/api/spectra", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "touchDeviceWork", artifactId, seeded: true }),
  }).catch(() => undefined);
}

const REMOVALS_KEY = "spectra:device-removals-pending";

function pendingRemovals(): string[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(`${REMOVALS_KEY}:${accountStorageRevision()}`) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string").slice(0, 200) : [];
  } catch {
    return [];
  }
}

function keepPendingRemovals(ids: string[]) {
  try {
    const key = `${REMOVALS_KEY}:${accountStorageRevision()}`;
    if (ids.length) window.localStorage.setItem(key, JSON.stringify(ids));
    else window.localStorage.removeItem(key);
  } catch {
    // Without storage the stale copy is only tidied on a later move.
  }
}

/** A work moved online whose copy here couldn't be removed then is removed now. */
export async function retryPendingRemovals() {
  const ids = pendingRemovals();
  if (!ids.length) return;
  const left: string[] = [];
  for (const artifactId of ids) {
    await callWorks("remove", { artifactId }).catch(() => left.push(artifactId));
  }
  keepPendingRemovals(left);
}

async function sendWorkToCloud(
  artifactId: string,
  work: { blueprintKey: string; title: string; summary?: string; tags: string[]; schemaVersion?: number; content?: unknown; text?: string },
) {
  const revision = accountStorageRevision();
  assertAccountStorageRevision(revision);
  const response = await requestSpectra("/api/spectra", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "workMovedToCloud", artifactId, ...work }),
  });
  assertAccountStorageRevision(revision);
  if (!response.ok) throw new Error("This artifact could not be moved to the cloud.");
}

/** Takes a cloud work onto this computer, and only then lets go of the cloud's copy. */
export async function moveWorkToDevice(
  work: { _id: string; blueprintKey: string; title: string; summary?: string; tags?: string[]; schemaVersion?: number; content?: unknown },
  storeId: string,
  readAgain = true,
): Promise<void> {
  const revision = accountStorageRevision();
  assertAccountStorageRevision(revision); deviceState();
  const baseline = await firstVersion({
    typeKey: work.blueprintKey,
    title: work.title,
    summary: work.summary,
    tags: work.tags ?? [],
    schemaVersion: work.schemaVersion ?? 1,
    content: work.content,
  });
  assertAccountStorageRevision(revision);
  await callWorks("import", { artifactId: work._id, stateBase64: baseline.stateBase64, projection: baseline.projection });
  assertAccountStorageRevision(revision);
  const response = await requestSpectra("/api/spectra", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "workMovedToDevice", artifactId: work._id, storeId }),
  });
  assertAccountStorageRevision(revision);
  if (!response.ok) {
    await callWorks("remove", { artifactId: work._id }).catch(() => undefined);
    assertAccountStorageRevision(revision);
    throw new Error("This artifact could not be moved to this computer.");
  }
  const answer = (await response.json().catch(() => null)) as { moved?: boolean } | null;
  if (answer?.moved === false) {
    // Words from another page arrived after it was read; they are saved now.
    if (!readAgain) throw new Error("This artifact is still being edited. Try again in a moment.");
    const { getSpectraArtifact } = await import("../data/api");
    const { artifact } = await getSpectraArtifact(work._id);
    assertAccountStorageRevision(revision);
    return moveWorkToDevice(artifact, storeId, false);
  }
  knownOnDevice.add(work._id);
  seeded.add(work._id);
  spectraBus.emit("artifact.storageMoved", { artifactId: work._id });
}

/**
 * A work the server made online (one brought in from Notion or Google) moves
 * here when this computer is where the person keeps their work. It stays
 * online when they chose that, or when Spectra for desktop isn't answering.
 */
export async function keepWhereUsual(artifactId: string): Promise<boolean> {
  await deviceSettled();
  const { storage, storeId } = deviceState();
  if (storage === "cloud" || !storeId || bridgeIsAway()) return false;
  const { getSpectraArtifact } = await import("../data/api");
  const { artifact } = await getSpectraArtifact(artifactId);
  if (artifact.storageHome === "device") return true;
  if (!DEVICE_WORK_TYPES.has(artifact.blueprintKey)) return false;
  await moveWorkToDevice(artifact, storeId);
  return true;
}

/** Brings a work up to the cloud, for sharing or another computer. */
export async function moveWorkToCloud(artifactId: string) {
  const revision = accountStorageRevision();
  assertAccountStorageRevision(revision); deviceState();
  const stored = await callWorks<DeviceWorkRow | null>("get", { artifactId });
  assertAccountStorageRevision(revision);
  if (!stored?.blueprintKey) throw new Error("This artifact isn't on this computer.");
  await sendWorkToCloud(artifactId, {
    blueprintKey: stored.blueprintKey,
    title: stored.title ?? "Untitled",
    ...(stored.summary ? { summary: stored.summary } : {}),
    tags: stored.tags ?? [],
    ...(typeof stored.schemaVersion === "number" ? { schemaVersion: stored.schemaVersion } : {}),
    content: stored.content,
    text: wordsOf(stored.content),
  });
  assertAccountStorageRevision(revision);
  await callWorks("remove", { artifactId }).catch(() => {
    keepPendingRemovals([...new Set([...pendingRemovals(), artifactId])]);
  });
  assertAccountStorageRevision(revision);
  knownOnDevice.delete(artifactId);
  seeded.delete(artifactId);
  spectraBus.emit("artifact.storageMoved", { artifactId });
}

const seeded = new Set<string>();
const knownOnDevice = new Set<string>();

export function isDeviceWork(artifactId: string) {
  deviceState();
  return knownOnDevice.has(artifactId);
}

/** The work as Bridge last saved it, or nothing when Bridge can't say. */
export async function readDeviceWork(artifactId: string) {
  deviceState();
  knownOnDevice.add(artifactId);
  return worksCall<DeviceWorkRow | null>(artifactId, "get", { artifactId }).catch(() => null);
}

const VERSION_SOURCES: Record<string, string> = {
  before_ai: "checkpoint",
  before_restore: "checkpoint",
  ai: "ai",
  restore: "restore",
  edit: "manual",
  close: "manual",
};

type StoredVersion = {
  id: number;
  at: number;
  source: string;
  summary?: string | null;
  actor?: string | null;
  runId?: string | null;
  title?: string | null;
  content?: unknown;
};

function versionSummary(artifactId: string, version: StoredVersion) {
  const label =
    version.summary ??
    (version.source === "before_ai"
      ? "Your artifact before the AI's edit"
      : version.source === "before_restore"
        ? "Your artifact before restore"
        : version.source === "ai"
          ? "AI edit"
          : version.source === "restore"
            ? "Restored version"
            : "Saved");
  return {
    _id: `device:${version.id}`,
    artifactId,
    source: VERSION_SOURCES[version.source] ?? "manual",
    ...(version.runId ? { runId: version.runId } : {}),
    summary: label,
    createdAt: version.at,
    snapshotState: "ready" as const,
  };
}

/** History for work on this computer, shaped like the history panel's pages. */
export async function deviceVersionPage(artifactId: string, limit: number) {
  const versions = await worksCall<StoredVersion[]>(artifactId, "versions", { artifactId, limit });
  return { versions: versions.map((version) => versionSummary(artifactId, version)), continueCursor: null, isDone: true };
}

export async function deviceVersion(artifactId: string, versionId: string) {
  const id = Number(versionId.slice("device:".length));
  const version = await worksCall<StoredVersion | null>(artifactId, "version", { artifactId, id });
  if (!version) return null;
  return {
    ...versionSummary(artifactId, version),
    after: { title: version.title ?? "Untitled", content: version.content, tags: [] as string[] },
  };
}

/** Works opened through the hub, and the store on the computer that holds each. */
const relayed = new Map<string, string>();

/** Whether this work is open through another computer rather than this one. */
export function isRelayedWork(artifactId: string) {
  deviceState();
  return relayed.has(artifactId);
}

/** A store request for one work: to this computer, or through the hub to the one it was opened from. */
function worksCall<T = unknown>(artifactId: string, method: string, params: Record<string, unknown>) {
  const storeId = relayed.get(artifactId);
  return storeId ? relayStoreCall<T>(storeId, method, params) : callWorks<T>(method, params);
}

type DeviceSession = { token: string; url?: string; device?: { storeId: string; storageSeeded?: boolean; seed: DeviceSeed } };

/** Makes sure the store holds the work before its room opens. Seeding makes a new work; it never stands in for one that was lost. */
async function ensureSeeded(
  artifactId: string,
  device: NonNullable<DeviceSession["device"]>,
  call: <R>(method: string, params: Record<string, unknown>) => Promise<R>,
  revision: string,
) {
  if (seeded.has(artifactId)) return;
  const held = await call<DeviceWorkRow | null>("get", { artifactId });
  assertAccountStorageRevision(revision);
  if (!held) {
    if (device.storageSeeded)
      throw new Error("COLLABORATION_DEVICE_MISSING: This artifact isn't on this computer. Bring it back from your backup.");
    const baseline = await firstVersion(device.seed);
    assertAccountStorageRevision(revision);
    await call("seed", { artifactId, stateBase64: baseline.stateBase64, projection: baseline.projection });
    assertAccountStorageRevision(revision);
    void markSeeded(artifactId);
  }
  seeded.add(artifactId);
}

/**
 * Opens the room through the hub on the computer that holds the work. Nothing
 * when there is no hub, or that computer isn't on.
 */
async function enterThroughHub<T extends DeviceSession>(artifactId: string, session: T, revision: string): Promise<T | null> {
  const device = session.device!;
  if (!device.storeId) return null;
  try {
    const summary = await relayStoreCall<DeviceStoreSummary>(device.storeId, "summary");
    assertAccountStorageRevision(revision);
    if (summary.storeId !== device.storeId) return null;
    await ensureSeeded(artifactId, device, (method, params) => relayStoreCall(device.storeId, method, params), revision);
    const url = await relayRoomAddress(device.storeId);
    assertAccountStorageRevision(revision);
    if (!url) return null;
    relayed.set(artifactId, device.storeId);
    return { ...session, url, token: "relay", relay: { storeId: device.storeId } };
  } catch (error) {
    // A lost work, or an account that changed meanwhile, is not a reason to try elsewhere.
    if ((error as { name?: string } | null)?.name === "AbortError" || (error instanceof Error && error.message.startsWith("COLLABORATION_DEVICE_MISSING"))) throw error;
    return null;
  }
}

/**
 * Gets a browser into the room on the computer that holds the work: this one
 * over loopback when it answers, otherwise through the hub when that computer
 * is on; failing both, says exactly why.
 */
export async function enterDeviceRoom<T extends DeviceSession>(
  artifactId: string,
  session: T,
): Promise<T & { relay?: { storeId: string } }> {
  const device = session.device;
  if (!device) return session;
  const revision = accountStorageRevision();
  assertAccountStorageRevision(revision); deviceState();
  knownOnDevice.add(artifactId);
  let refusal: Error;
  if (!loadBridgeSession()) {
    refusal = new Error(
      "COLLABORATION_DEVICE_UNAVAILABLE: This artifact is kept on a computer through Spectra for desktop, which isn't connected to this browser.",
    );
  } else {
    let summary: DeviceStoreSummary | null = null;
    try {
      summary = await deviceStoreSummary();
    } catch {
      summary = null;
    }
    assertAccountStorageRevision(revision);
    if (summary && summary.storeId === device.storeId) {
      await ensureSeeded(artifactId, device, (method, params) => callWorks(method, params), revision);
      assertAccountStorageRevision(revision);
      relayed.delete(artifactId);
      return { ...session, token: loadBridgeSession() ?? "" };
    }
    refusal = summary
      ? new Error("COLLABORATION_DEVICE_ELSEWHERE: This artifact is kept on another of your computers. Turn that computer on and open Spectra for desktop there, or move it to the cloud from that computer.")
      : new Error("COLLABORATION_DEVICE_UNAVAILABLE: This artifact is kept on this computer and Spectra for desktop isn't answering. Open it and it comes straight back.");
  }
  const throughHub = await enterThroughHub(artifactId, session, revision);
  if (throughHub) return throughHub;
  throw refusal;
}
