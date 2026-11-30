"use client";

import { commandTarget } from "./spectra-targets";
import * as React from "react";
import { cn } from "@/lib/utils";

export type SegmentedOption<T extends string> = { value: T; label: string; disabled?: boolean };

/**
 * One choice among a few, all visible (LANGUAGE.md, "Actions"): Auto, Manual,
 * Off; Current, Past, All. A radio group: arrow keys move the choice.
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = "default",
  disabled = false,
  className,
  command,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  /** The group's accessible name. */
  label: string;
  size?: "compact" | "default";
  disabled?: boolean;
  className?: string;
  /** The command or setting this choice changes (data-spectra-target). */
  command?: string;
}) {
  const refs = React.useRef(new Map<T, HTMLButtonElement>());
  const thumb = React.useRef<HTMLSpanElement>(null);
  const placed = React.useRef(false);
  const enabled = options.filter((option) => !option.disabled);
  // One thumb under the choice slides to the next one, so the change is seen, not just read.
  React.useLayoutEffect(() => {
    const place = () => {
      const node = refs.current.get(value);
      const pill = thumb.current;
      if (!pill) return;
      if (!node) {
        pill.style.opacity = "0";
        return;
      }
      pill.style.opacity = "1";
      pill.style.width = `${node.offsetWidth}px`;
      pill.style.transform = `translateX(${node.offsetLeft}px)`;
      if (!placed.current) {
        // The first placement lands; only later ones travel.
        pill.style.transition = "none";
        void pill.offsetWidth;
        pill.style.transition = "";
        placed.current = true;
      }
    };
    place();
    const group = thumb.current?.parentElement;
    if (!group || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    observer.observe(group);
    return () => observer.disconnect();
  }, [value, options.length]);
  function move(by: number) {
    const index = enabled.findIndex((option) => option.value === value);
    const next = enabled[(index + by + enabled.length) % enabled.length];
    if (!next) return;
    onChange(next.value);
    refs.current.get(next.value)?.focus();
  }
  return (
    <div
      role="radiogroup"
      aria-label={label}
      {...commandTarget(command)}
      aria-disabled={disabled || undefined}
      className={cn(
        "spectra-segmented relative isolate inline-flex shrink-0 items-center gap-0.5 rounded-control border border-[var(--border-default)] bg-[var(--bg-secondary)] p-0.5",
        disabled && "opacity-45",
        className,
      )}
    >
      <span ref={thumb} aria-hidden className="spectra-segmented-thumb" />
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              if (node) refs.current.set(option.value, node);
              else refs.current.delete(option.value);
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={disabled || option.disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "ArrowDown") move(1);
              else if (event.key === "ArrowLeft" || event.key === "ArrowUp") move(-1);
              else return;
              event.preventDefault();
            }}
            className={cn(
              "relative inline-flex items-center justify-center whitespace-nowrap rounded-chip font-medium outline-none",
              "transition-[color] duration-[var(--motion-fast)] ease-[var(--ease-standard)]",
              "focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)] disabled:cursor-not-allowed",
              size === "compact" ? "h-6 px-2 text-micro" : "h-7 px-2.5 text-caption",
              checked ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
