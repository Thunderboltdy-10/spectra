import type { SpectraOpenObject } from "@/stores/spectra-context-store";

/** A page in the top rail: the Library, a workspace, or picked work laid side by side (`workSet`, for this session only). */
export type WorkspaceHubTab = {
  id: string;
  label: string;
  workspaceId?: string;
  workSet?: SpectraOpenObject[];
  /** The work this tab is: its tiles are its own, it is named by the work, and it stays with none of them open. */
  unit?: string;
  /** What of the work was opened full screen here: those have a tab in its row. */
  row?: string[];
  /** The blank Library tab "+" opened: one at a time, and "+" goes back to it. */
  fresh?: true;
  /** A "+" tab that went somewhere: a view of its own, as a browser's tab is, that never folds into another. */
  own?: true;
};

/** A work set's tab says what is in it: "A and B", or "A, B and 3 more". */
export function workSetLabel(titles: string[]) {
  if (titles.length <= 1) return titles[0] ?? "Side by side";
  if (titles.length === 2) return `${titles[0]} and ${titles[1]}`;
  return `${titles[0]}, ${titles[1]} and ${titles.length - 2} more`;
}

/**
 * The hub tabs left once a workspace is gone: every tab of it closes, the
 * active tab stays when it survives, and with nothing left a Home tab opens.
 */
export function hubTabsWithoutWorkspace(
  tabs: WorkspaceHubTab[],
  activeId: string | null,
  workspaceId: string,
  home: () => WorkspaceHubTab,
): { tabs: WorkspaceHubTab[]; activeId: string } {
  const remaining = tabs.filter((tab) => tab.workspaceId !== workspaceId);
  const next = remaining.length ? remaining : [home()];
  const active = next.find((tab) => tab.id === activeId) ?? next.find((tab) => !tab.workspaceId) ?? next[0]!;
  return { tabs: next, activeId: active.id };
}

/**
 * One tab per place: the Library once (plus the one "+" opened), each workspace once (a work set is its
 * own thing and always stays). A duplicate gives way to the tab that is open,
 * so collapsing never moves the person somewhere else.
 */
export function distinctHubTabs(
  tabs: WorkspaceHubTab[],
  activeId: string | null,
): { tabs: WorkspaceHubTab[]; activeId: string | null } {
  // The "+" tab is a second, separate view of the Library: it never folds into the first.
  const placeOf = (tab: WorkspaceHubTab) => (tab.workSet || tab.own ? `own:${tab.id}` : tab.fresh ? "fresh" : `place:${tab.workspaceId ?? ""}`);
  const kept = new Map<string, WorkspaceHubTab>();
  for (const tab of tabs) {
    const place = placeOf(tab);
    if (!kept.has(place) || tab.id === activeId) kept.set(place, tab);
  }
  const next = tabs.filter((tab) => kept.get(placeOf(tab)) === tab);
  const active = tabs.find((tab) => tab.id === activeId);
  return { tabs: next, activeId: active ? kept.get(placeOf(active))!.id : activeId };
}

type NavStep = { kind: string; hubTabId?: string | null; workspaceId?: string; artifactId?: string; opened?: true };

/**
 * The steps left once a tab is closed, and the one it was opened from: the
 * page or work in front before it opened, when that is still there (-1 when
 * it is not). Steps that now repeat the one before them are one step.
 */
export function stackWithoutTab<Step extends NavStep>(
  steps: readonly Step[],
  artifactId: string,
  isOpen: (artifactId: string) => boolean,
): { stack: Step[]; opener: number } {
  const openedAt = steps.findLastIndex((step) => step.kind === "artifact-tab" && step.opened && step.artifactId === artifactId);
  const from = steps.slice(0, Math.max(0, openedAt)).findLast((step) => step.artifactId !== artifactId);
  const usable = from && (from.kind !== "artifact-tab" || isOpen(from.artifactId ?? ""));
  const stack: Step[] = [];
  let opener = -1;
  for (const step of steps) {
    if (step.artifactId === artifactId) continue;
    const last = stack.at(-1);
    const repeats =
      last && last.kind === step.kind && last.hubTabId === step.hubTabId && last.workspaceId === step.workspaceId && last.artifactId === step.artifactId;
    if (repeats) stack[stack.length - 1] = step;
    else stack.push(step);
    if (usable && step === from) opener = stack.length - 1;
  }
  return { stack, opener };
}
