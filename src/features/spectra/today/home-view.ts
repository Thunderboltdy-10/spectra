"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useSpectraPreferences } from "../settings/preference-store";
import type { SpectraPreferences } from "../settings/schema/preferences";

/*
 * What Home shows, and in what order (Edit view). Each person arranges their
 * own: the day's brief, the week, their shortcuts, and the work and threads to
 * pick up. What is new and setup left to finish always show, so they are not
 * theirs to switch. With nothing on, Home is the
 * greeting alone with the island under it, as a plain chat page.
 */

export type HomeSectionId = "brief" | "continue" | "week" | "shortcuts" | "works" | "threads";
export type HomeShortcut = SpectraPreferences["appearance"]["homeShortcuts"][number];

export const HOME_SECTIONS: readonly { id: HomeSectionId; label: string; detail: string; shown: boolean }[] = [
  { id: "brief", label: "Your day", detail: "What to do today, each one press away", shown: true },
  { id: "week", label: "This week", detail: "Your calendar, seven days at a glance", shown: true },
  { id: "continue", label: "Continue work", detail: "Works in progress, each at its next step", shown: true },
  { id: "shortcuts", label: "Shortcuts", detail: "Pages, workspaces and folders you pin", shown: true },
  { id: "works", label: "Pick up where you left off", detail: "The work you opened last", shown: false },
  { id: "threads", label: "Threads", detail: "Your latest conversations with Spectra", shown: false },
];

const KNOWN = new Set<string>(HOME_SECTIONS.map((section) => section.id));

export type HomeSection = { id: HomeSectionId; label: string; detail: string; shown: boolean };

/** The saved arrangement applied to the sections there are: saved ones in their order, any new one where Spectra puts it. */
export function resolveHomeSections(saved: readonly { id: string; shown: boolean }[]): HomeSection[] {
  const savedById = new Map(saved.filter((entry) => KNOWN.has(entry.id)).map((entry) => [entry.id, entry.shown]));
  const ordered = saved.filter((entry, index) => KNOWN.has(entry.id) && saved.findIndex((other) => other.id === entry.id) === index).map((entry) => entry.id as HomeSectionId);
  const result: HomeSectionId[] = [...ordered];
  HOME_SECTIONS.forEach((section, index) => {
    if (result.includes(section.id)) return;
    // A section this person has not seen yet goes after the one it follows in Spectra's order.
    const after = HOME_SECTIONS.slice(0, index).reverse().find((earlier) => result.includes(earlier.id));
    result.splice(after ? result.indexOf(after.id) + 1 : 0, 0, section.id);
  });
  // The day and the week read together: with both on, the later one stands beside the earlier.
  const shownAt = (id: HomeSectionId) => ((savedById.get(id) ?? HOME_SECTIONS.find((section) => section.id === id)!.shown) ? result.indexOf(id) : -1);
  const [day, week] = [shownAt("brief"), shownAt("week")];
  if (day >= 0 && week >= 0) {
    const [first, second] = day < week ? [day, week] : [week, day];
    result.splice(first + 1, 0, ...result.splice(second, 1));
  }
  return result.map((id) => {
    const base = HOME_SECTIONS.find((section) => section.id === id)!;
    return { ...base, shown: savedById.get(id) ?? base.shown };
  });
}

/** Home with nothing on but the greeting: the island comes up to meet it. */
export function isMinimalHome(sections: readonly HomeSection[], shortcuts: readonly HomeShortcut[]) {
  return !sections.some((section) => section.shown && (section.id !== "shortcuts" || shortcuts.length > 0));
}

export function useHomeView() {
  const { preferences, update } = useSpectraPreferences();
  const saved = preferences.appearance.homeSections;
  const shortcuts = preferences.appearance.homeShortcuts;
  const sections = useMemo(() => resolveHomeSections(saved), [saved]);

  const setSections = useCallback(
    (next: readonly HomeSection[]) => void update("appearance", { homeSections: next.map(({ id, shown }) => ({ id, shown })) }),
    [update],
  );
  const toggle = useCallback(
    (id: HomeSectionId, shown: boolean) => setSections(sections.map((section) => (section.id === id ? { ...section, shown } : section))),
    [sections, setSections],
  );
  const reorder = useCallback(
    (ids: readonly string[]) =>
      setSections(ids.flatMap((id) => sections.filter((section) => section.id === id))),
    [sections, setSections],
  );
  const setShortcuts = useCallback((next: readonly HomeShortcut[]) => void update("appearance", { homeShortcuts: [...next] }), [update]);
  const addShortcut = useCallback(
    (shortcut: HomeShortcut) => {
      if (shortcuts.some((item) => item.kind === shortcut.kind && item.id === shortcut.id)) return;
      setShortcuts([...shortcuts, shortcut].slice(0, 24));
      // A first shortcut shows its section, if it was off.
      if (!sections.find((section) => section.id === "shortcuts")?.shown) toggle("shortcuts", true);
    },
    [sections, setShortcuts, shortcuts, toggle],
  );
  const removeShortcut = useCallback(
    (shortcut: HomeShortcut) => setShortcuts(shortcuts.filter((item) => !(item.kind === shortcut.kind && item.id === shortcut.id))),
    [setShortcuts, shortcuts],
  );
  const reorderShortcuts = useCallback(
    (keys: readonly string[]) => setShortcuts(keys.flatMap((key) => shortcuts.filter((item) => shortcutKey(item) === key))),
    [setShortcuts, shortcuts],
  );
  const greetingOnly = useCallback(() => setSections(sections.map((section) => ({ ...section, shown: false }))), [sections, setSections]);
  const reset = useCallback(() => void update("appearance", { homeSections: [] }), [update]);

  return {
    sections,
    shortcuts,
    shown: (id: HomeSectionId) => sections.find((section) => section.id === id)?.shown ?? false,
    minimal: isMinimalHome(sections, shortcuts),
    customised: saved.length > 0,
    toggle,
    reorder,
    addShortcut,
    removeShortcut,
    reorderShortcuts,
    greetingOnly,
    reset,
  };
}

/* While Edit view is open, Home's sections are picked up and moved on the page itself. */
let editing = false;
const editingListeners = new Set<() => void>();
export function setHomeEditing(next: boolean) {
  if (editing === next) return;
  editing = next;
  editingListeners.forEach((listener) => listener());
}
export function useHomeEditing() {
  return useSyncExternalStore(
    (listener) => {
      editingListeners.add(listener);
      return () => editingListeners.delete(listener);
    },
    () => editing,
    () => false,
  );
}

export const shortcutKey = (shortcut: Pick<HomeShortcut, "kind" | "id">) => `${shortcut.kind}:${shortcut.id}`;
