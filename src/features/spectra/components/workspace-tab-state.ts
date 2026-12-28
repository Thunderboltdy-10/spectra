export type PersistedWorkSetItem = { type: "artifact"; id: string; label: string; presentation: "tile"; workspaceId?: string };

export type PersistedWorkspaceHubTab = {
  id: string;
  label: string;
  workspaceId?: string;
  /** Works side by side in this tab: kept, so a reload brings back the set and not a second Library. */
  workSet?: PersistedWorkSetItem[];
  /** The work this tab is, when it is one (docs/product/WORK.md). */
  unit?: string;
  /** What of the work was opened full screen here. */
  row?: string[];
  /** The Library tab the "+" opened: there is at most one, and "+" goes back to it. */
  fresh?: true;
  /** A "+" tab that went somewhere, kept as a view of its own. */
  own?: true;
};

function parseWorkSet(value: unknown): PersistedWorkSetItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.slice(0, 24).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (row.type !== "artifact" || typeof row.id !== "string" || typeof row.label !== "string") return [];
    const workspaceId = typeof row.workspaceId === "string" && row.workspaceId ? row.workspaceId : undefined;
    return [{ type: "artifact" as const, id: row.id.slice(0, 160), label: row.label.slice(0, 200), presentation: "tile" as const, ...(workspaceId ? { workspaceId } : {}) }];
  });
  return items.length ? items : undefined;
}

/** The tab that shows the Library itself rather than one workspace in it. */
export const LIBRARY_TAB_LABEL = "Library";

export function parseWorkspaceHubTabs(
  value: unknown,
  validWorkspaceIds?: ReadonlySet<string>,
) {
  if (!value || typeof value !== "object")
    return {
      tabs: [] as PersistedWorkspaceHubTab[],
      activeId: null as string | null,
    };
  const source = value as { tabs?: unknown; activeId?: unknown };
  const requestedActiveId =
    typeof source.activeId === "string" ? source.activeId : null;
  const parsedTabs = (Array.isArray(source.tabs) ? source.tabs : [])
    .slice(0, 16)
    .flatMap((item): PersistedWorkspaceHubTab[] => {
      if (!item || typeof item !== "object") return [];
      const row = item as Record<string, unknown>;
      if (typeof row.id !== "string" || typeof row.label !== "string")
        return [];
      const workspaceId =
        typeof row.workspaceId === "string" && row.workspaceId.trim()
          ? row.workspaceId.trim()
          : undefined;
      if (
        workspaceId &&
        validWorkspaceIds &&
        !validWorkspaceIds.has(workspaceId)
      )
        return [];
      const workSet = workspaceId ? undefined : parseWorkSet(row.workSet);
      if (!workspaceId && typeof row.unit === "string" && row.unit)
        return [{ id: row.id.slice(0, 160), label: row.label.slice(0, 200) || "Work", workSet: workSet ?? [], unit: row.unit.slice(0, 160), row: Array.isArray(row.row) ? row.row.filter((id): id is string => typeof id === "string").slice(0, 24) : (workSet ?? []).map((item) => item.id) }];
      if (workSet) return [{ id: row.id.slice(0, 160), label: row.label.slice(0, 200) || LIBRARY_TAB_LABEL, workSet }];
      return [
        {
          id: row.id.slice(0, 160),
          // The Library tab is named by the place, whatever an older session stored for it.
          label: workspaceId ? row.label.slice(0, 88) || LIBRARY_TAB_LABEL : LIBRARY_TAB_LABEL,
          workspaceId,
          ...(!workspaceId && row.fresh === true ? { fresh: true as const } : {}),
          ...(!workspaceId && row.own === true ? { own: true as const } : {}),
        },
      ];
    });
  const tabs: PersistedWorkspaceHubTab[] = [];
  const destinationIndexes = new Map<string, number>();
  for (const tab of parsedTabs) {
    // A workspace has one tab; the Library may have several, each its own view of it.
    if (!tab.workspaceId) {
      tabs.push(tab);
      continue;
    }
    const destination = `workspace:${tab.workspaceId}`;
    const existingIndex = destinationIndexes.get(destination);
    if (existingIndex === undefined) {
      destinationIndexes.set(destination, tabs.length);
      tabs.push(tab);
      continue;
    }
    // Preserve the selected duplicate so restoring the session never changes
    // which tab the user was looking at while still repairing old tab state.
    if (tab.id === requestedActiveId) tabs[existingIndex] = tab;
  }
  return {
    tabs,
    activeId: tabs.some((tab) => tab.id === requestedActiveId)
      ? requestedActiveId
      : (tabs[0]?.id ?? null),
  };
}
