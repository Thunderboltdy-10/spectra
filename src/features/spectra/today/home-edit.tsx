"use client";

import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons/glyphs";
import { EditViewButton, EditViewPanel, SectionRows } from "@/components/ui/edit-view";
import { useDragReorder } from "@/components/ui/use-drag-reorder";
import { RAIL_DESTINATIONS } from "../app-map";
import { presentArtifact } from "../artifacts/presentation";
import { useTreeContainers } from "../organization/tree-client";
import { workspaceHref } from "../pages/shell-location";
import { setHomeEditing, shortcutKey, useHomeView, type HomeShortcut } from "./home-view";
import { useToday } from "./use-today";

/*
 * Edit view: Home arranged by the person whose Home it is. Each section is
 * switched on or off and dragged into place, shortcuts are pinned from the
 * pages, workspaces, folders and work they use, and every change shows on the
 * page behind at once. Nothing on at all leaves the greeting and the island.
 */

const KIND_LABEL: Record<HomeShortcut["kind"], string> = { page: "Page", workspace: "Space", folder: "Folder", work: "Work" };

export function shortcutGlyph(shortcut: HomeShortcut): IconName {
  if (shortcut.glyph) return shortcut.glyph as IconName;
  return shortcut.kind === "folder" ? "folder" : shortcut.kind === "workspace" ? "library" : "document";
}

export function HomeEditButton() {
  useEffect(() => () => setHomeEditing(false), []);
  return <EditViewButton onOpen={setHomeEditing} block="data-home-block"><HomeEditPanel /></EditViewButton>;
}

function HomeEditPanel() {
  const view = useHomeView();
  const [picking, setPicking] = useState(false);
  const shortcutOrder = useDragReorder({ ids: view.shortcuts.map(shortcutKey), onReorder: view.reorderShortcuts, attribute: "data-home-shortcut-row" });
  const byKey = new Map(view.shortcuts.map((shortcut) => [shortcutKey(shortcut), shortcut]));

  if (picking) return <ShortcutPicker chosen={view.shortcuts} onPick={view.addShortcut} onDone={() => setPicking(false)} />;

  return (
    <EditViewPanel
      title="Edit Home"
      detail="Choose what Home shows. Drag a row here, or a section on the page, to move it."
      foot={
        <>
          <button type="button" className="home-edit-quiet" onClick={view.greetingOnly}>
            Just the greeting
          </button>
          {view.customised ? (
            <button type="button" className="home-edit-quiet" onClick={view.reset}>
              <Icon name="retry" size={13} />
              Spectra&apos;s Home
            </button>
          ) : null}
        </>
      }
    >
      <SectionRows sections={view.sections} onReorder={view.reorder} onToggle={view.toggle} />

      <section aria-labelledby="home-edit-shortcuts" className="mt-3 border-t border-[var(--card-border-soft)] px-3 pt-3">
        <div className="flex items-baseline justify-between">
          <h3 id="home-edit-shortcuts" className="text-ui font-medium text-[var(--text-primary)]">
            Shortcuts
          </h3>
          <span className="text-caption text-[var(--text-tertiary)]">{view.shortcuts.length ? `${view.shortcuts.length} pinned` : "None yet"}</span>
        </div>
        {view.shortcuts.length ? (
          <ul ref={shortcutOrder.containerRef as React.RefObject<HTMLUListElement>} className="mt-2 grid gap-0.5" aria-label="Pinned shortcuts">
            {shortcutOrder.order.map((key) => {
              const shortcut = byKey.get(key);
              if (!shortcut) return null;
              return (
                <li key={key} {...shortcutOrder.itemProps(key)} className="home-edit-row home-edit-row--slim" tabIndex={0} aria-label={`${shortcut.title}. Alt and arrow keys move it.`}>
                  <Icon name="grip" size={14} className="home-edit-grip" />
                  <Icon name={shortcutGlyph(shortcut)} size={15} style={shortcut.color ? { color: shortcut.color } : undefined} className="shrink-0 text-[var(--text-secondary)]" />
                  <span className="min-w-0 flex-1 truncate text-ui text-[var(--text-primary)]">{shortcut.title}</span>
                  <span className="text-caption text-[var(--text-tertiary)]">{KIND_LABEL[shortcut.kind]}</span>
                  <button
                    type="button"
                    className="home-edit-remove"
                    aria-label={`Remove ${shortcut.title}`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => view.removeShortcut(shortcut)}
                  >
                    <Icon name="close" size={13} />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-1 text-caption leading-5 text-[var(--text-tertiary)]">Pin the pages, spaces and folders you open most, one press from Home.</p>
        )}
        <button type="button" className="home-edit-add" onClick={() => setPicking(true)}>
          <Icon name="add" size={14} />
          Add a shortcut
        </button>
      </section>
    </EditViewPanel>
  );
}

type Candidate = HomeShortcut & { group: string };

function ShortcutPicker({ chosen, onPick, onDone }: { chosen: readonly HomeShortcut[]; onPick: (shortcut: HomeShortcut) => void; onDone: () => void }) {
  const [query, setQuery] = useState("");
  const containers = useTreeContainers(null);
  const { works } = useToday();
  const taken = useMemo(() => new Set(chosen.map(shortcutKey)), [chosen]);

  const candidates = useMemo<Candidate[]>(() => {
    const pages: Candidate[] = RAIL_DESTINATIONS.filter((page) => page.roles.includes("member") && page.key !== "home").map((page) => ({
      group: "Pages",
      kind: "page",
      id: page.key,
      title: page.label,
      href: page.href,
      glyph: page.glyph,
    }));
    const places: Candidate[] = containers.nodes.flatMap((node): Candidate[] => {
      if (node.kind === "workspace" && node.workspace && node.workspace.status !== "archived")
        return [{ group: "Spaces", kind: "workspace", id: node.workspace.workspaceId, title: node.workspace.title || node.name, href: workspaceHref(node.workspace.workspaceId), color: node.workspace.color }];
      if (node.kind === "folder" && !node.tucked)
        return [{ group: "Folders", kind: "folder", id: node.nodeId, title: node.name, href: `/library?nodeId=${encodeURIComponent(node.nodeId)}`, color: node.color }];
      return [];
    });
    const recent: Candidate[] = (works ?? []).slice(0, 12).map((work) => {
      const look = presentArtifact(work);
      return { group: "Recent work", kind: "work", id: work._id, title: work.title || look.label, href: `/library/${encodeURIComponent(work._id)}`, glyph: look.glyph, color: look.color };
    });
    return [...pages, ...places, ...recent];
  }, [containers.nodes, works]);

  const needle = query.trim().toLowerCase();
  const shown = candidates.filter((candidate) => !needle || candidate.title.toLowerCase().includes(needle));
  const groups = [...new Set(shown.map((candidate) => candidate.group))];

  return (
    <div className="flex min-h-0 max-h-[calc(min(82dvh,780px)-2px)] flex-col">
      <header className="flex items-center gap-2 px-3 pb-2 pt-3">
        <button type="button" className="home-edit-back" aria-label="Back to Edit Home" onClick={onDone}>
          <Icon name="chevronLeft" size={16} />
        </button>
        <h2 className="font-display text-title font-medium text-[var(--text-primary)]">Add a shortcut</h2>
      </header>
      <div className="px-4 pb-2">
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a page, space, folder or work"
          aria-label="Find a shortcut"
          className="home-edit-search"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {groups.length ? (
          groups.map((group) => (
            <section key={group} aria-label={group} className="mt-2">
              <h3 className="px-3 pb-1 text-caption font-medium text-[var(--text-tertiary)]">{group}</h3>
              <ul className="grid gap-0.5">
                {shown
                  .filter((candidate) => candidate.group === group)
                  .map((candidate) => {
                    const pinned = taken.has(shortcutKey(candidate));
                    const { group: _group, ...shortcut } = candidate;
                    return (
                      <li key={shortcutKey(candidate)}>
                        <button type="button" disabled={pinned} className="home-edit-pick" onClick={() => onPick(shortcut)}>
                          <Icon name={shortcutGlyph(shortcut)} size={15} style={candidate.color ? { color: candidate.color } : undefined} className="shrink-0 text-[var(--text-secondary)]" />
                          <span className="min-w-0 flex-1 truncate text-left">{candidate.title}</span>
                          {pinned ? <Icon name="check" size={14} className="text-[var(--text-tertiary)]" /> : <Icon name="add" size={14} className="home-edit-pick-add" />}
                        </button>
                      </li>
                    );
                  })}
              </ul>
            </section>
          ))
        ) : (
          <p className="px-3 py-6 text-center text-caption text-[var(--text-tertiary)]">Nothing called that. Try another name.</p>
        )}
      </div>
    </div>
  );
}
