import {
  AREA_CATEGORY,
  PERMISSION_AREAS,
  CATEGORY_PERMISSION,
  PERMISSION_CATEGORY_LABELS,
  categoryHeld,
  isPermissionCategory,
  type PermissionArea,
  type PermissionCategory,
  type PermissionClass,
} from "@/features/spectra/settings/schema/ai-permissions";
import { decide, forMode, permissionsFor, readPermissions, refusedWords, toldToModel, unreadPermissions, type PermissionAction, type Permissions } from "../../../../../shared/permissions";
import type { ToolEffect } from "./types";

/*
 * The run loop's door to the one engine (shared/permissions.ts; 07,
 * "Permissions"). A call's action comes from its category when it has one,
 * otherwise from its effect and the area it works in. Nothing is decided here.
 */

export type PermissionPrefs = Permissions & {
  /** Change categories the person allowed earlier in this thread. */
  threadAllows: PermissionCategory[];
  /** The person wants every edit to wait in the artifact as a suggestion. */
  suggestEdits?: boolean;
};

export const DEFAULT_PERMISSION_PREFS: PermissionPrefs = { ...permissionsFor("balanced"), threadAllows: [] };

/** The choice couldn't be read: nothing goes ahead until it can. */
export const UNREAD_PERMISSION_PREFS: PermissionPrefs = { ...unreadPermissions(), threadAllows: [] };

/** Reads the `ai` preference section (any shape) into permission choices. */
export function readPermissionPrefs(ai: unknown): PermissionPrefs {
  const suggestEdits = Boolean(ai && typeof ai === "object" && (ai as { suggestEdits?: unknown }).suggestEdits === true);
  return { ...readPermissions(ai), threadAllows: [], ...(suggestEdits ? { suggestEdits } : {}) };
}

/** A thread that keeps to Careful, or one that works as the person chose in general. */
export function forThread(prefs: PermissionPrefs, thread: { asksFirst?: boolean; allowedPermissionCategories?: readonly PermissionCategory[] } | null | undefined): PermissionPrefs {
  return withThreadAllows({ ...prefs, ...forMode(prefs, thread?.asksFirst ? "ask" : undefined) }, thread?.allowedPermissionCategories);
}

/** The areas an AI may not even read. */
export const closedAreas = (prefs: Permissions): PermissionArea[] => PERMISSION_AREAS.filter((area) => prefs.rows[area] === "off");

/** Adds the Change categories the person allowed for this thread; anything outward or for good still asks every time. */
export function withThreadAllows(prefs: PermissionPrefs, allowed: readonly PermissionCategory[] | undefined): PermissionPrefs {
  const added = (allowed ?? []).filter(
    (category) => isPermissionCategory(category) && CATEGORY_PERMISSION[category].class === "change" && !prefs.threadAllows.includes(category),
  );
  return added.length ? { ...prefs, threadAllows: [...prefs.threadAllows, ...added] } : prefs;
}

/** A call's class, and its action in the engine's table. No action: it touches nothing the table covers. */
export function permissionOf(
  effect: ToolEffect,
  category: PermissionCategory | undefined,
  area?: PermissionArea,
): { class: PermissionClass; action?: PermissionAction } {
  if (category) return CATEGORY_PERMISSION[category];
  if (effect === "read") return { class: "read", action: area };
  if (effect === "write") return { class: "change", action: area };
  if (effect === "settings") return { class: "change", action: "settings" };
  return { class: "remove", action: "delete" };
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
  const { class: kind, action } = permissionOf(effect, category, area);
  if (!action) return "allow";
  const decision = decide(action, prefs, { reading: kind === "read" });
  if (decision === "refuse") return "deny";
  const asksUnder = askingCategory(effect, category, area);
  if (decision === "ask" && kind === "change" && asksUnder && prefs.threadAllows.includes(asksUnder)) return "allow";
  return decision;
}

/** What the environment block says about permissions. */
export function permissionSummary(prefs: PermissionPrefs) {
  return [
    toldToModel(prefs),
    prefs.suggestEdits ? "The user chose to look at edits first: edit_artifact puts them in the artifact as suggestions they accept or decline there. Say they are waiting there, never that they are made." : "",
  ].filter(Boolean).join(" ");
}

/** The tool result when the engine refused a call. */
export function deniedResult(category: PermissionCategory | undefined, area?: PermissionArea, effect: ToolEffect = "read") {
  const { class: kind, action } = permissionOf(effect, category, area);
  return refusedWords(action ?? "delete", kind === "read");
}

/** The two answers to something that waits for the person's own press. */
export function heldOptions(category: PermissionCategory | undefined) {
  return categoryHeld(category) ? [{ key: "allow", label: "Send" }, { key: "deny", label: "Don't send" }] : undefined;
}

/** The wider yes on an approval: this kind of change, for the rest of this thread. */
export function threadAllowLabel(category: PermissionCategory | undefined) {
  return category && CATEGORY_PERMISSION[category].class === "change" ? `Allow ${PERMISSION_CATEGORY_LABELS[category]} in this thread` : undefined;
}
