"use client";

import { useEffect, useId, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { moveThrough } from "../ai/panel-list";

/*
 * Rows a page adds to the menu on the island's icon, under Agent and Model:
 * Code puts the project, the branch, where it works and what it may do there.
 * The field itself looks the same on every page.
 */

export type IslandRow = {
  id: string;
  /** Where it stands among the page's rows. */
  order: number;
  name: string;
  /** The choice now, beside the name. */
  value: string;
  /** Something the person should not lose sight of. */
  loud?: boolean;
  /** What opens in the menu's place; `done` goes back to the menu. */
  panel: (done: () => void) => ReactNode;
  onOpen?: () => void;
};

let rows: readonly IslandRow[] = [];
const NONE: readonly IslandRow[] = [];
const listeners = new Set<() => void>();

function put(next: readonly IslandRow[]) {
  rows = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useIslandRows() {
  return useSyncExternalStore(subscribe, () => rows, () => NONE);
}

/** One row of the page's own, in the menu for as long as this is mounted. */
export function IslandMenuRow(row: Omit<IslandRow, "id">) {
  const id = useId();
  useEffect(() => put([...rows.filter((one) => one.id !== id), { ...row, id }].sort((a, b) => a.order - b.order)));
  useEffect(() => () => put(rows.filter((one) => one.id !== id)), [id]);
  return null;
}

/* What a panel of the menu is made of. */

const option =
  "flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-caption text-[var(--text-primary)] outline-none transition-colors hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring-color)] disabled:pointer-events-none disabled:opacity-50";

function Words({ label, about }: { label: string; about?: string }) {
  return (
    <span className="grid min-w-0 flex-1">
      <span className="truncate font-medium" title={label}>{label}</span>
      {about ? <span className="text-micro text-[var(--text-tertiary)]">{about}</span> : null}
    </span>
  );
}

/** One of several, the one that holds ticked. */
export function MenuChoices<Value extends string>({ label, value, options, onChoose }: {
  label: string;
  value: Value | null;
  options: ReadonlyArray<{ value: Value; label: string; about?: string; disabled?: boolean }>;
  onChoose: (value: Value) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={moveThrough} className="grid max-h-[min(20rem,45dvh)] gap-0.5 overflow-y-auto">
      {options.map((one) => (
        <button key={one.value} type="button" role="radio" aria-checked={one.value === value} disabled={one.disabled} onClick={() => onChoose(one.value)} className={option}>
          <Words label={one.label} about={one.about} />
          {one.value === value ? <Icon name="check" size={14} className="shrink-0" /> : null}
        </button>
      ))}
    </div>
  );
}

/** Something to do, rather than to choose. */
export function MenuAction({ label, about, name, disabled, beside, onPress }: { label: string; about?: string; /** For a screen reader, when the words alone don't say it. */ name?: string; disabled?: boolean; beside?: string; onPress: () => void }) {
  return (
    <button type="button" aria-label={name} disabled={disabled} onClick={onPress} className={cn(option, "justify-between")}>
      <Words label={label} about={about} />
      {beside ? <span className="shrink-0 text-micro text-[var(--text-tertiary)]">{beside}</span> : null}
    </button>
  );
}

export const MenuLine = () => <div role="separator" className="mx-2.5 my-1 h-px bg-[var(--border-subtle)]" />;
