import { describe, expect, it } from "vitest";
import {
  DEVICE_ONLINE_MS,
  devicesModel,
  liveFolder,
  nativeWritesChoice,
  nativeWritesPlan,
  problemSentence,
  timeAgo,
  type CloudOverview,
  type LocalBridge,
} from "../devices-model";
import type { StoredPermissionPreferences } from "../../settings/schema/ai-permissions";
import { bridgeDownloadUrl, bridgePlatform, type BridgeMount, type BridgeStatus } from "../../bridge/client";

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
    mounts: [],
    officeFiles: [],
    ...overrides,
  } as BridgeStatus;
}

function mount(overrides: Partial<BridgeStatus["mounts"][number]> = {}) {
  return {
    id: "grant_a",
    label: "Biology",
    state: "active",
    detail: "Up to date",
    synced: 4,
    total: 4,
    doubleSyncRisk: false,
    friendlyPath: "Documents › Biology",
    paused: false,
    notIncluded: [],
    lastSyncAt: NOW - 60_000,
    ...overrides,
  };
}

const cloud: CloudOverview = {
  devices: [
    { _id: "device-here", name: "Pablo's laptop", platform: "windows", appVersion: "1.4.0", protocolVersion: "1.0", lastSeenAt: NOW - 30_000, state: "active" },
    {
      _id: "device-desk",
      name: "Desk PC",
      platform: "windows",
      appVersion: "1.4.0",
      protocolVersion: "1.0",
      lastSeenAt: NOW - 2 * 60_000,
      state: "active",
      health: { paused: false, folders: 1, problem: "folder-unavailable", problemFolder: "Physics", reportedAt: NOW - 2 * 60_000 },
    },
    { _id: "device-old", name: "Old Mac", platform: "macos", appVersion: "1.2.0", protocolVersion: "1.0", lastSeenAt: NOW - 3 * 86_400_000, state: "active" },
  ],
  mounts: [
    { grantId: "grant_a", deviceId: "device-here", rootLabel: "Biology", state: "active", fileCount: 4 },
    { grantId: "grant_gone", deviceId: "device-here", rootLabel: "History", state: "active", fileCount: 12 },
    { grantId: "grant_p", deviceId: "device-desk", rootLabel: "Physics", state: "active", fileCount: 9 },
  ],
};

const connected = (s: BridgeStatus): LocalBridge => ({ reachability: "connected", status: s });

describe("devices model", () => {
  it("another computer reads as in step only when nothing is waiting for it, and its notebooks wear OneNote's mark", () => {
    const desk = { ...cloud.devices[1]!, health: { paused: false, folders: 2, reportedAt: NOW - 60_000 } };
    const overview: CloudOverview = {
      devices: [desk],
      mounts: [
        { grantId: "grant_p", deviceId: "device-desk", rootLabel: "Physics", state: "active", fileCount: 9 },
        { grantId: "grant_n", deviceId: "device-desk", rootLabel: "Chemistry notebook", state: "active", fileCount: 40, provider: "onenote" },
      ],
    };
    const local: LocalBridge = { reachability: "not-set-up", status: null };
    const calm = devicesModel({ local, cloud: overview, now: NOW }).others[0]!;
    expect(calm).toMatchObject({ tone: "ok", label: "Connected" });
    expect(calm.folders[1]).toMatchObject({ kind: "onenote", path: "From OneNote", detail: "40 pages" });

    const file = { workId: "w1", path: "Physics/Lab.docx", direction: "toComputer" as const };
    const backlog = {
      byFolder: new Map([["grant_p", { toComputer: [file], toSpectra: [], conflict: [], problem: [] }]]),
      byWork: new Map([["w1", "toComputer" as const]]),
    };
    expect(devicesModel({ local, cloud: overview, now: NOW, backlog }).others[0]).toMatchObject({ tone: "busy", label: "Syncing", detail: "1 file on its way." });

    const retrying = { ...desk, health: { ...desk.health, problem: "folder-waiting", problemFolder: "Physics" } };
    expect(devicesModel({ local, cloud: { ...overview, devices: [retrying] }, now: NOW }).others[0])
      .toMatchObject({ tone: "busy", label: "Waiting to retry", detail: "Physics waits for its next try." });
  });

  it("does not present deliberately detached files or folders as connection failures", () => {
    const detached: CloudOverview = { ...cloud, mounts: [...cloud.mounts, { grantId: "removed", deviceId: "device-here", rootLabel: "Removed.docx", selectedFile: "Removed.docx", state: "detached", fileCount: 1 }] };
    const view = devicesModel({ local: connected(status()), cloud: detached, now: NOW }).thisComputer;
    expect(view?.folders.some((folder) => folder.id === "removed")).toBe(false);
    expect(view?.tone).toBe("ok");
  });
  it("shows no row for this computer until it is paired, so the page offers to connect it", () => {
    const model = devicesModel({ local: { reachability: "not-set-up", status: null }, cloud, now: NOW });
    expect(model.thisComputer).toBeNull();
    expect(model.others.map((device) => device.name)).toEqual(["Pablo's laptop", "Desk PC", "Old Mac"]);
  });

  it("names this computer, its state and version, and keeps it out of other devices", () => {
    const model = devicesModel({ local: connected(status({ mounts: [mount()] })), cloud, now: NOW });
    expect(model.thisComputer).toMatchObject({ name: "Pablo's laptop", label: "Connected", tone: "ok", version: "1.4.0", live: true });
    expect(model.others.map((device) => device.id)).toEqual(["device-desk", "device-old"]);
  });

  it("lists live folders by friendly path and remembered ones as not connected", () => {
    const model = devicesModel({ local: connected(status({ mounts: [mount()] })), cloud, now: NOW });
    expect(model.thisComputer?.folders).toMatchObject([
      { id: "grant_a", path: "Documents › Biology", label: "Synced 4 files", actionable: true },
      { id: "grant_gone", path: "History", label: "Not connected", actionable: false },
    ]);
  });

  it("shows a progress line while a folder syncs", () => {
    const model = devicesModel({ local: connected(status({ mounts: [mount({ state: "syncing", synced: 2, total: 9 })] })), cloud: null, now: NOW });
    expect(model.thisComputer).toMatchObject({ label: "Syncing", tone: "busy" });
    expect(model.thisComputer?.folders[0]).toMatchObject({ label: "Syncing", progress: { synced: 2, total: 9 } });
  });

  it("says a problem in plain words with its fix", () => {
    const model = devicesModel({ local: connected(status({ mounts: [mount({ state: "unavailable" })] })), cloud: null, now: NOW });
    expect(model.thisComputer).toMatchObject({
      label: "Needs attention",
      problem: "Couldn't reach Documents › Biology. Check the folder still exists.",
    });
  });

  it("a paused folder is never a problem, and pausing everything pauses the computer", () => {
    const pausedFolder = devicesModel({ local: connected(status({ mounts: [mount({ state: "unavailable", paused: true })] })), cloud: null, now: NOW });
    expect(pausedFolder.thisComputer).toMatchObject({ label: "Connected" });
    expect(pausedFolder.thisComputer?.folders[0]).toMatchObject({ label: "Paused", paused: true });
    const pausedAll = devicesModel({ local: connected(status({ paused: true, mounts: [mount()] })), cloud: null, now: NOW });
    expect(pausedAll.thisComputer).toMatchObject({ label: "Paused", paused: true });
    expect(pausedAll.thisComputer?.folders[0]).toMatchObject({ label: "Paused" });
  });

  it("keeps a paired computer whose Bridge is not running, as not connected", () => {
    const model = devicesModel({ local: { reachability: "not-running", status: status({ paired: false }) }, cloud, now: NOW });
    expect(model.thisComputer).toMatchObject({ label: "Not connected", live: false, tone: "offline" });
    expect(model.thisComputer?.folders.every((folder) => !folder.actionable)).toBe(true);
  });

  it("tells apart a Bridge that still reports to Spectra but this browser can't reach, from one that stopped", () => {
    const unreachable = devicesModel({ local: { reachability: "not-running", status: status({ paired: false }) }, cloud, now: NOW });
    expect(unreachable.thisComputer?.detail).toMatch(/is on, but this browser can't reach it/);
    const quiet = devicesModel({ local: { reachability: "not-running", status: status({ paired: false }) }, cloud, now: NOW + DEVICE_ONLINE_MS });
    expect(quiet.thisComputer?.detail).toBe("Spectra for desktop isn't running. Open it, then try again.");
    const running = devicesModel({ local: { reachability: "running", status: status({ paired: false }) }, cloud, now: NOW });
    expect(running.thisComputer?.detail).toBe("Spectra for desktop is open. Try again to connect this browser.");
  });

  it("says out of date when this Bridge is too old", () => {
    const model = devicesModel({ local: { reachability: "update-required", status: status() }, cloud, now: NOW });
    expect(model.thisComputer).toMatchObject({ label: "Out of date", updateRequired: true });
  });

  it("says when Spectra holds a computer's syncing, and asks an old version to update", () => {
    const held = (hold: "stopped" | "update") => ({ ...cloud, devices: cloud.devices.map((device) => ({ ...device, health: undefined, hold })) });
    const waiting = devicesModel({ local: connected(status()), cloud: held("stopped"), now: NOW });
    expect(waiting.thisComputer).toMatchObject({ tone: "paused", label: "Waiting" });
    expect(waiting.others[0]).toMatchObject({ tone: "paused", label: "Waiting" });
    const update = devicesModel({ local: connected(status()), cloud: held("update"), now: NOW });
    expect(update.thisComputer).toMatchObject({ updateRequired: true });
    expect(update.others[0]).toMatchObject({ label: "Out of date", updateRequired: true });
  });

  it("forgets this computer once Spectra no longer knows it", () => {
    const removed = { ...cloud, devices: cloud.devices.filter((device) => device._id !== "device-here") };
    const model = devicesModel({ local: { reachability: "not-running", status: status({ paired: false }) }, cloud: removed, now: NOW });
    expect(model.thisComputer).toBeNull();
  });

  it("shows other devices with when each was last seen and their reported health", () => {
    const model = devicesModel({ local: connected(status()), cloud, now: NOW });
    const [desk, old] = model.others;
    expect(desk).toMatchObject({ online: true, label: "Needs attention", problem: "Couldn't reach Physics. Check the folder still exists." });
    expect(desk.folders).toMatchObject([{ path: "Physics", label: "On that computer", actionable: false }]);
    expect(old).toMatchObject({ online: false, label: "Offline", detail: "Last seen 3 days ago." });
  });

  it("counts a device online for a while after it reports", () => {
    const edge = { ...cloud, devices: [{ ...cloud.devices[1], lastSeenAt: NOW - DEVICE_ONLINE_MS + 1 }] };
    expect(devicesModel({ local: connected(status()), cloud: edge, now: NOW }).others[0].online).toBe(true);
    edge.devices[0].lastSeenAt = NOW - DEVICE_ONLINE_MS;
    expect(devicesModel({ local: connected(status()), cloud: edge, now: NOW }).others[0].online).toBe(false);
  });

  it("writes problems and times as people say them", () => {
    expect(problemSentence("folder-error", "Biology")).toBe("Biology stopped syncing. Try again.");
    expect(problemSentence(undefined)).toBeUndefined();
    expect(timeAgo(NOW - 20_000, NOW)).toBe("just now");
    expect(timeAgo(NOW - 60_000, NOW)).toBe("1 minute ago");
    expect(timeAgo(NOW - 2 * 3_600_000, NOW)).toBe("2 hours ago");
  });
});

describe("native writes", () => {
  const prefs: StoredPermissionPreferences = { permissionAskFirst: [], permissionReadOff: [] };
  it("reads never unless files write back, then ask or always from the desktop files area", () => {
    expect(nativeWritesChoice("manual", prefs)).toBe("never");
    expect(nativeWritesChoice("bidirectional", { ...prefs, permissionAskFirst: ["desktop"] })).toBe("ask");
    expect(nativeWritesChoice("bidirectional", prefs)).toBe("always");
    expect(nativeWritesChoice("bidirectional", { ...prefs, permissionAskFirst: ["library"] })).toBe("always");
  });

  it("plans the smallest change: the sync preset and the permission", () => {
    expect(nativeWritesPlan("never", "bidirectional")).toEqual({ preset: "spectra", permission: null });
    expect(nativeWritesPlan("never", "manual")).toEqual({ preset: null, permission: null });
    expect(nativeWritesPlan("ask", "manual")).toEqual({ preset: "both", permission: "ask" });
    expect(nativeWritesPlan("always", "bidirectional")).toEqual({ preset: null, permission: "allow" });
  });
});

describe("Bridge download", () => {
  it("picks the system from what the browser reports", () => {
    expect(bridgePlatform({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" })).toBe("windows");
    expect(bridgePlatform({ userAgentData: { platform: "macOS" } })).toBe("macos");
    expect(bridgePlatform({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" })).toBe("other");
  });

  it("offers a download only where Bridge runs", () => {
    expect(bridgeDownloadUrl("windows")).toMatch(/\/windows$/);
    expect(bridgeDownloadUrl("macos")).toMatch(/\/macos$/);
    expect(bridgeDownloadUrl("other")).toBeNull();
  });

  it("says done for what is done, and syncing only while files move", () => {
    const read = (over: Partial<BridgeMount>) => {
      const view = liveFolder(mount(over), false);
      return `${view.tone}: ${view.label}`;
    };
    expect(read({ state: "active", synced: 12, total: 12 })).toBe("ok: Synced 12 files");
    expect(read({ state: "syncing", synced: 12, total: 12 })).toBe("ok: Synced 12 files");
    expect(read({ state: "syncing", synced: 3, total: 12 })).toBe("busy: Syncing");
    expect(read({ state: "syncing", synced: 0, total: 12, lastSyncAt: NOW })).toBe("ok: Checking for changes");
    expect(read({ state: "syncing", synced: 0, total: 12, lastSyncAt: null })).toBe("busy: Syncing");
    expect(read({ state: "scanning", synced: 0, total: 0, lastSyncAt: NOW })).toBe("ok: Checking for changes");
    expect(read({ state: "waiting", selectionKind: "onenote", detail: "OneNote is closed", synced: 1, total: 1 })).toBe("offline: OneNote is closed");
    expect(read({ state: "waiting", synced: 1, total: 4 })).toBe("offline: Waiting to retry");
  });
});
