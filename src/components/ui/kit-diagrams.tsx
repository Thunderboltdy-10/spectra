"use client";

import type { CSSProperties } from "react";
import { Icon, type IconName } from "@/components/icons";
import { SpectraMark } from "@/components/spectra-mark";
import { cn } from "@/lib/utils";

/*
 * The diagrams that recur (docs/workspace/08-first-run.md, "Diagrams that
 * recur"), built once: ink lines, paper fill, one accent. Each carries its
 * text equivalent for screen readers, and stands still under reduced motion
 * (spectra-guide.css). Sizes come from the call site; nothing here is laid out
 * for one page.
 */

/** The source's glyph and the prism: two arrows between them (Sync), or a sheet duplicating (Copy). */
export function SyncPicture({
  mode = "both",
  source = "folder",
  tint,
  size = 120,
  className,
}: {
  /** `both` shows Sync above Copy, for intros and first-time questions. */
  mode?: "sync" | "copy" | "both";
  source?: IconName;
  tint?: string;
  size?: number;
  className?: string;
}) {
  const label =
    mode === "sync"
      ? "Sync: the file stays linked, and changes go both ways."
      : mode === "copy"
        ? "Copy: a separate copy in Spectra."
        : "Sync keeps a file linked both ways; Copy makes a separate copy in Spectra.";
  const rows: ("sync" | "copy")[] = mode === "both" ? ["sync", "copy"] : [mode];
  return (
    <span role="img" aria-label={label} className={cn("kit-sync", className)} style={{ "--kit-size": `${size}px`, ...(tint ? { "--kit-tint": tint } : {}) } as CSSProperties}>
      {rows.map((row) => (
        <span key={row} className="kit-sync-row" data-mode={row}>
          <span className="kit-sync-end">
            <Icon name={source} size={Math.round(size * 0.15)} />
          </span>
          <svg className="kit-sync-way" viewBox="0 0 56 20" aria-hidden>
            {row === "sync" ? (
              <>
                <path className="kit-sync-track" d="M4 7 H52 M4 13 H52" />
                <path className="kit-sync-flow" d="M4 7 H52" />
                <path className="kit-sync-flow kit-sync-flow--back" d="M52 13 H4" />
                <path className="kit-sync-head" d="M47 3.5 L52 7 L47 10.5 M9 9.5 L4 13 L9 16.5" />
              </>
            ) : (
              <>
                <path className="kit-sync-track" d="M4 10 H52" />
                <path className="kit-sync-flow" d="M4 10 H52" />
                <path className="kit-sync-head" d="M47 6.5 L52 10 L47 13.5" />
              </>
            )}
          </svg>
          {row === "sync" ? (
            <span className="kit-sync-end kit-sync-end--spectra">
              <SpectraMark size={Math.round(size * 0.18)} />
            </span>
          ) : (
            <span className="kit-sync-end kit-sync-end--copy">
              <span className="kit-sync-sheet" aria-hidden />
              <span className="kit-sync-sheet kit-sync-sheet--new" aria-hidden />
            </span>
          )}
        </span>
      ))}
    </span>
  );
}

/** A file going to the trash on each side: deleting a synced file deletes it in both places. */
export function BothTrashes({ source = "folder", size = 120, className }: { source?: IconName; size?: number; className?: string }) {
  return (
    <span
      role="img"
      aria-label="Deleting a synced file moves it to the trash here and where it came from."
      className={cn("kit-trashes", className)}
      style={{ "--kit-size": `${size}px` } as CSSProperties}
    >
      {[source, "library" as IconName].map((glyph, index) => (
        <span key={index} className="kit-trash-side" data-side={index ? "spectra" : "source"}>
          <span className="kit-trash-file" aria-hidden>
            <Icon name="document" size={Math.round(size * 0.12)} />
          </span>
          <span className="kit-trash-bin" aria-hidden>
            <Icon name="trash" size={Math.round(size * 0.16)} />
          </span>
          <span className="kit-trash-where" aria-hidden>
            {index ? <SpectraMark size={Math.round(size * 0.1)} mono /> : <Icon name={glyph} size={Math.round(size * 0.1)} />}
          </span>
        </span>
      ))}
    </span>
  );
}

/** The connection map, small: the prism, and a few connections on their lines. */
export function ConnectionMini({ glyphs = ["devices", "google", "microsoft", "school"], size = 96, className }: { glyphs?: IconName[]; size?: number; className?: string }) {
  const spots = glyphs.slice(0, 4);
  const at = (index: number) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / spots.length + Math.PI / spots.length;
    return { x: 50 + Math.cos(angle) * 36, y: 50 + Math.sin(angle) * 36 };
  };
  return (
    <span role="img" aria-label="Spectra in the middle, with each connection on its own line." className={cn("kit-map", className)} style={{ "--kit-size": `${size}px` } as CSSProperties}>
      <svg viewBox="0 0 100 100" aria-hidden className="kit-map-lines">
        {spots.map((_, index) => {
          const { x, y } = at(index);
          return <path key={index} className="kit-map-line" style={{ "--kit-i": index } as CSSProperties} d={`M50 50 L${x.toFixed(1)} ${y.toFixed(1)}`} />;
        })}
      </svg>
      <span className="kit-map-hub">
        <SpectraMark size={Math.round(size * 0.26)} />
      </span>
      {spots.map((glyph, index) => {
        const { x, y } = at(index);
        return (
          <span key={glyph} className="kit-map-node" style={{ left: `${x}%`, top: `${y}%`, "--kit-i": index } as CSSProperties}>
            <Icon name={glyph} size={Math.round(size * 0.14)} />
          </span>
        );
      })}
    </span>
  );
}
