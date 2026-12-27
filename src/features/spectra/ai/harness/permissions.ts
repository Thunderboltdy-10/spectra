import {
  AREA_CATEGORY,
  CATEGORY_PERMISSION,
  PERMISSION_AREA_LABELS,
  PERMISSION_CATEGORY_LABELS,
  classDecision,
  isPermissionCategory,
  storedPermissions,
  type PermissionArea,
  type PermissionCategory,
  type PermissionClass,
  type StoredPermissionPreferences,
} from "@/features/spectra/settings/schema/ai-permissions";
import type { ToolEffect } from "./types";

/*
 * The permission policy (07, "Permissions"). A call's class comes from its
 * category when it has one, otherwise from its effect; its area comes from
 * the category or from the catalog action it runs. Outward and Remove always
 * ask; a Change asks only in an area set to Ask first; a Read is refused only
 * in an area turned off.
 */

export type PermissionPrefs = StoredPermissionPreferences & {
  /** Change categories the person allowed earlier in this thread. */
  threadAllows: PermissionCategory[];
  /** The person wants every edit to wait in the artifact as a suggestion. */
  suggestEdits?: boolean;
};

export const DEFAULT_PERMISSION_PREFS: PermissionPrefs = { permissionAskFirst: [], permissionReadOff: [], threadAllows: [] };

/** Reads the `ai` preference section (any shape) into permission choices. */
export function readPermissionPrefs(ai: unknown): PermissionPrefs {
  const suggestEdits = Boolean(ai && typeof ai === "object" && (ai as { suggestEdits?: unknown }).suggestEdits === true);
  return { ...storedPermissions(ai), threadAllows: [], ...(suggestEdits ? { suggestEdits } : {}) };
}

/** Adds the Change categories the person allowed once in this thread; Outward and Remove still ask every time. */
export function withThreadAllows(prefs: PermissionPrefs, allowed: readonly PermissionCategory[] | undefined): PermissionPrefs {
  const added = (allowed ?? []).filter(
    (category) => isPermissionCategory(category) && CATEGORY_PERMISSION[category].class === "change" && !prefs.threadAllows.includes(category),
  );
  return added.length ? { ...prefs, threadAllows: [...prefs.threadAllows, ...added] } : prefs;
}

/** A call's class and area. */
export function permissionOf(
  effect: ToolEffect,
  category: PermissionCategory | undefined,
  area?: PermissionArea,
): { class: PermissionClass; area?: PermissionArea } {
  if (category) return { class: CATEGORY_PERMISSION[category].class, area: CATEGORY_PERMISSION[category].area ?? area };
  if (effect === "read") return { class: "read", area };
  if (effect === "write") return { class: "change", area };
  if (effect === "settings") return { class: "change" };
  return { class: "remove" };
}

/** The category a call asks under: its own, or its area's Change category. */
export function askingCategory(effect: ToolEffect, category: PermissionCategory | undefined, area: PermissionArea | undefined) {
  if (category) return category;
  return effect === "write" && area ? AREA_CATEGORY[area] : undefined;
}

export function permissionDecision(
  effect: ToolEffect,
  category: PermissionCategory | undefined,
  prefs: PermissionPrefs,
  area?: PermissionArea,
): "allow" | "ask" | "deny" {
  const permission = permissionOf(effect, category, area);
  const decision = classDecision(permission.class, permission.area, prefs);
  if (decision === "ask" && permission.class === "change" && category && prefs.threadAllows.includes(category)) return "allow";
  return decision;
}

/** One line for the environment block. */
export function permissionSummary(prefs: PermissionPrefs) {
  const names = (areas: readonly PermissionArea[]) => areas.map((area) => PERMISSION_AREA_LABELS[area]).join(", ");
  const always = "Sending, inviting, sharing, publishing, deleting and stopping sync always ask the user first; an approval card names who receives what.";
  const ask = prefs.permissionAskFirst.filter((area) => !prefs.permissionReadOff.includes(area));
  return [
    always,
    prefs.suggestEdits ? "The user chose to look at edits first: edit_artifact puts them in the artifact as suggestions they accept or decline there. Say they are waiting there, never that they are made." : "",
    ask.length ? `Changes in ${names(ask)} ask first; other changes run and can be undone.` : "Other changes run and can be undone.",
    prefs.permissionReadOff.length
      ? `The user turned off reading ${names(prefs.permissionReadOff)}: do not try; tell them they can change that in Settings.`
      : "",
  ].filter(Boolean).join(" ");
}

/** The tool result when the person turned an area off. */
export function deniedResult(category: PermissionCategory | undefined, area?: PermissionArea) {
  const where = area ?? (category ? CATEGORY_PERMISSION[category].area : undefined);
  const what = where ? `reading ${PERMISSION_AREA_LABELS[where]}` : category ? PERMISSION_CATEGORY_LABELS[category] : "this";
  return `Not done: the user turned off ${what} in Settings, Spectra AI permissions. Do not try another way. Tell the user plainly that you did not do it, and that they can do it themselves or change that setting.`;
}

/** The "Always allow" choice on an approval: only for a Change in an area set to Ask first. */
export function alwaysAllowLabel(category: PermissionCategory | undefined) {
  if (!category) return undefined;
  const { class: permission, area } = CATEGORY_PERMISSION[category];
  return permission === "change" && area ? `Always allow ${PERMISSION_CATEGORY_LABELS[category]}` : undefined;
}
