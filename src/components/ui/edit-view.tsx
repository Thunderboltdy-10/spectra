"use client";

import { useState, type ReactNode, type RefObject } from "react";
import { Icon } from "@/components/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useDragReorder } from "@/components/ui/use-drag-reorder";
import { cn } from "@/lib/utils";
import type { PageSection } from "./arrange-sections";

/*
 * Edit view: a page arranged by the person whose page it is, the same on Home
 * and on the home of Code. Each section is switched on or off and dragged into
 * place, here or on the page itself, and every change shows at once.
 */

export function EditViewButton({ onOpen, block, children }: {
  /** Told while it is open, so the page lets its sections be picked up. */
  onOpen: (open: boolean) => void;
  /** What a section on the page is found by: moving one there keeps this open. */
  block: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); onOpen(next); }}>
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
        onInteractOutside={(event) => {
          if ((event.target as Element | null)?.closest?.(`[${block}]`)) event.preventDefault();
        }}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** What stands in it: a heading, the sections and what else the page lets be chosen, and a foot. */
export function EditViewPanel({ title, detail, children, foot }: { title: string; detail: string; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="flex min-h-0 max-h-[calc(min(82dvh,780px)-2px)] flex-col">
      <header className="px-5 pb-3 pt-4">
        <h2 className="font-display text-title font-medium text-[var(--text-primary)]">{title}</h2>
        <p className="mt-1 text-ui leading-5 text-[var(--text-secondary)]">{detail}</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">{children}</div>
      {foot ? <footer className="flex items-center justify-between gap-2 border-t border-[var(--card-border-soft)] px-3 py-2.5">{foot}</footer> : null}
    </div>
  );
}

export function SectionRows<Id extends string>({ sections, onReorder, onToggle }: { sections: readonly PageSection<Id>[]; onReorder: (ids: string[]) => void; onToggle: (id: Id, shown: boolean) => void }) {
  const rows = useDragReorder({ ids: sections.map((section) => section.id), onReorder, attribute: "data-home-section-row" });
  const byId = new Map(sections.map((section) => [section.id as string, section]));
  return (
    <ul ref={rows.containerRef as RefObject<HTMLUListElement>} aria-label="Sections" className="grid gap-0.5">
      {rows.order.map((id) => {
        const section = byId.get(id);
        if (!section) return null;
        return (
          <li key={id} {...rows.itemProps(id)} data-dragging={rows.draggingId === id || undefined} className="home-edit-row" tabIndex={0} aria-label={`${section.label}. Alt and arrow keys move it.`}>
            <Icon name="grip" size={14} className="home-edit-grip" />
            <div className="min-w-0 flex-1">
              <div className={cn("text-ui font-medium", section.shown ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]")}>{section.label}</div>
              <div className="truncate text-caption text-[var(--text-tertiary)]">{section.detail}</div>
            </div>
            <Switch checked={section.shown} aria-label={`Show ${section.label}`} onPointerDown={(event) => event.stopPropagation()} onCheckedChange={(shown) => onToggle(section.id, shown)} />
          </li>
        );
      })}
    </ul>
  );
}
