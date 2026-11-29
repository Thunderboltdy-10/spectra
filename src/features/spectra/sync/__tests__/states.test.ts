import { describe, expect, it } from "vitest";
import { presentSync } from "@/features/spectra/bridge/status";
import { SYNC_STATES, cueFromBinding, cueFromDeviceWord, cueFromPresentation, cueShows } from "../states";

const binding = { state: "settled" as const, connectionState: "active", pull: true, push: true };

describe("the six states", () => {
  it("has one word and one glyph each, and Synced draws nothing", () => {
    expect(Object.keys(SYNC_STATES)).toEqual(["synced", "syncing", "waiting", "needs-you", "paused", "no-access"]);
    expect(SYNC_STATES.synced.glyph).toBeNull();
    const glyphs = Object.values(SYNC_STATES).map((look) => look.glyph).filter(Boolean);
    expect(new Set(glyphs).size).toBe(glyphs.length);
  });

  it("shows Syncing only after two seconds", () => {
    expect(cueShows({ state: "synced" }, 0)).toBe(false);
    expect(cueShows({ state: "syncing", since: 1_000 }, 2_500)).toBe(false);
    expect(cueShows({ state: "syncing", since: 1_000 }, 3_000)).toBe(true);
    expect(cueShows({ state: "needs-you" }, 0)).toBe(true);
  });

  it("maps an open work's truth", () => {
    const base = { replicas: [], openConflictCount: 0, replicaPendingCount: 0, online: true };
    expect(cueFromPresentation(presentSync(base)).state).toBe("synced");
    expect(cueFromPresentation(presentSync({ ...base, openConflictCount: 1 })).state).toBe("needs-you");
    expect(cueFromPresentation(presentSync({ ...base, online: false })).state).toBe("waiting");
    expect(cueFromPresentation(presentSync({ ...base, readOnly: true })).state).toBe("synced");
    expect(cueFromPresentation(presentSync({ ...base, transportState: "permission_lost" })).state).toBe("waiting");
    expect(
      cueFromPresentation(presentSync({ ...base, transportError: "COLLABORATION_DEVICE_MISSING: gone" })).state,
    ).toBe("needs-you");
    expect(
      cueFromPresentation(presentSync({ ...base, transportError: "COLLABORATION_DEVICE_ELSEWHERE: other" })).state,
    ).toBe("waiting");
  });

  it("maps connector bindings", () => {
    expect(cueFromBinding(binding).state).toBe("synced");
    expect(cueFromBinding({ ...binding, state: "sending" }).state).toBe("syncing");
    expect(cueFromBinding({ ...binding, state: "waiting" }, { heldByBudget: true }).state).toBe("waiting");
    expect(cueFromBinding({ ...binding, state: "parked", lastError: "REMOTE_GONE" }).state).toBe("no-access");
    expect(cueFromBinding({ ...binding, state: "parked", lastError: "CONFLICT" }).state).toBe("needs-you");
    expect(cueFromBinding({ ...binding, connectionState: "revoked" }).state).toBe("no-access");
    expect(cueFromBinding({ ...binding, pull: false, push: false }).state).toBe("paused");
  });

  it("maps the Devices hub's words", () => {
    expect(cueFromDeviceWord("Connected").state).toBe("synced");
    expect(cueFromDeviceWord("Offline").state).toBe("waiting");
    expect(cueFromDeviceWord("Edited in both").state).toBe("needs-you");
    expect(cueFromDeviceWord("Can't find it").state).toBe("needs-you");
    expect(cueFromDeviceWord("Stopped syncing").state).toBe("paused");
  });
});
