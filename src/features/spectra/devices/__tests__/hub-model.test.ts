import { describe, expect, it } from "vitest";
import type { BridgeStatus, BridgeSyncLogEntry } from "../../bridge/client";
import { devicesModel, type CloudOverview } from "../devices-model";
import { buildQueue, hubSummary, isRoutineCheck, readLogEntry, visibleDone, type QueueInput } from "../hub-model";
import { groupBacklog } from "../sync-backlog";

const NOW = 1_800_000_000_000;

function status(overrides: Partial<BridgeStatus> = {}): BridgeStatus {
  return {
    version: "1.4.0",
    protocolVersion: "1.0",
    paired: true,
    cloudConnected: true,
    deviceId: "device-here",
    deviceName: "Pablo's laptop",
    paused: false,
    lastSyncAt: NOW - 60_000,
    mounts: [
      { id: "grant_a", label: "Biology", state: "active", detail: "Up to date", synced: 4, total: 4, doubleSyncRisk: false, friendlyPath: "Documents › Biology", paused: false, notIncluded: [], lastSyncAt: NOW - 60_000 },
    ],
    officeFiles: [],
    ...overrides,
  } as BridgeStatus;
}

const cloud: CloudOverview = {
  devices: [{ _id: "device-here", name: "Pablo's laptop", platform: "windows", appVersion: "1.4.0", protocolVersion: "1.0", lastSeenAt: NOW - 30_000, state: "active" }],
  mounts: [{ grantId: "grant_a", deviceId: "device-here", rootLabel: "Biology", state: "active", fileCount: 4 }],
};

function input(overrides: { status?: BridgeStatus; files?: Parameters<typeof groupBacklog>[0]; online?: boolean } = {}): QueueInput {
  const s = overrides.status ?? status();
  return {
    model: devicesModel({ local: { reachability: "connected", status: s }, cloud, now: NOW }),
    status: s,
    reachability: "connected",
    backlog: groupBacklog(overrides.files ?? []),
    cloud: { places: [], discovery: [], moves: [] },
    online: overrides.online ?? true,
    now: NOW,
  };
}

const log = (entry: Partial<BridgeSyncLogEntry>): BridgeSyncLogEntry => ({ at: NOW, folder: "Biology", kind: "scan", detail: "", repeats: 0, ...entry }) as BridgeSyncLogEntry;

describe("hub queue", () => {
  it("names files in the log from the path newer Bridges send, or from the sentence older ones write", () => {
    expect(readLogEntry(log({ kind: "toSpectra", path: "Labs/Cells.docx", detail: "anything" }))).toEqual({ way: "up", title: "Cells.docx", words: "Sent to Spectra" });
    expect(readLogEntry(log({ kind: "toSpectra", detail: "Sent the change to Labs/Cells.docx to Spectra" })).title).toBe("Cells.docx");
    expect(readLogEntry(log({ kind: "fromSpectra", path: "Labs\\Results.xlsx" }))).toEqual({ way: "down", title: "Results.xlsx", words: "Saved here" });
    expect(readLogEntry(log({ kind: "conflict", detail: "Essay.docx changed here and in Spectra at once; both versions are kept" }))).toMatchObject({ way: "both", title: "Essay.docx" });
    expect(readLogEntry(log({ kind: "error", detail: "Couldn't save Slides/Talk.pptx: file unavailable" }))).toEqual({ way: "stuck", title: "Talk.pptx", words: "Couldn't save" });
    expect(readLogEntry(log({ kind: "error", detail: "Sync stopped: disk full" }))).toMatchObject({ way: "stuck", title: "Biology", words: "Stopped syncing" });
    expect(readLogEntry(log({ detail: "Checked 12 files. Nothing new." })).words).toBe("12 files checked");
  });

  it("shows OneNote page titles as written and handles older saves without titles", () => {
    const page = { folder: "Biology notebook", path: "Labs/Cells ∕ Tissues.onepage" };
    const save = log({ ...page, kind: "fromSpectra", detail: "Saved to OneNote: Cells / Tissues" });
    const upload = log({ ...page, kind: "toSpectra", detail: "Sent to Spectra: Cells / Tissues" });
    expect(readLogEntry(save)).toEqual({ way: "down", title: "Cells / Tissues", words: "Saved to OneNote" });
    expect(readLogEntry(upload)).toEqual({ way: "up", title: "Cells / Tissues", words: "Sent to Spectra" });
    expect(readLogEntry(log({ folder: "OneNote", kind: "fromSpectra", detail: "Saved to OneNote" }))).toEqual({ way: "down", title: "OneNote page", words: "Saved to OneNote" });
    expect(isRoutineCheck(log({ folder: page.folder, detail: "5 pages up to date" }))).toBe(true);
  });

  it("hides routine checks from Done unless asked for", () => {
    const entries = [log({ at: NOW - 3, detail: "Checked 12 files. Nothing new." }), log({ at: NOW - 2, kind: "toSpectra", folder: "OneNote", detail: "5 pages up to date" }), log({ at: NOW - 1, kind: "toSpectra", path: "Cells.docx", detail: "" })];
    expect(isRoutineCheck(entries[0]!)).toBe(true);
    const queue = buildQueue(input({ status: status({ syncLog: entries } as Partial<BridgeStatus>) }));
    expect(visibleDone(queue, entries, false).map((item) => item.title)).toEqual(["Cells.docx"]);
    expect(visibleDone(queue, entries, true)).toHaveLength(3);
  });

  it("shows a few waiting files as their own rows and many as one", () => {
    const few = buildQueue(input({ files: [1, 2].map((n) => ({ grantId: "grant_a", workId: `w${n}`, path: `F${n}.docx`, direction: "toComputer" as const, stage: "moving" as const, at: NOW - 1_000 })) }));
    expect(few.now.map((item) => item.title)).toEqual(["F1.docx", "F2.docx"]);
    const many = buildQueue(input({ files: [1, 2, 3, 4, 5].map((n) => ({ grantId: "grant_a", workId: `w${n}`, path: `F${n}.docx`, direction: "toSpectra" as const, stage: "moving" as const, at: NOW - 1_000 })) }));
    expect(many.now).toHaveLength(1);
    expect(many.now[0]).toMatchObject({ title: "5 files in Biology", count: 5, way: "up" });
  });

  it("says why work waits: offline, paused, or a file open in Office", () => {
    const file = { grantId: "grant_a", workId: "w1", path: "Essay.docx", direction: "toComputer" as const };
    expect(buildQueue(input({ files: [file], online: false })).next[0]?.reason).toBe("Waiting for internet");
    const paused = status({ mounts: [{ ...status().mounts[0]!, paused: true }] });
    expect(buildQueue(input({ files: [file], status: paused })).next.find((item) => item.title === "Essay.docx")?.reason).toBe("Paused");
    const open = status({ officeFiles: [{ name: "Essay.docx" }] } as Partial<BridgeStatus>);
    expect(buildQueue(input({ files: [file], status: open })).next[0]?.reason).toBe("Open in Word");
  });

  it("calls a file moving only while it is: what stopped or waits goes up next, with why", () => {
    const file = { grantId: "grant_a", workId: "w1", path: "Essay.docx", direction: "toComputer" as const };
    const read = (extra: object, s?: BridgeStatus) => {
      const queue = buildQueue(input({ files: [{ ...file, ...extra }], status: s }));
      return queue.now[0] ? `now: ${queue.now[0].reason}` : queue.next[0] ? `next: ${queue.next[0].reason}` : "nothing";
    };
    expect(read({ stage: "moving", at: NOW - 5_000 })).toBe("now: Saving to this computer");
    expect(read({ stage: "moving", at: NOW - 10 * 60_000 })).toBe("next: Trying again soon");
    expect(read({ stage: "waiting", why: "office-locked", at: NOW })).toBe("next: Open in Word");
    expect(read({ stage: "waiting", why: "settling", at: NOW })).toBe("next: In a few seconds");
    expect(read({ stage: "waiting", why: "save-failed", at: NOW, retryAt: NOW + 10 * 60_000 })).toMatch(/^next: Trying again at /);
    // A server from before it said where a file stands never has it moving for days.
    expect(read({})).toBe("next: On its way");
    // Spectra has the file's newest bytes: nothing waits.
    expect(read({ direction: "toSpectra", stage: "opened" })).toBe("nothing");
    // The computer's own word wins.
    const job = { id: "move-1", grantId: "grant_a", folder: "Biology", path: "Essay.docx", direction: "fromSpectra" as const, phase: "running" as const };
    const working = status({ activity: [job] } as Partial<BridgeStatus>);
    expect(read({ stage: "waiting", why: "queued", at: NOW - 60 * 60_000 }, working)).toBe("now: Saving to this computer");
    expect(buildQueue(input({ files: [{ ...file, stage: "moving", at: NOW }], status: working })).now).toHaveLength(1);
  });

  it("reads what a newer Bridge says it sent, moved, or could not send", () => {
    expect(readLogEntry(log({ kind: "toSpectra", detail: "Sent 40 files to Spectra" }))).toEqual({ way: "up", title: "Biology", words: "40 files sent" });
    expect(readLogEntry(log({ kind: "toSpectra", path: "New/Cells.docx", detail: "Moved from Old/Cells.docx" }))).toEqual({ way: "move", title: "Cells.docx", words: "Moved" });
    expect(readLogEntry(log({ kind: "error", path: "Film.mov", detail: "Couldn't send Film.mov: too large" }))).toEqual({ way: "stuck", title: "Film.mov", words: "Couldn't send" });
    const waits = log({ path: "Cells.docx", detail: "Cells.docx is new and waits for your answer" });
    expect(readLogEntry(waits)).toEqual({ way: "new", title: "Cells.docx", words: "Waits for your answer" });
    expect(isRoutineCheck(waits)).toBe(false);
  });

  it("puts a file edited in both places in Needs you, with one way to fix it", () => {
    const queue = buildQueue(input({ files: [{ grantId: "grant_a", workId: "w9", path: "Plan.docx", direction: "conflict" }] }));
    expect(queue.needs).toHaveLength(1);
    expect(queue.needs[0]).toMatchObject({ way: "both", reason: "Edited in both" });
    expect(queue.needs[0]!.actions[0]).toMatchObject({ label: "Combine", run: { kind: "open", href: "/library?artifactId=w9" } });
  });
});

describe("hub sentence", () => {
  const timeAgo = () => "a minute ago";
  it("leads with what needs a person, then what moves, then all clear", () => {
    const calm = input();
    expect(hubSummary({ model: calm.model, queue: buildQueue(calm), online: true, connecting: false, timeAgo })).toEqual({ tone: "ok", sentence: "Everything's up to date. Last synced a minute ago." });
    const busy = input({ files: [{ grantId: "grant_a", workId: "w1", path: "Essay.docx", direction: "toSpectra", stage: "moving", at: NOW }] });
    expect(hubSummary({ model: busy.model, queue: buildQueue(busy), online: true, connecting: false, timeAgo }).sentence).toBe("Syncing Essay.docx.");
    const waits = input({ files: [{ grantId: "grant_a", workId: "w1", path: "Essay.docx", direction: "toComputer", stage: "waiting", why: "office-locked", at: NOW }] });
    expect(hubSummary({ model: waits.model, queue: buildQueue(waits), online: true, connecting: false, timeAgo })).toEqual({ tone: "ok", sentence: "Essay.docx waits: open in Word." });
    const stuck = input({ files: [{ grantId: "grant_a", workId: "w1", path: "Essay.docx", direction: "conflict" }] });
    expect(hubSummary({ model: stuck.model, queue: buildQueue(stuck), online: true, connecting: false, timeAgo })).toEqual({ tone: "attention", sentence: "One thing needs you." });
  });

  it("says changes wait while offline", () => {
    const off = input({ online: false, files: [{ grantId: "grant_a", workId: "w1", path: "Essay.docx", direction: "toSpectra" }] });
    expect(hubSummary({ model: off.model, queue: buildQueue(off), online: false, connecting: false, timeAgo }).sentence).toBe("You're offline. 1 change waits and goes when you're back.");
  });
});
