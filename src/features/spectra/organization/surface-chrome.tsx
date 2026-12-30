"use client";

import { commandTarget } from "@/components/ui/spectra-targets";
import { SearchField } from "@/components/ui/search-field";
import { Loader2, Plus, SlidersHorizontal, X, ArrowDownUp, Upload, MoreHorizontal, CheckSquare, LayoutGrid, ArrowUp, ArrowDown } from "@/components/icons/glyph-icons";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ArtifactTypeKey } from "../artifacts/types";
import { workTypeFilters } from "./node-identity";
import { hiddenAsDefault, hiddenTypesLabel, withoutFilter } from "./hidden-types";
import { useEffect, useRef, type ReactNode } from "react";
import type { SearchLabel } from "../library-index/search-box";
import type { CardSize } from "./library-view";
import type { ListOrder, SortDirection } from "./tree-model";

/**
 * The chrome every view of the tree shares (CANON D41).
 *
 * Every view of the Library is one toolbar: one search box, one type filter,
 * one create menu, one view switch, one set of names. Before this file there were two
 * searches, two "All types" controls with two different vocabularies and two
 * different visual treatments, a grouping control that opened in a style nothing
 * else used, and a second "New" button in a row that already had one. Each of
 * those was a bug, not a variant.
 *
 * Everything here takes props and holds no state. A per-view difference is a
 * prop; it is never a fork.
 */

const CARD_SIZES: Record<CardSize, string> = { small: "Small", medium: "Medium", large: "Large" };

/** Every control in the toolbar is this button. One height, one radius. */
export const controlClass =
  "flex h-9 shrink-0 items-center gap-2 rounded-control px-3 text-ui font-medium text-[var(--text-secondary)] outline-none transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)] disabled:opacity-40 [&_svg]:size-[18px]";

/** The engaged state: a control that is currently narrowing what you see. */
export const controlActiveClass =
  "bg-[var(--bg-hover)] text-[var(--text-primary)]";

/** Search, once. The only search input any view of the tree renders. */
export function SurfaceSearch({
  value,
  onChange,
  labels = [],
  onRemoveLabel,
  onTakeBackLabel,
  onRest,
  onClear,
  scopeLabel,
  className,
  onMoveToResults,
  onOpenFirstResult,
  descriptionId,
}: {
  value: string;
  onChange: (next: string) => void;
  /** What the search was understood to say (library-index/search-box.ts). */
  labels?: readonly SearchLabel[];
  onRemoveLabel?: (index: number) => void;
  /** Backspace in front of the words turns the last label back into words. */
  onTakeBackLabel?: () => void;
  /** The box is left: what stands at its end is finished. */
  onRest?: () => void;
  onClear?: () => void;
  /** What is being searched, so the placeholder tells the truth about scope. */
  scopeLabel: string;
  className?: string;
  onMoveToResults?: () => void;
  onOpenFirstResult?: () => void;
  descriptionId?: string;
}) {
  const field = useRef<HTMLInputElement>(null);
  const shown = useRef<HTMLSpanElement>(null);
  // More labels than there is room for: the last one said stays in view, beside the words.
  useEffect(() => {
    if (shown.current) shown.current.scrollLeft = shown.current.scrollWidth;
  }, [labels.length]);
  return (
    <SearchField
      ref={field}
      value={value}
      onChange={onChange}
      onClearAll={onClear}
      label={`Search ${scopeLabel}`}
      placeholder={labels.length ? "" : `Search ${scopeLabel}`}
      aria-describedby={descriptionId}
      leading={
        labels.length ? (
          <span ref={shown} className="search-labels" role="group" aria-label="Looking for">
            {labels.map((label, index) => (
              <button
                key={label.key}
                type="button"
                className="search-label"
                title={`Stop looking for ${label.label}`}
                aria-label={`${label.label}. Press to stop looking for it`}
                onClick={(event) => {
                  event.preventDefault();
                  onRemoveLabel?.(index);
                  field.current?.focus();
                }}
              >
                <span className="truncate">{label.label}</span>
                <X aria-hidden className="size-3" />
              </button>
            ))}
          </span>
        ) : undefined
      }
      onBlur={onRest}
      onKeyDown={(event) => {
        if (event.key === "Backspace" && labels.length && event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0) {
          event.preventDefault();
          onTakeBackLabel?.();
          return;
        }
        if (event.key === "ArrowDown" && onMoveToResults) {
          event.preventDefault();
          onMoveToResults();
          return;
        }
        if (event.key === "Enter" && onOpenFirstResult) {
          event.preventDefault();
          onOpenFirstResult();
        }
      }}
      className={cn("w-[240px] max-w-full shrink", className)}
    />
  );
}

/** On a phone, everything that puts something here: made new, or brought in. */
export function SurfaceMakeMenu({ disabled, importing, onNew, onAdd }: { disabled?: boolean; importing?: boolean; onNew: () => void; onAdd?: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} aria-label="New or add" aria-busy={importing || undefined} className={cn(controlClass, "w-10 justify-center px-0 text-[var(--text-primary)]")}>
        {importing ? <Loader2 className="animate-spin" /> : <Plus />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[210px]">
        <DropdownMenuItem onSelect={onNew}>
          <Plus className="size-3.5" />
          New
        </DropdownMenuItem>
        {onAdd ? (
          <DropdownMenuItem onSelect={onAdd}>
            <Upload className="size-3.5" />
            Add files
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Shelf or List, at the top of the Library and in a class. Same things, same
    filters, different shape. */
export function SurfaceViewSwitch<View extends string>({
  view,
  onChange,
  views,
  compact = false,
}: {
  view: View;
  onChange: (next: View) => void;
  /** Icons only, named for screen readers and on hover. */
  compact?: boolean;
  views: ReadonlyArray<{
    key: View;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }>;
}) {
  return (
    <nav
      aria-label="View"
      className="flex h-8 shrink-0 items-center gap-0.5 rounded-control border border-[var(--border-default)] bg-[var(--bg-secondary)] p-0.5"
    >
      {views.map((option) => {
        const Icon = option.icon;
        const active = view === option.key;
        return (
          <button
            key={option.key}
            type="button"
            aria-pressed={active}
            aria-label={compact ? option.label : undefined}
            title={compact ? option.label : undefined}
            onClick={() => onChange(option.key)}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-chip text-caption font-medium transition",
              compact ? "w-7 justify-center" : "px-2.5",
              active
                ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
            )}
          >
            <Icon className="size-3.5" />
            {compact ? null : <span className="surface-bar-label">{option.label}</span>}
          </button>
        );
      })}
    </nav>
  );
}

/**
 * What is in sight: each kind of work can be hidden or shown, or be the only
 * one left. The menu stays open while it is being set.
 */
function ShownTypes({ hidden, onChange }: { hidden: readonly string[]; onChange: (next: readonly string[]) => void }) {
  return (
    <>
      <DropdownMenuItem
        disabled={!hidden.length}
        onSelect={(event) => {
          event.preventDefault();
          onChange([]);
        }}
      >
        Show everything
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {workTypeFilters.map((type) => {
        const shown = !hidden.includes(type.key);
        const only = workTypeFilters.filter((other) => other.key !== type.key).map((other) => other.key);
        return (
          <DropdownMenuCheckboxItem
            key={type.key}
            className="group/type"
            checked={shown}
            onCheckedChange={(next) => onChange(next ? hidden.filter((key) => key !== type.key) : [...hidden, type.key])}
            onSelect={(event) => event.preventDefault()}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight") return;
              event.preventDefault();
              onChange(only);
            }}
          >
            <span className={cn("min-w-0 flex-1 truncate", !shown && "text-[var(--text-tertiary)]")}>{type.label}</span>
            <button
              type="button"
              tabIndex={-1}
              className="-my-1 ml-2 rounded-chip px-1.5 py-1 text-micro text-[var(--text-secondary)] opacity-0 hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)] group-hover/type:opacity-100 group-data-[highlighted]/type:opacity-100"
              title={`Show only ${type.label}`}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onChange(only);
              }}
            >
              Only
            </button>
          </DropdownMenuCheckboxItem>
        );
      })}
    </>
  );
}

/**
 * A filter that is on: its button stands in the bar and says which one, its
 * name opens the choices and its cross takes it off in one press. Without a
 * filter there is no button; the choices wait in View options.
 */
export function SurfaceFilter({ label, glyph, choices, onClear, clearLabel, width = "w-[230px]" }: { label: string; glyph: ReactNode; choices: ReactNode; onClear: () => void; clearLabel: string; width?: string }) {
  return (
    <span role="group" aria-label={`Filter: ${label}`} className="surface-filter" data-surface-filter>
      <DropdownMenu>
        <DropdownMenuTrigger className="surface-filter-name" title={`Showing ${label}. Press to change it`}>
          {glyph}
          <span className="truncate">{label}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className={width}>
          {choices}
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" className="surface-filter-clear" title={clearLabel} aria-label={clearLabel} onClick={onClear}>
        <X className="size-3.5" />
      </button>
    </span>
  );
}

/** The kinds left in sight, while the reader has put some out of it. Tasks start out of sight, which is no filter. */
export function SurfaceHiddenTypes({ hidden, onChange }: { hidden: readonly string[]; onChange: (next: readonly string[]) => void }) {
  if (!hidden.length || hiddenAsDefault(hidden)) return null;
  return (
    <SurfaceFilter
      label={hiddenTypesLabel(hidden)}
      glyph={<SlidersHorizontal className="size-3.5" />}
      choices={<ShownTypes hidden={hidden} onChange={onChange} />}
      clearLabel="Take this filter off"
      onClear={() => onChange(withoutFilter(hidden))}
    />
  );
}

const DIRECTION_LABELS: Partial<Record<ListOrder, Record<SortDirection, string>>> = {
  name: { asc: "A to Z", desc: "Z to A" },
  size: { asc: "Smallest first", desc: "Largest first" },
  updated: { asc: "Oldest first", desc: "Newest first" },
};

export const SORT_LABELS: Record<ListOrder, string> = {
  sections: "Last edited",
  manual: "Your arrangement",
  name: "Name",
  size: "Size",
  updated: "Last edited",
  type: "Type",
};

/**
 * Bring things in (docs/workspace/01-map.md, New and Add): New makes, Add
 * brings in, as a copy or in sync. It opens the Add sheet, which asks which;
 * its arrow lifts on hover.
 */
export type BlueprintChoiceKey = ArtifactTypeKey;

export function SurfaceAddButton({ disabled, importing, onAdd }: { disabled?: boolean; importing?: boolean; onAdd: () => void }) {
  return (
    <button
      type="button"
      className={cn(controlClass, "surface-add font-semibold text-[var(--text-primary)]")}
      title="Add or sync files and folders"
      disabled={disabled}
      aria-busy={importing || undefined}
      onClick={onAdd}
      {...commandTarget("library.import")}
    >
      {importing ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5 surface-add-glyph" />}
      <span className="surface-make-word">Add</span>
    </button>
  );
}

/**
 * Make something. New opens the composer straight away, wherever creation
 * happens; folders and workspaces are made from there too. The place is
 * decided by where the button lives, never by a second dialog (CANON D43).
 */
export function SurfaceNewButton({
  disabled,
  disabledTitle,
  onNew,
  label = "New",
}: {
  disabled?: boolean;
  /** Why the control is inactive — visible status text plus title / aria. */
  disabledTitle?: string;
  onNew: () => void;
  label?: string;
}) {
  /* Hover-only title failed live honesty on Recent/quick; keep title/aria and
     also show the reason as visible muted status text beside the control. */
  const button = (
    <button
      type="button"
      className={cn(controlClass, "font-semibold text-[var(--text-primary)]")}
      disabled={disabled}
      title={disabled ? disabledTitle : label}
      onClick={onNew}
      {...commandTarget("work.create")}
    >
      <Plus className="size-3.5" />
      <span className="surface-make-word">{label}</span>
    </button>
  );
  if (!(disabled && disabledTitle)) return button;
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-2">
      {button}
      <span role="status" className="max-w-[14rem] text-micro leading-4 text-[var(--text-tertiary)]">
        {disabledTitle}
      </span>
    </span>
  );
}


/**
 * Picking several things at once, beside New: what is picked can be asked
 * about together or laid side by side, so the way in stays in sight.
 */
export function SurfaceSelectToggle({ selecting, onToggle }: { selecting: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      data-library-select
      aria-pressed={selecting}
      title={selecting ? "Stop picking" : "Pick several items to ask about or lay side by side"}
      aria-label={selecting ? "Done picking" : "Select"}
      onClick={onToggle}
      className={cn(controlClass, selecting && controlActiveClass)}
    >
      <CheckSquare className="size-3.5" />
      <span className="surface-bar-label">{selecting ? "Done" : "Select"}</span>
    </button>
  );
}

/**
 * Everything the bar does that is not finding, making or picking something:
 * how the shelf is shown, what it holds, its order. One menu, so the bar
 * stays the place you are, a search, and New (LIBRARY.md, "Views").
 */
export function SurfaceMoreMenu<View extends string>({
  place,
  look,
  cardSize,
  onCardSizeChange,
  threadsShown,
  onThreadsChange,
  from,
  onPick,
  ordered = true,
  arrangeable = true,
  hidden,
  onHiddenChange,
  sortKey,
  direction,
  onSortKeyChange,
  onDirectionChange,
  onEmptyTrash,
  onSelectAll,
}: {
  /** What the open place itself offers, first. */
  place?: ReactNode;
  /** The ways to see it, where the bar has no room for their switch. */
  look?: { view: View; views: ReadonlyArray<{ key: View; label: string }>; onChange: (next: View) => void };
  /** How large the cards are; absent in the list. */
  cardSize?: CardSize;
  onCardSizeChange?: (next: CardSize) => void;
  threadsShown: boolean;
  onThreadsChange: (next: boolean) => void;
  /** The sources the Library can be narrowed to, when any is connected. */
  from?: ReactNode;
  /** Starts picking several things. */
  onPick?: () => void;
  /** Whether an order can be chosen: everywhere but the Trash. */
  ordered?: boolean;
  /** Whether things can stand in an order of the person's own, dragged row by row: the list. */
  arrangeable?: boolean;
  hidden: readonly string[];
  onHiddenChange: (next: readonly string[]) => void;
  sortKey: ListOrder;
  direction: SortDirection;
  onSortKeyChange: (next: ListOrder) => void;
  onDirectionChange: (next: SortDirection) => void;
  onEmptyTrash?: () => void;
  /** Chooses everything in view, the way Ctrl+A does. */
  onSelectAll?: () => void;
}) {
  const reordered = ordered && sortKey !== "sections";
  return (
    <DropdownMenu>
      {/* An order of the reader's own shows as a dot here. A filter has its own button in the bar while it is on (SurfaceFilter). */}
      <DropdownMenuTrigger
        className={cn(controlClass, "relative w-8 justify-center px-0 data-[state=open]:bg-[var(--bg-hover)]")}
        aria-label={reordered ? "View options, an order is on" : "View options"}
        title="View options"
      >
        <MoreHorizontal className="size-4" />
        {reordered ? <span aria-hidden className="absolute right-1 top-1.5 size-1.5 rounded-full bg-[var(--brand-primary)]" /> : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[230px]">
        {place}
        {look ? (
          <>
            <DropdownMenuRadioGroup value={look.view} onValueChange={(next) => look.onChange(next as View)}>
              {look.views.map((view) => (
                <DropdownMenuRadioItem key={view.key} value={view.key}>
                  {view.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {onPick ? (
          <DropdownMenuItem onSelect={onPick} data-library-select>
            <CheckSquare className="size-3.5 text-[var(--text-tertiary)]" />
            Pick several
          </DropdownMenuItem>
        ) : null}
        {onSelectAll ? (
          <>
            <DropdownMenuItem onSelect={onSelectAll}>
              <CheckSquare className="size-3.5 text-[var(--text-tertiary)]" />
              Select all
              <span className="ml-auto text-micro text-[var(--text-tertiary)] phone:hidden">Ctrl A</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {cardSize && onCardSizeChange ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <LayoutGrid className="size-3.5 text-[var(--text-tertiary)]" />
              Card size
              <span className="ml-auto pr-1 text-micro text-[var(--text-tertiary)]">{CARD_SIZES[cardSize]}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-[160px]">
              <DropdownMenuRadioGroup value={cardSize} onValueChange={(next) => onCardSizeChange(next as CardSize)}>
                {(Object.keys(CARD_SIZES) as CardSize[]).map((size) => (
                  <DropdownMenuRadioItem key={size} value={size} onSelect={(event) => event.preventDefault()}>
                    {CARD_SIZES[size]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <SlidersHorizontal className="size-3.5 text-[var(--text-tertiary)]" />
            Show
            <span className="ml-auto truncate pr-1 text-micro text-[var(--text-tertiary)]">{hiddenTypesLabel(hidden)}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-[230px]">
            <ShownTypes hidden={hidden} onChange={onHiddenChange} />
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem checked={threadsShown} onSelect={(event) => event.preventDefault()} onCheckedChange={(checked) => onThreadsChange(checked === true)}>
              Threads
            </DropdownMenuCheckboxItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {from ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Upload className="size-3.5 text-[var(--text-tertiary)]" />
              From
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-60">{from}</DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        {ordered ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <ArrowDownUp className="size-3.5 text-[var(--text-tertiary)]" />
            Order
            <span className="ml-auto pr-1 text-micro text-[var(--text-tertiary)]">{SORT_LABELS[sortKey]}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-[210px]">
            <DropdownMenuRadioGroup value={sortKey === "updated" ? "sections" : sortKey} onValueChange={(next) => onSortKeyChange(next as ListOrder)}>
              <DropdownMenuRadioItem value="sections">Last edited</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="name">Name</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="size">Size</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="type">Type</DropdownMenuRadioItem>
              {arrangeable ? <DropdownMenuRadioItem value="manual">Your arrangement</DropdownMenuRadioItem> : null}
            </DropdownMenuRadioGroup>
            {sortKey !== "manual" && sortKey !== "sections" ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault();
                    onDirectionChange(direction === "asc" ? "desc" : "asc");
                  }}
                >
                  {direction === "asc" ? <ArrowUp /> : <ArrowDown />}
                  {DIRECTION_LABELS[sortKey]?.[direction] ?? (direction === "asc" ? "Ascending" : "Descending")}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        ) : null}
        {onEmptyTrash ? <DropdownMenuSeparator /> : null}
        {onEmptyTrash ? (
          <DropdownMenuItem onSelect={onEmptyTrash} className="text-[var(--danger)]">
            <X className="size-3.5" />
            Empty Trash
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
