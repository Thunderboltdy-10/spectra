"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Info } from "@/components/icons/glyph-icons";
import { cn } from "@/lib/utils";
import { Popover, PopoverAnchor, PopoverContent } from "./popover";
import type { SpectraLayer } from "./layers";

export type IssueTone = "warning" | "danger" | "info";

/** How long the pointer rests on the mark before it opens, and may wander off before it closes. */
const OPEN_MS = 120;
const CLOSE_MS = 220;

/**
 * A problem shown where it lives: a small mark on the folder, beside the
 * title, on the row. Resting on it (or tapping it, or focusing it) opens a
 * short card that says what is wrong and offers the way to fix it.
 */
export function IssueMark({
  tone = "warning",
  label,
  children,
  className,
  size = "sm",
  layer,
  align = "start",
}: {
  tone?: IssueTone;
  /** What a screen reader hears for the mark, a few words. */
  label: string;
  children: ReactNode;
  className?: string;
  size?: "xs" | "sm";
  layer?: SpectraLayer;
  align?: "start" | "center" | "end";
}) {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const later = (next: boolean, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), ms);
  };
  const enter = (event: React.PointerEvent) => {
    if (event.pointerType === "touch") return;
    later(true, OPEN_MS);
  };
  const leave = (event: React.PointerEvent) => {
    if (event.pointerType === "touch" || pinned.current) return;
    later(false, CLOSE_MS);
  };
  const Glyph = tone === "info" ? Info : AlertTriangle;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) pinned.current = false;
        setOpen(next);
      }}
    >
      <PopoverAnchor asChild>
        <button
          type="button"
          className={cn("issue-mark", className)}
          data-tone={tone}
          data-size={size}
          data-open={open || undefined}
          aria-label={label}
          aria-expanded={open}
          onPointerEnter={enter}
          onPointerLeave={leave}
          // On a row that drags, pressing the mark is not the start of a drag.
          onPointerDown={(event) => event.stopPropagation()}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) setOpen(true);
          }}
          onClick={(event) => {
            event.stopPropagation();
            event.preventDefault();
            window.clearTimeout(timer.current);
            // A click keeps it open until the pointer clicks elsewhere.
            pinned.current = !pinned.current || !open;
            setOpen(pinned.current);
          }}
        >
          <Glyph aria-hidden />
        </button>
      </PopoverAnchor>
      <PopoverContent
        align={align}
        side="bottom"
        sideOffset={6}
        layer={layer}
        className="issue-card"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onPointerEnter={() => window.clearTimeout(timer.current)}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch" && !pinned.current) later(false, CLOSE_MS);
        }}
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** One problem in the card: a few words, maybe a line more, and what fixes it. */
export function IssueEntry({
  title,
  children,
  actions,
  tone = "warning",
  onHide,
}: {
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  tone?: IssueTone;
  /** Hides this one for good; without it the entry stays while the problem does. */
  onHide?: () => void;
}) {
  return (
    <div className="issue-entry" data-tone={tone}>
      {title ? <p className="issue-entry-title">{title}</p> : null}
      {children ? <div className="issue-entry-detail">{children}</div> : null}
      {actions || onHide ? (
        <div className="issue-entry-actions">
          {actions}
          {onHide ? (
            <button type="button" className="issue-entry-hide" onClick={onHide}>
              Hide
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
