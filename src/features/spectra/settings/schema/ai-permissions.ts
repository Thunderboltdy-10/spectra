/*
 * What the parts of Spectra call the actions of the one engine
 * (shared/permissions.ts; docs/workspace/07-ai.md, "Permissions").
 *
 * An area is where an ordinary change falls. A category names a step that may
 * ask, so the approval, the worker and Convex agree on what the person's answer
 * covers. Each has its row in the engine's table, and only the engine decides.
 * Only the person changes the choice, in Settings, Setup or the command menu;
 * the AI's settings command rejects any patch that touches it.
 */
import { decide, isHeld, isRow, readPermissions, type Decision, type PermissionAction, type Permissions, type RowAnswer } from "../../../../../shared/permissions";

export const PERMISSION_CLASSES = ["read", "change", "outward", "remove"] as const;
export type PermissionClass = (typeof PERMISSION_CLASSES)[number];

export const PERMISSION_AREAS = ["library", "calendar", "mail", "connections", "desktop"] as const;
export type PermissionArea = (typeof PERMISSION_AREAS)[number];

export const PERMISSION_CATEGORIES = [
  "settings",
  "library_changes",
  "calendar_changes",
  "mail_changes",
  "connections",
  "bridge_files",
  "managebac",
  "external_send",
  "publishing",
  "sharing",
  "permanent_delete",
  "remove_pages",
  "stop_syncing",
  "code_project",
] as const;

export type PermissionCategory = (typeof PERMISSION_CATEGORIES)[number];

/** Each category's class, and its row in the engine's table. */
export const CATEGORY_PERMISSION: Record<PermissionCategory, { class: PermissionClass; action: PermissionAction }> = {
  settings: { class: "change", action: "settings" },
  library_changes: { class: "change", action: "library" },
  calendar_changes: { class: "change", action: "calendar" },
  mail_changes: { class: "change", action: "mail" },
  connections: { class: "change", action: "connections" },
  managebac: { class: "change", action: "connections" },
  bridge_files: { class: "change", action: "desktop" },
  code_project: { class: "change", action: "project" },
  external_send: { class: "outward", action: "send" },
  publishing: { class: "outward", action: "publish" },
  sharing: { class: "outward", action: "publish" },
  permanent_delete: { class: "remove", action: "delete" },
  remove_pages: { class: "remove", action: "delete" },
  stop_syncing: { class: "remove", action: "delete" },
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
  code_project: "changes to your code projects",
  external_send: "sending to people",
  publishing: "publishing",
  sharing: "sharing",
  permanent_delete: "deleting for good",
  remove_pages: "removing pages",
  stop_syncing: "stopping sync",
};

/** Keys inside the `ai` preference section that hold permission choices. */
export const AI_PERMISSION_PREFERENCE_KEYS = [
  "permissionProfile",
  "permissionRows",
  "permissionAskFirst",
  "permissionReadOff",
  "suggestEdits",
  // Older choices, no longer read. The AI may not write them either.
  "permissionFullControl",
  "permissionAllow",
  "permissionDeny",
] as const;

export function isPermissionCategory(value: unknown): value is PermissionCategory {
  return typeof value === "string" && (PERMISSION_CATEGORIES as readonly string[]).includes(value);
}

export function isPermissionArea(value: unknown): value is PermissionArea {
  return typeof value === "string" && (PERMISSION_AREAS as readonly string[]).includes(value);
}

/** The engine's answer for a category. What Convex, the worker and the run loop all ask. */
export const categoryDecision = (category: PermissionCategory, permissions: Permissions): Decision => decide(CATEGORY_PERMISSION[category].action, permissions);

/** It waits for the person's own press, on every profile. */
export const categoryHeld = (category: PermissionCategory | undefined) => Boolean(category && isHeld(CATEGORY_PERMISSION[category].action));

/** One row's answer, for a part of the app that shows only its own. */
export const areaChoice = (permissions: Permissions, area: PermissionArea): RowAnswer => permissions.rows[area];

export { isRow, readPermissions };

/** True when a settings patch would change the AI's own permissions, at any depth and however it is nested. */
export function patchTouchesAiPermissions(patch: unknown): boolean {
  if (typeof patch === "string") {
    // Sent as text: read it the way the schema would.
    try {
      return patchTouchesAiPermissions(JSON.parse(patch));
    } catch {
      return false;
    }
  }
  if (!patch || typeof patch !== "object") return false;
  if (Array.isArray(patch)) return patch.some(patchTouchesAiPermissions);
  return Object.entries(patch).some(([key, value]) => /^permission(Profile|Rows|AskFirst|ReadOff|FullControl|Allow|Deny)$/i.test(key) || key === "suggestEdits" || patchTouchesAiPermissions(value));
}
