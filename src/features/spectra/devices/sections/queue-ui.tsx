"use client";

import { useState, type CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useHub } from "../hub-context";
import { WAY_GLYPH, type QueueAction, type QueueItem } from "../hub-model";

/** The row's glyph in its way's colour; syncing ways turn while they are in Now. */
export function QueueGlyph({ item, size = 14 }: { item: QueueItem; size?: number }) {
  const moving = item.column === "now";
  const name = moving && (item.way === "up" || item.way === "down" || item.way === "check") ? "syncing" : WAY_GLYPH[item.way];
  return (
    <span className="hub-glyph" data-way={item.way} data-moving={moving || undefined} aria-hidden>
      <Icon name={name} size={size} animate={moving} />
    </span>
  );
}

/** A row's ink, for folder-coloured edges. */
export function inkStyle(item: { ink?: string }): CSSProperties | undefined {
  return item.ink ? ({ "--folder-ink": `var(${item.ink})` } as CSSProperties) : undefined;
}

/**
 * A row's buttons. Pressing one runs it, says it is working, and tells the
 * row it was done so it can fold away.
 */
export function QueueButtons({ item, onDone, size = "sm" }: { item: QueueItem; onDone?: (action: QueueAction) => void; size?: "sm" | "xs" }) {
  const hub = useHub();
  const [running, setRunning] = useState<string | null>(null);
  if (!item.actions.length) return null;
  return (
    <span className="hub-actions">
      {item.actions.map((action) => (
        <Button
          key={action.label}
          variant={action.primary ? "primary" : "ghost"}
          size={size === "xs" ? "sm" : size}
          className={size === "xs" ? "hub-action-xs" : undefined}
          disabled={running !== null}
          onClick={async (event) => {
            event.stopPropagation();
            setRunning(action.label);
            try {
              const ok = await hub.run(action.run);
              if (ok && action.run.kind !== "open") onDone?.(action);
            } finally {
              setRunning(null);
            }
          }}
        >
          {running === action.label ? <Icon name="syncing" size={14} animate /> : null}
          {action.label}
        </Button>
      ))}
    </span>
  );
}

/** "2 m", "1 h", "18:02", "Mon": the time a row happened, as short as it can be. */
export function shortWhen(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} m`;
  const date = new Date(at);
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) {
    const hours = Math.floor(minutes / 60);
    return hours < 6 ? `${hours} h` : date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  if (now - at < 6 * 86_400_000) return date.toLocaleDateString(undefined, { weekday: "short" });
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
