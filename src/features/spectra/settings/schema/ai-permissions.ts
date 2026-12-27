/*
 * Spectra AI permissions (docs/workspace/07-ai.md, "Permissions"). Every
 * command has one class:
 *
 * - Read: allowed; the person can turn reading off per area.
 * - Change: allowed, because every change has Undo; the person can set an
 *   area to "Ask first".
 * - Outward (send, invite, share, publish) and Remove (delete, stop syncing):
 *   always an approval card. Nothing in Settings turns that off.
 *
 * A step that asks names a category, so the approval, the worker and Convex
 * agree on what the person's answer covers. Only the person changes these,
 * in Settings or with "Always allow" on a Change approval; the AI's settings
 * command rejects any patch that touches them.
 */

export const PERMISSION_CLASSES = ["read", "change", "outward", "remove"] as const;
export type PermissionClass = (typeof PERMISSION_CLASSES)[number];

/** The areas a person can set to Ask first (Change) or turn off (Read). */
export const PERMISSION_AREAS = ["library", "calendar", "mail", "connections", "desktop"] as const;
export type PermissionArea = (typeof PERMISSION_AREAS)[number];

export const PERMISSION_AREA_LABELS: Record<PermissionArea, string> = {
  library: "Library",
  calendar: "Calendar",
  mail: "Mail",
  connections: "Connections",
  desktop: "Files on your computers",
};

export const PERMISSION_AREA_DESCRIPTIONS: Record<PermissionArea, string> = {
  library: "Artifacts, folders and workspaces: making, editing, moving and organising them.",
  calendar: "Events and tasks without guests.",
  mail: "Writing drafts and sending email.",
  connections: "Connecting accounts and computers, and what syncs from ManageBac.",
  desktop: "Saving Spectra's changes to files in your synced folders.",
};

/** Areas Spectra has today. */
export const PERMISSION_AREAS_SHOWN: readonly PermissionArea[] = ["library", "calendar", "mail", "connections", "desktop"];

export const PERMISSION_CATEGORIES = [
  "settings",
  "library_changes",
  "calendar_changes",
  "mail_changes",
  "connections",
  "bridge_files",
  "managebac",
  "external_send",
  "sharing",
  "permanent_delete",
  "remove_pages",
  "stop_syncing",
] as const;

export type PermissionCategory = (typeof PERMISSION_CATEGORIES)[number];

/** Each category's class, and the area that decides a Change. */
export const CATEGORY_PERMISSION: Record<PermissionCategory, { class: PermissionClass; area?: PermissionArea }> = {
  settings: { class: "change" },
  library_changes: { class: "change", area: "library" },
  calendar_changes: { class: "change", area: "calendar" },
  mail_changes: { class: "change", area: "mail" },
  connections: { class: "change", area: "connections" },
  managebac: { class: "change", area: "connections" },
  bridge_files: { class: "change", area: "desktop" },
  external_send: { class: "outward" },
  sharing: { class: "outward" },
  permanent_delete: { class: "remove" },
  remove_pages: { class: "remove" },
  stop_syncing: { class: "remove" },
};

/** The category a Change in an area asks under. */
export const AREA_CATEGORY: Record<PermissionArea, PermissionCategory> = {
  library: "library_changes",
  calendar: "calendar_changes",
  mail: "mail_changes",
  connections: "connections",
  desktop: "bridge_files",
};

/** Plain names, for approvals and the activity feed. */
export const PERMISSION_CATEGORY_LABELS: Record<PermissionCategory, string> = {
  settings: "settings changes",
  library_changes: "Library changes",
  calendar_changes: "Calendar changes",
  mail_changes: "Mail changes",
  connections: "connection changes",
  managebac: "ManageBac changes",
  bridge_files: "changes to files on your computers",
  external_send: "sending outside Spectra",
  sharing: "sharing",
  permanent_delete: "permanent deletion",
  remove_pages: "removing pages",
  stop_syncing: "stopping sync",
};

/** Keys inside the `ai` preference section that hold permission choices. */
export const AI_PERMISSION_PREFERENCE_KEYS = [
  "permissionAskFirst",
  "permissionReadOff",
  "suggestEdits",
  // Older choices, no longer read. The AI may not write them either.
  "permissionFullControl",
  "permissionAllow",
  "permissionDeny",
] as const;

/** One area's row in Settings. */
export type AreaChoice = "allow" | "ask" | "off";

export const AREA_CHOICE_OPTIONS: ReadonlyArray<{ value: AreaChoice; label: string }> = [
  { value: "allow", label: "Read and change" },
  { value: "ask", label: "Ask before changes" },
  { value: "off", label: "Don't read" },
];

/** The stored shape, as the `ai` preference section holds it. */
export type StoredPermissionPreferences = {
  permissionAskFirst: PermissionArea[];
  permissionReadOff: PermissionArea[];
};

export function isPermissionCategory(value: unknown): value is PermissionCategory {
  return typeof value === "string" && (PERMISSION_CATEGORIES as readonly string[]).includes(value);
}

export function isPermissionArea(value: unknown): value is PermissionArea {
  return typeof value === "string" && (PERMISSION_AREAS as readonly string[]).includes(value);
}

export function areaChoice(prefs: StoredPermissionPreferences, area: PermissionArea): AreaChoice {
  if (prefs.permissionReadOff.includes(area)) return "off";
  if (prefs.permissionAskFirst.includes(area)) return "ask";
  return "allow";
}

/** The patch for one area's row. Not reading an area also asks before changing it. */
export function areaChoicePatch(prefs: StoredPermissionPreferences, area: PermissionArea, choice: AreaChoice): StoredPermissionPreferences {
  const without = (list: PermissionArea[]) => list.filter((entry) => entry !== area);
  return {
    permissionAskFirst: choice === "allow" ? without(prefs.permissionAskFirst) : [...without(prefs.permissionAskFirst), area],
    permissionReadOff: choice === "off" ? [...without(prefs.permissionReadOff), area] : without(prefs.permissionReadOff),
  };
}

/**
 * The one decision every enforcement point shares: the harness loop, the
 * worker and Convex. Outward and Remove always ask; a Change asks only in an
 * area set to Ask first; a Read is refused only in an area turned off.
 */
export function classDecision(
  permission: PermissionClass,
  area: PermissionArea | undefined,
  prefs: StoredPermissionPreferences,
): "allow" | "ask" | "deny" {
  if (permission === "outward" || permission === "remove") return "ask";
  if (!area) return "allow";
  if (permission === "read") return prefs.permissionReadOff.includes(area) ? "deny" : "allow";
  return prefs.permissionAskFirst.includes(area) ? "ask" : "allow";
}

/** Reads the `ai` preference section (any shape) into the stored choices. */
export function storedPermissions(ai: unknown): StoredPermissionPreferences {
  const record = ai && typeof ai === "object" && !Array.isArray(ai) ? (ai as Record<string, unknown>) : {};
  const areas = (value: unknown) => (Array.isArray(value) ? [...new Set(value.filter(isPermissionArea))] : []);
  return { permissionAskFirst: areas(record.permissionAskFirst), permissionReadOff: areas(record.permissionReadOff) };
}

/** True when a settings patch would change the AI's own permissions. */
export function patchTouchesAiPermissions(patch: unknown): boolean {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return false;
  const record = patch as Record<string, unknown>;
  const ai = record.ai;
  const inAi =
    Boolean(ai) &&
    typeof ai === "object" &&
    !Array.isArray(ai) &&
    AI_PERMISSION_PREFERENCE_KEYS.some((key) => key in (ai as Record<string, unknown>));
  const topLevel = AI_PERMISSION_PREFERENCE_KEYS.some((key) => key in record);
  return inAi || topLevel;
}
