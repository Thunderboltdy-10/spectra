import type { IconName } from "@/components/icons/glyphs";
import type { SyncPresentation } from "@/features/spectra/bridge/status";
import type { CloudBinding } from "@/features/spectra/connectors/cloud-links";

/**
 * The six states every synced thing is in (docs/workspace/01-map.md, "States").
 * One word each, one glyph each, the same in the Library, the Devices hub,
 * Connections and an open work's header. Synced shows nothing: quiet is the
 * normal case.
 */
export type SyncState = "synced" | "syncing" | "waiting" | "needs-you" | "paused" | "no-access";

export type SyncStateLook = {
  /** The word, shown on hover and in Details. */
  word: string;
  /** Null for Synced: nothing is drawn. */
  glyph: IconName | null;
  /** A design token for the glyph's accent. */
  accent: string;
};

export const SYNC_STATES: Record<SyncState, SyncStateLook> = {
  synced: { word: "Synced", glyph: null, accent: "var(--success)" },
  syncing: { word: "Syncing", glyph: "syncing", accent: "var(--accent-cyan)" },
  waiting: { word: "Waiting", glyph: "clock", accent: "var(--text-tertiary)" },
  "needs-you": { word: "Needs you", glyph: "needsYou", accent: "var(--warning)" },
  paused: { word: "Paused", glyph: "pause", accent: "var(--text-tertiary)" },
  "no-access": { word: "No access", glyph: "unlinked", accent: "var(--danger)" },
};

/** Where a synced thing comes from. Copies and Spectra-only artifacts have none. */
export type SyncSource = "computer" | "drive" | "onedrive" | "notion" | "school";

export const SOURCE_LOOK: Record<SyncSource, { word: string; glyph: IconName }> = {
  computer: { word: "On your computer", glyph: "computer" },
  drive: { word: "Google Drive", glyph: "drive" },
  onedrive: { word: "OneDrive", glyph: "onedrive" },
  notion: { word: "Notion", glyph: "notion" },
  school: { word: "School", glyph: "school" },
};

/** A state, why it's in it (one plain sentence) and, for Syncing, how many are moving. */
export type SyncCue = {
  state: SyncState;
  why?: string;
  count?: number;
  /** When it started syncing, so a quick save never flashes the glyph. */
  since?: number;
};

/** Syncing only shows once it has taken this long. */
export const SYNCING_SHOWS_AFTER_MS = 2_000;

/** Whether the cue draws anything at all right now. */
export function cueShows(cue: SyncCue | null | undefined, now: number): boolean {
  if (!cue || cue.state === "synced") return false;
  if (cue.state === "syncing") return cue.since === undefined || now - cue.since >= SYNCING_SHOWS_AFTER_MS;
  return true;
}

/** An open work's sync truth (bridge/status.ts presentSync) in the six states. */
export function cueFromPresentation(presentation: SyncPresentation): SyncCue {
  const why = presentation.detail || undefined;
  switch (presentation.key) {
    case "file-gone":
    case "conflict":
    case "error":
      return { state: "needs-you", why };
    case "device":
      return { state: presentation.label === "Not on this computer" ? "needs-you" : "waiting", why };
    case "access":
      return { state: presentation.action?.kind === "sign-in" ? "no-access" : "waiting", why };
    case "offline":
    case "unavailable":
    case "file-away":
      return { state: "waiting", why };
    case "saving":
    case "syncing":
      return presentation.state === "offline" || presentation.tone === "warning"
        ? { state: "waiting", why }
        : { state: "syncing", why };
    default:
      return { state: "synced" };
  }
}

const NO_ACCESS_ERRORS = ["CONNECTION_REVOKED", "REMOTE_GONE", "REMOTE_FORBIDDEN"];

/** A connector binding (Notion, Google) in the six states. */
export function cueFromBinding(
  binding: Pick<CloudBinding, "state" | "connectionState" | "lastError" | "pull" | "push" | "note">,
  options: { heldByBudget?: boolean } = {},
): SyncCue {
  if (binding.connectionState !== "active") return { state: "no-access", why: "The connection was turned off or lost." };
  if (!binding.pull && !binding.push) return { state: "paused" };
  if (binding.state === "parked") {
    const code = binding.lastError ?? "";
    if (NO_ACCESS_ERRORS.some((known) => code.startsWith(known))) return { state: "no-access", why: binding.note };
    return { state: "needs-you", why: binding.note };
  }
  if (binding.state === "waiting" && binding.lastError === "SYNC_BUDGET") {
    return { state: "waiting", why: "A lot has synced lately, so this one is waiting its turn. It goes by itself." };
  }
  if (binding.state === "waiting" || binding.state === "sending") {
    return options.heldByBudget ? { state: "waiting", why: binding.note } : { state: "syncing" };
  }
  return { state: "synced" };
}

/** The Devices hub's words (devices/hub-model.ts) in the six states. */
export function cueFromDeviceWord(word: string, why?: string): SyncCue {
  switch (word) {
    case "Connected":
      return { state: "synced" };
    case "Offline":
      return { state: "waiting", why };
    case "Edited in both":
    case "Can't find it":
      return { state: "needs-you", why };
    case "Stopped syncing":
    case "Paused":
      return { state: "paused", why };
    case "Needs attention":
    case "Out of date":
      return { state: "needs-you", why };
    case "Syncing":
      return { state: "syncing", why };
    default:
      return { state: "waiting", why };
  }
}
