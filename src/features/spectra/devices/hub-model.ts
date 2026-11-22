/*
 * The Devices hub, read as a queue (docs/devices/PLAN.md, Activity): what
 * needs a person, what waits and why, what moves now, and what happened. Pure
 * over the page's model, the Bridge's status and the cloud's backlog, so the
 * hub, Spectra AI and tests read the same truth.
 */
import type { IconName } from "@/components/icons";
import type { BridgeActivity, BridgeReachability, BridgeStatus, BridgeSyncLogEntry } from "../bridge/client";
import type { LocalDeviceRequest } from "./actions";
import type { DeviceView, DevicesModel, FolderView } from "./devices-model";
import type { BacklogFile, SyncBacklog } from "./sync-backlog";

/** The desk's inks, taken in turn by a computer's folders so each reads as its own. */
export const FOLDER_INKS = ["--ink-blue", "--ink-green", "--ink-orange", "--ink-violet", "--ink-red", "--ink-yellow"] as const;

export type HubPlace = {
  grantId: string;
  nodeId: string;
  name: string;
  parentId: string | null;
  parentName: string | null;
  workspace: { title: string; color?: string } | null;
};
export type HubDiscovery = { grantId: string; label: string; count: number; requestIds: string[]; sample: string[] };
export type HubMove = { id: string; grantId: string | null; kind: "move" | "rename" | "delete"; source: string; target: string | null; at: number };
export type HubCloud = { places: HubPlace[]; discovery: HubDiscovery[]; moves: HubMove[] };

export type QueueColumn = "needs" | "next" | "now" | "done";
/** Which way it goes, or what kind of wait: drawn as the row's glyph. */
export type QueueWay = "up" | "down" | "both" | "stuck" | "check" | "wait" | "pause" | "new" | "move" | "link" | "update" | "offline";

export type QueueRun =
  | { kind: "device"; request: LocalDeviceRequest }
  | { kind: "open"; href: string }
  | { kind: "discovery"; requestIds: string[]; approve: boolean }
  | { kind: "move"; requestId: string; approve: boolean }
  | { kind: "link"; mountId: string; twinMountId: string }
  | { kind: "reconnect" };

export type QueueAction = { label: string; primary?: boolean; run: QueueRun };

export type QueueItem = {
  id: string;
  /** Stable across columns, so a row can travel from Up next to Now to Done. */
  track: string;
  column: QueueColumn;
  way: QueueWay;
  /** The file or folder's own name. */
  title: string;
  /** At most four words: why it waits, or what happened. */
  reason: string;
  /** The full sentence, shown when the row is opened. */
  detail?: string;
  grantId?: string;
  /** The folder's ink, a CSS variable name. */
  ink?: string;
  computer?: string;
  progress?: { synced: number; total: number };
  at?: number;
  repeats?: number;
  /** How many files the row stands for, when more than one. */
  count?: number;
  actions: QueueAction[];
};

/** How many files a row stands for. */
export function itemFiles(item: QueueItem) {
  if (item.count) return item.count;
  if (item.progress) return Math.max(1, item.progress.total - item.progress.synced);
  return 1;
}

export type HubQueue = Record<QueueColumn, QueueItem[]> & {
  /** Today's moves each way, and when a folder was last looked through. */
  today: { up: number; down: number };
  lastCheckedAt?: number;
};

export type HubTone = "ok" | "busy" | "attention" | "paused" | "offline" | "setup";
export type HubSummary = { tone: HubTone; sentence: string };

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path;
const plural = (count: number, word: string) => `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;

/** The ink each folder wears, by its grant, in the order its computer lists them. */
export function folderInks(model: DevicesModel): Map<string, string> {
  const inks = new Map<string, string>();
  for (const device of [...(model.thisComputer ? [model.thisComputer] : []), ...model.others])
    device.folders.forEach((folder, index) => inks.set(folder.id, FOLDER_INKS[index % FOLDER_INKS.length]!));
  return inks;
}

function folderIndex(model: DevicesModel) {
  const index = new Map<string, { folder: FolderView; device: DeviceView }>();
  for (const device of [...(model.thisComputer ? [model.thisComputer] : []), ...model.others])
    for (const folder of device.folders) index.set(folder.id, { folder, device });
  return index;
}

const OFFICE_APP: Record<string, string> = {
  doc: "Word", docx: "Word", docm: "Word", rtf: "Word",
  xls: "Excel", xlsx: "Excel", xlsm: "Excel", csv: "Excel",
  ppt: "PowerPoint", pptx: "PowerPoint", pptm: "PowerPoint",
};

/** "Word" for Essay.docx: the app a file opens in, when Office holds it. */
export function officeApp(name: string): string | undefined {
  return OFFICE_APP[name.split(".").pop()?.toLowerCase() ?? ""];
}

/* Done: the sync log, made brief. */

export type DoneEntry = { way: QueueWay; title: string; words: string };

const checkedPages = (detail: string) => /^(\d[\d,]*) pages? up to date$/.exec(detail)?.[1];

/**
 * One log line as a glyph, a title and a short status. The path names regular
 * files, while OneNote and older Bridges supply the name in the detail.
 */
export function readLogEntry(entry: BridgeSyncLogEntry): DoneEntry {
  const detail = entry.detail;
  const path = entry.path;
  switch (entry.kind) {
    case "toSpectra": {
      const pages = !path && checkedPages(detail);
      if (pages) return { way: "check", title: entry.folder, words: `${pages} ${pages === "1" ? "page" : "pages"} checked` };
      const title = /^Sent to Spectra: (.+)$/.exec(detail)?.[1];
      const named = path ?? /^Sent the change to (.+) to Spectra/.exec(detail)?.[1];
      return { way: "up", title: title ?? (named ? baseName(named) : entry.folder), words: "Sent to Spectra" };
    }
    case "fromSpectra": {
      if (detail.startsWith("Saved to OneNote")) {
        const title = /^Saved to OneNote: (.+)$/.exec(detail)?.[1];
        const name = path ? baseName(path).replace(/\.onepage$/i, "") : "OneNote page";
        return { way: "down", title: title ?? name, words: "Saved to OneNote" };
      }
      const named = path ?? /^Saved Spectra's changes to (.+?)\.?$/.exec(detail)?.[1];
      return { way: "down", title: named ? baseName(named) : entry.folder, words: "Saved here" };
    }
    case "conflict": {
      const named = path ?? /^(.+?) changed here and in Spectra/.exec(detail)?.[1];
      return { way: "both", title: named ? baseName(named) : entry.folder, words: "Kept both versions" };
    }
    case "error": {
      const named = path ?? /^Couldn't save (.+?):/.exec(detail)?.[1];
      if (named) return { way: "stuck", title: baseName(named), words: "Couldn't save" };
      return { way: "stuck", title: entry.folder, words: /^Sync stopped/.test(detail) ? "Stopped syncing" : "Something went wrong" };
    }
    default: {
      const pages = checkedPages(detail);
      if (pages) return { way: "check", title: entry.folder, words: `${pages} ${pages === "1" ? "page" : "pages"} checked` };
      const checked = /^Checked (\d[\d,]*) (files?)/.exec(detail);
      return { way: "check", title: entry.folder, words: checked ? `${checked[1]} ${checked[2]} checked` : "Checked" };
    }
  }
}

/** A log line found nothing new: a routine check, hidden unless asked for. */
export function isRoutineCheck(entry: BridgeSyncLogEntry) {
  return (entry.kind === "scan" && !/could not|couldn't|will sync once|check again|renaming|were kept/i.test(entry.detail)) ||
    (entry.kind === "toSpectra" && !entry.path && checkedPages(entry.detail) !== undefined);
}

export function startOfDay(now: number) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/* The queue. */

export type QueueInput = {
  model: DevicesModel;
  status: BridgeStatus | null;
  reachability: BridgeReachability;
  backlog: SyncBacklog;
  cloud: HubCloud | null | undefined;
  /** This browser has internet. */
  online: boolean;
  now: number;
};

/** Up to this many files of a folder are rows of their own; more become one row. */
const SPLIT_AT = 3;

export function buildQueue(input: QueueInput): HubQueue {
  const { model, status, backlog, cloud, online, now } = input;
  const here = model.thisComputer;
  const live = Boolean(here?.live);
  const inks = folderInks(model);
  const folders = folderIndex(model);
  const queue: HubQueue = { needs: [], next: [], now: [], done: [], today: { up: 0, down: 0 } };
  const officeOpen = new Map((here?.officeFiles ?? []).map((file) => [file.name.toLocaleLowerCase(), file]));
  const workHref = (workId: string) => `/library?artifactId=${workId}`;

  const push = (item: Omit<QueueItem, "track"> & { track?: string }) => queue[item.column].push({ track: item.id, ...item });

  /* Needs you. */
  if (here?.updateRequired)
    push({
      id: "update", column: "needs", way: "update", title: "Spectra for desktop", reason: "Update needed",
      detail: "This version of Spectra for desktop is too old to sync. Update it to carry on.",
      actions: [{ label: "Update", primary: true, run: { kind: "device", request: { action: "update" } } }],
    });
  else if (here && !here.live && input.reachability !== "offline")
    push({
      id: "reconnect", column: "needs", way: "offline", title: here.name, reason: "Can't connect", detail: here.detail,
      actions: [{ label: "Try again", primary: true, run: { kind: "reconnect" } }],
    });

  for (const [grantId, files] of backlog.byFolder) {
    const where = folders.get(grantId);
    const ink = inks.get(grantId);
    const name = where?.folder.name ?? "A synced folder";
    const local = Boolean(where?.device.isThisComputer && live);
    for (const file of files.conflict)
      push({
        id: `conflict:${file.workId}`, track: `file:${file.workId}`, column: "needs", way: "both", grantId, ink,
        title: baseName(file.path) || name, reason: "Edited in both",
        detail: `${baseName(file.path) || name} was edited on ${where?.device.isThisComputer ? "this computer" : (where?.device.name ?? "a computer")} and in Spectra since they last matched. Nothing is lost: open it in Spectra to keep both sets of changes.`,
        computer: where?.device.name,
        actions: [{ label: "Combine", primary: true, run: { kind: "open", href: workHref(file.workId) } }],
      });
    for (const file of files.problem)
      push({
        id: `problem:${file.workId}`, track: `file:${file.workId}`, column: "needs", way: "stuck", grantId, ink,
        title: baseName(file.path) || name, reason: "Couldn't sync",
        detail: `${baseName(file.path) || name} in ${name} couldn't sync.${local ? " Try the folder again." : ""}`,
        computer: where?.device.name,
        actions: [
          ...(local ? [{ label: "Try again", primary: true, run: { kind: "device", request: { action: "retry_folder", grantId } } } satisfies QueueAction] : []),
          { label: "Open", run: { kind: "open", href: workHref(file.workId) } },
        ],
      });
  }

  for (const device of [...(here ? [here] : []), ...model.others]) {
    const local = device.isThisComputer && live;
    device.folders.forEach((folder) => {
      const ink = inks.get(folder.id);
      if (folder.tone === "attention" && !folder.paused && local)
        push({
          id: `folder:${folder.id}`, track: `folder:${folder.id}`, column: "needs", way: "stuck", grantId: folder.id, ink,
          title: folder.name, reason: folder.label === "Couldn't reach it" ? "Can't find it" : "Stopped syncing",
          detail: folder.detail, computer: device.name,
          actions: [
            { label: "Try again", primary: true, run: { kind: "device", request: { action: "retry_folder", grantId: folder.id } } },
            { label: "Stop syncing", run: { kind: "device", request: { action: "remove_folder", grantId: folder.id } } },
          ],
        });
      // Each pair once: from the computer listed first.
      if (folder.alsoOn && folder.mountId && folder.alsoOnMountId && (device.isThisComputer || !here?.folders.some((mine) => mine.mountId === folder.alsoOnMountId)))
        push({
          id: `twin:${[folder.mountId, folder.alsoOnMountId].sort().join(":")}`, column: "needs", way: "link", grantId: folder.id, ink,
          title: folder.name, reason: "On two computers",
          detail: `${folder.alsoOn} also syncs a folder called ${folder.name}. If OneDrive, Dropbox or iCloud keeps it on both, treat it as one so its files come into Spectra once.`,
          computer: device.name,
          actions: [{ label: "Treat as one", primary: true, run: { kind: "link", mountId: folder.mountId, twinMountId: folder.alsoOnMountId } }],
        });
    });
    if (!device.isThisComputer && device.problem)
      push({ id: `device:${device.id}`, column: "needs", way: "stuck", title: device.name, reason: "Needs a look", detail: `${device.problem} Open Spectra on ${device.name} to fix it.`, computer: device.name, actions: [] });
  }

  for (const group of cloud?.discovery ?? [])
    push({
      id: `discovery:${group.grantId}`, track: `discovery:${group.grantId}`, column: "needs", way: "new", grantId: group.grantId, ink: inks.get(group.grantId),
      title: group.label, reason: `${plural(group.count, "new file")}`,
      detail: `New in ${group.label}: ${group.sample.join(", ")}${group.count > group.sample.length ? ", and more" : ""}.`,
      actions: [
        { label: "Bring in", primary: true, run: { kind: "discovery", requestIds: group.requestIds, approve: true } },
        { label: "Not now", run: { kind: "discovery", requestIds: group.requestIds, approve: false } },
      ],
    });

  for (const move of cloud?.moves ?? []) {
    const where = move.grantId ? folders.get(move.grantId) : undefined;
    const name = baseName(move.source);
    const verb = move.kind === "rename" ? "Renamed" : move.kind === "delete" ? "Deleted" : "Moved";
    push({
      id: `move:${move.id}`, column: "needs", way: "move", grantId: move.grantId ?? undefined, ink: move.grantId ? inks.get(move.grantId) : undefined,
      title: name, reason: `${verb} in Spectra`,
      detail:
        move.kind === "delete"
          ? `${name} was deleted in Spectra. Delete it on ${where?.device.isThisComputer ? "this computer" : (where?.device.name ?? "the computer")} too?`
          : `${name} was ${verb.toLowerCase()} in Spectra${move.target ? ` to ${move.target}` : ""}. Do the same on ${where?.device.isThisComputer ? "this computer" : (where?.device.name ?? "the computer")}?`,
      at: move.at,
      actions: [
        { label: "Do it here too", primary: true, run: { kind: "move", requestId: move.id, approve: true } },
        { label: "Keep as is", run: { kind: "move", requestId: move.id, approve: false } },
      ],
    });
  }

  /* Up next and Now: what is still on its way. */
  if (here && live && here.paused)
    push({
      id: "paused", column: "next", way: "pause", title: "Everything", reason: "Paused",
      detail: "Syncing is paused on this computer. Nothing moves until you resume.",
      actions: [{ label: "Resume", primary: true, run: { kind: "device", request: { action: "resume_syncing" } } }],
    });
  for (const [grantId, files] of backlog.byFolder) {
    const where = folders.get(grantId);
    const ink = inks.get(grantId);
    const device = where?.device;
    const name = where?.folder.name ?? "A synced folder";
    const computerName = device?.isThisComputer ? "this computer" : (device?.name ?? "the computer");
    const paused = Boolean(where?.folder.paused);
    // Why a file waits to reach the computer, in the order a person would check.
    const downReason = (file: BacklogFile): { column: QueueColumn; reason: string; way: QueueWay } => {
      if (!online) return { column: "next", reason: "Waiting for internet", way: "wait" };
      if (paused) return { column: "next", reason: "Paused", way: "pause" };
      if (device && !device.online) return { column: "next", reason: `${device.isThisComputer ? "This computer" : device.name} is off`, way: "wait" };
      const app = officeOpen.has(baseName(file.path).toLocaleLowerCase()) ? officeApp(baseName(file.path)) : undefined;
      if (app) return { column: "next", reason: `Open in ${app}`, way: "wait" };
      return { column: "now", reason: `Saving to ${computerName}`, way: "down" };
    };
    const upReason = (): { column: QueueColumn; reason: string; way: QueueWay } => {
      if (!online) return { column: "next", reason: "Waiting for internet", way: "wait" };
      if (paused) return { column: "next", reason: "Paused", way: "pause" };
      if (device && !device.online) return { column: "next", reason: `Waiting for ${device.name}`, way: "wait" };
      return { column: "now", reason: "Sending to Spectra", way: "up" };
    };
    const lane = (list: BacklogFile[], read: (file: BacklogFile) => { column: QueueColumn; reason: string; way: QueueWay }, way: "up" | "down") => {
      // Files waiting for the same reason travel as one row once there are many.
      const groups = new Map<string, { reason: ReturnType<typeof read>; files: BacklogFile[] }>();
      for (const file of list) {
        const reason = read(file);
        const key = `${reason.column}:${reason.reason}`;
        const group = groups.get(key) ?? { reason, files: [] };
        group.files.push(file);
        groups.set(key, group);
      }
      for (const { reason, files: group } of groups.values()) {
        const resume = reason.way === "pause" && device?.isThisComputer && live && !here?.paused
          ? [{ label: "Resume", primary: true, run: { kind: "device", request: { action: "resume_folder", grantId } } } satisfies QueueAction]
          : [];
        if (group.length <= SPLIT_AT)
          for (const file of group)
            push({
              id: `${way}:${file.workId}`, track: `file:${file.workId}`, column: reason.column, way: reason.way === "wait" || reason.way === "pause" ? reason.way : way,
              grantId, ink, title: baseName(file.path) || name, reason: reason.reason, computer: device?.name,
              detail: `${baseName(file.path) || name} in ${name}: ${way === "up" ? "changes made on the computer, on their way to Spectra" : `Spectra's changes, on their way to ${computerName}`}.`,
              actions: [...resume, { label: "Open", run: { kind: "open", href: workHref(file.workId) } }],
            });
        else
          push({
            id: `${way}:${grantId}:${reason.reason}`, track: `${way}:${grantId}`, column: reason.column, way: reason.way === "wait" || reason.way === "pause" ? reason.way : way,
            grantId, ink, title: `${plural(group.length, "file")} in ${name}`, reason: reason.reason, computer: device?.name, count: group.length,
            detail: group.slice(0, 8).map((file) => baseName(file.path)).join(", ") + (group.length > 8 ? ", and more." : "."),
            actions: resume,
          });
      }
    };
    lane(files.toComputer, downReason, "down");
    lane(files.toSpectra, upReason, "up");
  }

  // Each folder on this computer: passes running now, retries waiting, OneNote closed, paused.
  if (here && live)
    here.folders.forEach((folder) => {
      const ink = inks.get(folder.id);
      const mount = status?.mounts.find((candidate) => candidate.id === folder.id);
      if (folder.paused && !here.paused)
        push({
          id: `paused:${folder.id}`, track: `folder:${folder.id}`, column: "next", way: "pause", grantId: folder.id, ink, title: folder.name, reason: "Paused",
          actions: [{ label: "Resume", primary: true, run: { kind: "device", request: { action: "resume_folder", grantId: folder.id } } }],
        });
      else if (folder.label === "OneNote is closed")
        push({ id: `onenote:${folder.id}`, track: `folder:${folder.id}`, column: "next", way: "wait", grantId: folder.id, ink, title: folder.name, reason: "OneNote is closed", detail: folder.detail, actions: [] });
      else if (mount?.state === "waiting")
        push({
          id: `retry:${folder.id}`, track: `folder:${folder.id}`, column: "next", way: "wait", grantId: folder.id, ink, title: folder.name, reason: "Retrying soon", detail: folder.detail,
          actions: [{ label: "Try now", primary: true, run: { kind: "device", request: { action: "retry_folder", grantId: folder.id } } }],
        });
      else if (mount?.state === "scanning" || mount?.state === "syncing")
        push({
          id: `pass:${folder.id}`, track: `folder:${folder.id}`, column: "now", way: mount.state === "scanning" ? "check" : "up", grantId: folder.id, ink,
          title: folder.name, reason: mount.state === "scanning" ? "Looking through" : "Syncing", progress: folder.progress,
          detail: folder.progress ? `${folder.progress.synced.toLocaleString()} of ${plural(folder.progress.total, "file")} in Spectra.` : undefined,
          actions: [{ label: "Cancel", run: { kind: "device", request: { action: "pause_folder", grantId: folder.id } } }],
        });
    });

  // What a newer Bridge says it is doing, file by file.
  const seen = new Set([...queue.now, ...queue.next].map((item) => item.track));
  for (const job of (live ? (status?.activity ?? []) : []) as BridgeActivity[]) {
    const track = job.path ? `path:${job.grantId}:${job.path}` : `job:${job.id}`;
    if (seen.has(track)) continue;
    const name = job.path ? baseName(job.path) : job.folder;
    push({
      id: `job:${job.id}`, track, column: job.phase === "running" ? "now" : "next",
      way: job.direction === "toSpectra" ? "up" : job.direction === "fromSpectra" ? "down" : "check",
      grantId: job.grantId, ink: job.grantId ? inks.get(job.grantId) : undefined, title: name || "A file",
      reason: job.reason ?? (job.direction === "toSpectra" ? "Sending to Spectra" : job.direction === "fromSpectra" ? "Saving here" : "Looking through"),
      progress: job.total ? { synced: job.synced ?? 0, total: job.total } : undefined, at: job.startedAt, actions: [],
    });
  }

  if (here?.updateNote && !here.updateRequired && /install/i.test(here.updateNote))
    push({ id: "update-ready", column: "next", way: "update", title: "Spectra for desktop", reason: "Update ready", detail: here.updateNote, actions: [] });

  /* Done. */
  const today = startOfDay(now);
  for (const [index, entry] of (here?.syncLog ?? []).entries()) {
    const read = readLogEntry(entry);
    const grant = entry.grantId ?? here?.folders.find((folder) => folder.name === entry.folder)?.id;
    if (read.way === "check") queue.lastCheckedAt = Math.max(queue.lastCheckedAt ?? 0, entry.at);
    if (entry.at >= today && (read.way === "up" || read.way === "down")) queue.today[read.way] += 1 + (entry.repeats ?? 0);
    push({
      id: `done:${entry.at}:${index}`,
      track: entry.path && grant ? `path:${grant}:${entry.path}` : `done:${entry.at}:${index}`,
      column: "done", way: read.way, title: read.title, reason: read.words, detail: entry.detail,
      grantId: grant, ink: grant ? inks.get(grant) : undefined, at: entry.at, repeats: entry.repeats || undefined, actions: [],
    });
  }
  queue.done.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return queue;
}

/** What each computer's pipe carries: files on their way each way, waiting, or stuck. */
export type DeviceFlow = { up: number; down: number; waiting: number; stuck: number; moving: boolean };

export function deviceFlows(model: DevicesModel, queue: HubQueue): Map<string, DeviceFlow> {
  const owner = new Map<string, string>();
  const devices = [...(model.thisComputer ? [model.thisComputer] : []), ...model.others];
  for (const device of devices) for (const folder of device.folders) owner.set(folder.id, deviceKey(device));
  const flows = new Map(devices.map((device) => [deviceKey(device), { up: 0, down: 0, waiting: 0, stuck: 0, moving: false } as DeviceFlow]));
  const flowOf = (item: QueueItem) => {
    const key = item.grantId ? owner.get(item.grantId) : model.thisComputer ? deviceKey(model.thisComputer) : undefined;
    return key ? flows.get(key) : undefined;
  };
  for (const item of queue.now) {
    const flow = flowOf(item);
    if (!flow) continue;
    flow.moving = true;
    if (item.way === "up") flow.up += itemFiles(item);
    else if (item.way === "down") flow.down += itemFiles(item);
  }
  for (const item of queue.next) {
    const flow = flowOf(item);
    if (flow) flow.waiting += itemFiles(item);
  }
  for (const item of queue.needs) {
    const flow = item.grantId ? flowOf(item) : undefined;
    if (flow && (item.way === "stuck" || item.way === "both")) flow.stuck += 1;
  }
  return flows;
}

export function deviceKey(device: DeviceView) {
  return device.isThisComputer ? "this" : (device.id ?? device.name);
}

/** The routine checks are hidden from Done unless asked for. */
export function visibleDone(queue: HubQueue, log: BridgeSyncLogEntry[], showChecks: boolean): QueueItem[] {
  if (showChecks) return queue.done;
  const routine = new Set(log.filter(isRoutineCheck).map((entry) => entry.at));
  return queue.done.filter((item) => !(item.way === "check" && item.at !== undefined && routine.has(item.at)));
}

/* The header's one sentence. */

export function hubSummary(input: {
  model: DevicesModel;
  queue: HubQueue;
  online: boolean;
  connecting: boolean;
  timeAgo: (at: number) => string;
}): HubSummary {
  const { model, queue, online } = input;
  const here = model.thisComputer;
  const anyone = here ?? model.others[0];
  if (!online) {
    const waiting = queue.next.length + queue.now.length;
    return { tone: "offline", sentence: waiting ? `You're offline. ${plural(waiting, "change")} ${waiting === 1 ? "waits and goes" : "wait and go"} when you're back.` : "You're offline. Changes wait and go when you're back." };
  }
  if (input.connecting) return { tone: "busy", sentence: "Setting up this computer." };
  if (!anyone) return { tone: "setup", sentence: "Use the files on your computer in Spectra." };
  if (queue.needs.length) return { tone: "attention", sentence: queue.needs.length === 1 ? "One thing needs you." : `${queue.needs.length} things need you.` };
  if (here?.live && here.paused) return { tone: "paused", sentence: "Paused. Nothing syncs until you resume." };
  if (here && !here.live) return { tone: "offline", sentence: "This computer isn't connected." };
  if (queue.now.length) {
    const files = queue.now.reduce((sum, item) => sum + itemFiles(item), 0);
    return { tone: "busy", sentence: queue.now.length === 1 && !queue.now[0]!.progress ? `Syncing ${queue.now[0]!.title}.` : `Syncing ${plural(files, "file")}.` };
  }
  const folders = [...(here?.folders ?? []), ...model.others.flatMap((device) => device.folders)];
  if (!folders.length) return { tone: "ok", sentence: "Connected. Add a folder or files to use them in Spectra." };
  const last = Math.max(0, ...[here, ...model.others].map((device) => device?.lastSyncAt ?? 0));
  return { tone: "ok", sentence: last ? `Everything's up to date. Last synced ${input.timeAgo(last)}.` : "Everything's up to date." };
}

/** The glyph each way draws with. */
export const WAY_GLYPH: Record<QueueWay, IconName> = {
  up: "arrowUp",
  down: "arrowDown",
  both: "compare",
  stuck: "problem",
  check: "done",
  wait: "clock",
  pause: "pause",
  new: "inbox",
  move: "folderTree",
  link: "layers",
  update: "download",
  offline: "offline",
};
