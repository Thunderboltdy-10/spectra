"use client";

import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons/glyphs";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useDragReorder } from "@/components/ui/use-drag-reorder";
import { cn } from "@/lib/utils";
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

const KIND_LABEL: Record<HomeShortcut["kind"], string> = { page: "Page", workspace: "Workspace", folder: "Folder", work: "Work" };

export function shortcutGlyph(shortcut: HomeShortcut): IconName {
  if (shortcut.glyph) return shortcut.glyph as IconName;
  return shortcut.kind === "folder" ? "folder" : shortcut.kind === "workspace" ? "library" : "document";
}

export function HomeEditButton() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setHomeEditing(open);
    return () => setHomeEditing(false);
  }, [open]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-home-edit className="home-edit-trigger" aria-expanded={open}>
          <Icon name="edit" size={15} />
          <span>Edit view</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        sheet
        align="end"
        sideOffset={8}
        layer="toast"
        className="home-edit flex max-h-[min(82dvh,780px)] w-[400px] flex-col overflow-hidden p-0"
        // Moving sections on the page itself keeps Edit view open.
        onInteractOutside={(event) => {
          if ((event.target as Element | null)?.closest?.("[data-home-block]")) event.preventDefault();
        }}
      >
        <HomeEditPanel />
      </PopoverContent>
    </Popover>
  );
}

function HomeEditPanel() {
  const view = useHomeView();
  const [picking, setPicking] = useState(false);
  const sectionOrder = useDragReorder({ ids: view.sections.map((section) => section.id), onReorder: view.reorder, attribute: "data-home-section-row" });
  const shortcutOrder = useDragReorder({ ids: view.shortcuts.map(shortcutKey), onReorder: view.reorderShortcuts, attribute: "data-home-shortcut-row" });
  const byId = new Map(view.sections.map((section) => [section.id, section]));
  const byKey = new Map(view.shortcuts.map((shortcut) => [shortcutKey(shortcut), shortcut]));

  if (picking) return <ShortcutPicker chosen={view.shortcuts} onPick={view.addShortcut} onDone={() => setPicking(false)} />;

  return (
    <div className="flex min-h-0 max-h-[calc(min(82dvh,780px)-2px)] flex-col">
      <header className="px-5 pb-3 pt-4">
        <h2 className="font-display text-title font-medium text-[var(--text-primary)]">Edit Home</h2>
        <p className="mt-1 text-ui leading-5 text-[var(--text-secondary)]">Choose what Home shows. Drag a row here, or a section on the page, to move it.</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <ul ref={sectionOrder.containerRef as React.RefObject<HTMLUListElement>} aria-label="Sections" className="grid gap-0.5">
          {sectionOrder.order.map((id) => {
            const section = byId.get(id as never);
            if (!section) return null;
            return (
              <li
                key={id}
                {...sectionOrder.itemProps(id)}
                data-dragging={sectionOrder.draggingId === id || undefined}
                className="home-edit-row"
                tabIndex={0}
                aria-label={`${section.label}. Alt and arrow keys move it.`}
              >
                <Icon name="grip" size={14} className="home-edit-grip" />
                <div className="min-w-0 flex-1">
                  <div className={cn("text-ui font-medium", section.shown ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]")}>{section.label}</div>
                  <div className="truncate text-caption text-[var(--text-tertiary)]">{section.detail}</div>
                </div>
                <Switch
                  checked={section.shown}
                  aria-label={`Show ${section.label}`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onCheckedChange={(shown) => view.toggle(section.id, shown)}
                />
              </li>
            );
          })}
        </ul>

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
            <p className="mt-1 text-caption leading-5 text-[var(--text-tertiary)]">Pin the pages, workspaces and folders you open most, one press from Home.</p>
          )}
          <button type="button" className="home-edit-add" onClick={() => setPicking(true)}>
            <Icon name="add" size={14} />
            Add a shortcut
          </button>
        </section>
      </div>
      <footer className="flex items-center justify-between gap-2 border-t border-[var(--card-border-soft)] px-3 py-2.5">
        <button type="button" className="home-edit-quiet" onClick={view.greetingOnly}>
          Just the greeting
        </button>
        {view.customised ? (
          <button type="button" className="home-edit-quiet" onClick={view.reset}>
            <Icon name="retry" size={13} />
            Spectra&apos;s Home
          </button>
        ) : null}
      </footer>
    </div>
  );
}

type Candidate = HomeShortcut & { group: string };

function ShortcutPicker({ chosen, onPick, onDone }: { chosen: readonly HomeShortcut[]; onPick: (shortcut: HomeShortcut) => void; onDone: () => void }) {
  const [query, setQuery] = useState("");
  const containers = useTreeContainers(null);
  const { works } = useToday();
  const taken = useMemo(() => new Set(chosen.map(shortcutKey)), [chosen]);

  const candidates = useMemo<Candidate[]>(() => {
    const pages: Candidate[] = RAIL_DESTINATIONS.filter((page) => page.roles.includes("member") && page.key !== "home" && page.group !== "menu").map((page) => ({
      group: "Pages",
      kind: "page",
      id: page.key,
      title: page.label,
      href: page.href,
      glyph: page.glyph,
    }));
    const places: Candidate[] = containers.nodes.flatMap((node): Candidate[] => {
      if (node.kind === "workspace" && node.workspace && node.workspace.status !== "archived")
        return [{ group: "Workspaces", kind: "workspace", id: node.workspace.workspaceId, title: node.workspace.title || node.name, href: workspaceHref(node.workspace.workspaceId), color: node.workspace.color }];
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
          placeholder="Find a page, workspace, folder or work"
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
