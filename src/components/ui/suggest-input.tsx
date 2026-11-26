"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Popover, PopoverAnchor, PopoverContent } from "./popover";

/*
 * A field for words that have usually been written before: it offers those
 * while it is being filled in, and still takes anything else. The list opens
 * with the field, narrows as you type, and is walked with the arrows; Enter or
 * a click takes one.
 */

export type Suggestion = { value: string; /** Shown in place of the value. */ label?: string; detail?: string };

const SHOWN = 40;

/** What the fields under a surface can offer, by what they ask for ("tag", "section"). */
const SuggestionsContext = React.createContext<Readonly<Record<string, readonly string[]>>>({});
export const SuggestionsProvider = SuggestionsContext.Provider;

/** The words already used for this kind of thing nearby, without the ones given. */
export function useSuggestions(kind: string, without: readonly string[] = []): Suggestion[] {
  const known = React.useContext(SuggestionsContext)[kind];
  const taken = new Set(without.map((word) => word.toLowerCase()));
  return (known ?? []).filter((word) => !taken.has(word.toLowerCase())).map((value) => ({ value }));
}

/** Distinct words in the order they are first met. */
export function distinctWords(words: Iterable<string | null | undefined>): string[] {
  const found = new Map<string, string>();
  for (const word of words) {
    const value = word?.trim();
    if (value && !found.has(value.toLowerCase())) found.set(value.toLowerCase(), value);
  }
  return [...found.values()];
}

export function matchSuggestions(options: readonly Suggestion[], query: string, all: boolean): Suggestion[] {
  const needle = query.trim().toLowerCase();
  if (!needle || all) return options.slice(0, SHOWN);
  const ranked = options
    .map((option) => {
      const words = `${option.label ?? option.value} ${option.value}`.toLowerCase().replaceAll("_", " ");
      const at = words.indexOf(needle);
      return { option, rank: at < 0 ? -1 : at === 0 ? 0 : /[\s/]/.test(words[at - 1]!) ? 1 : 2 };
    })
    .filter((entry) => entry.rank >= 0)
    .sort((left, right) => left.rank - right.rank);
  return ranked.slice(0, SHOWN).map((entry) => entry.option);
}

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & {
  value: string;
  options: readonly Suggestion[];
  onChange: (value: string) => void;
  /** A suggestion was taken. Left out, it is written into the field. */
  onPick?: (value: string) => void;
};

export function SuggestInput({ value, options, onChange, onPick, className, disabled, readOnly, onKeyDown, onFocus, onBlur, ...props }: Props) {
  const [open, setOpen] = React.useState(false);
  const [typed, setTyped] = React.useState(false);
  const [active, setActive] = React.useState(-1);
  const listId = React.useId();
  const list = React.useRef<HTMLDivElement>(null);
  // A field opened on what it already holds shows everything; typing narrows it.
  const shown = open ? matchSuggestions(options, value, !typed) : [];
  const only = shown.length === 1 && shown[0]!.value === value;
  const showing = open && !disabled && !readOnly && shown.length > 0 && !only;
  const take = (option: Suggestion) => {
    (onPick ?? onChange)(option.value);
    setOpen(false);
    setTyped(false);
    setActive(-1);
  };
  const move = (to: number) => {
    setActive(to);
    list.current?.querySelector(`[data-index="${to}"]`)?.scrollIntoView({ block: "nearest" });
  };
  return (
    <Popover open={showing} onOpenChange={(next) => { if (!next) setOpen(false); }}>
      <PopoverAnchor asChild>
        <input
          {...props}
          className={className}
          value={value}
          disabled={disabled}
          readOnly={readOnly}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showing}
          aria-controls={showing ? listId : undefined}
          aria-activedescendant={showing && active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          onFocus={(event) => {
            onFocus?.(event);
            setTyped(false);
            setOpen(true);
          }}
          onClick={() => setOpen(true)}
          onBlur={(event) => {
            setOpen(false);
            setActive(-1);
            onBlur?.(event);
          }}
          onChange={(event) => {
            setTyped(true);
            setOpen(true);
            setActive(-1);
            onChange(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              if (!showing) setOpen(true);
              else {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                move((active < 0 && step < 0 ? shown.length - 1 : active + step + shown.length) % shown.length);
              }
              return;
            }
            if (showing && event.key === "Enter" && active >= 0) {
              event.preventDefault();
              take(shown[active]!);
              return;
            }
            if (showing && event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              return;
            }
            onKeyDown?.(event);
          }}
        />
      </PopoverAnchor>
      <PopoverContent
        ref={list}
        id={listId}
        role="listbox"
        aria-label={props["aria-label"] ? `${props["aria-label"]}: suggestions` : "Suggestions"}
        align="start"
        className="max-h-64 min-w-[var(--radix-popover-trigger-width)] max-w-[min(28rem,90vw)]"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {shown.map((option, index) => (
          <div
            key={option.value}
            id={`${listId}-${index}`}
            data-index={index}
            role="option"
            aria-selected={index === active}
            className={cn("flex cursor-pointer select-none items-baseline gap-3 rounded-chip px-3 py-1.5 text-ui", index === active && "bg-[var(--bg-hover)]")}
            onPointerDown={(event) => event.preventDefault()}
            onPointerMove={() => { if (index !== active) setActive(index); }}
            onClick={() => take(option)}
          >
            <span className="min-w-0 flex-1 truncate">{option.label ?? option.value}</span>
            {option.detail ? <span className="shrink-0 text-caption text-[var(--text-secondary)]">{option.detail}</span> : null}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/** Every time zone by name, with the one this computer is in first. */
export function timeZoneSuggestions(): Suggestion[] {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return [
    ...(here ? [{ value: here, detail: "Where you are" }] : []),
    ...all.filter((zone) => zone !== here).map((value) => ({ value, label: value.replaceAll("_", " ") })),
  ];
}
