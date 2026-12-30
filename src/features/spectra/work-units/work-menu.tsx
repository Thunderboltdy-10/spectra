"use client";

import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/icons";
import type { SetWork } from "../panes/library-sets";
import { startWork } from "./open-work";
import { useWorkUnitActions, useWorkUnits } from "./use-work-units";
import { inProgress } from "./work-unit-model";

/** "Add to a work": the works in progress, and a new one. */
export function AddToWorkMenu({ artifacts, label = "Add to a work" }: { artifacts: readonly SetWork[]; label?: string }) {
  const units = useWorkUnits();
  const { add } = useWorkUnitActions();
  const active = inProgress(units ?? []).filter((unit) => unit.shared?.level !== "read");
  const holdsAll = (links: readonly { artifactId: unknown }[]) => artifacts.every(({ id }) => links.some((link) => String(link.artifactId) === id));
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-menu-item="add-to-work">
        <Icon name="add" size={14} className="text-[var(--text-tertiary)]" />
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-[320px] w-[230px] overflow-y-auto">
        {active.map((unit) => {
          const there = holdsAll(unit.links);
          return (
            <DropdownMenuItem key={unit.workUnitId} disabled={there} onSelect={() => void add({ id: String(unit.workUnitId), title: unit.title }, artifacts)}>
              <Icon name="work" size={14} />
              <span className="truncate">{unit.title}</span>
              {there ? <span className="ml-auto text-micro text-[var(--text-tertiary)]">Added</span> : null}
            </DropdownMenuItem>
          );
        })}
        {active.length ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem onSelect={() => startWork({ artifacts: [...artifacts] })}>
          <Icon name="add" size={14} />
          New work
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
