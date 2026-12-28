"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import { byRailGroup, RAIL_DESTINATIONS } from "@/features/spectra/app-map";
import { PrismLoader } from "@/components/spectra-prism-optic";

/*
 * Spectra as it is on a screen: the desk, the rail with its
 * destinations folded to their glyphs, and the page as a sheet of paper on
 * the desk. The page inside is whatever the story is showing, usually the
 * app's own component. It is a picture of the shell, not the shell: a
 * destination in the rail asks the visitor to sign in to their own.
 */

export type RailPlace =
  "home" | "library" | "calendar" | "school" | "agents" | "devices";

const PLACES = byRailGroup(RAIL_DESTINATIONS.filter((place) => place.group === "main" || place.group === "tools"));

export function AppWindow({
  at,
  who = null,
  rail = "slim",
  className,
  children,
  label,
}: {
  /** The destination open in the rail. */
  at: RailPlace;
  /** Whose Spectra it is; null while nobody is named. */
  who?: string | null;
  /** "slim" shows the destinations as glyphs; "none" shows the page alone. */
  rail?: "slim" | "none";
  className?: string;
  children: ReactNode;
  /** What the window shows, for assistive technology. */
  label: string;
}) {
  return (
    <figure
      className={className ? `landing-window ${className}` : "landing-window"}
      data-rail={rail}
      aria-label={label}
    >
      {rail === "none" ? null : (
      <aside className="landing-window-rail" aria-hidden>
        <div className="landing-window-brand" data-prism-host>
          <PrismLoader size={20} optics="dormant" interactive />
        </div>
        <ul className="landing-window-places">
          {PLACES.map((place) => (
            <li key={place.key} data-current={place.key === at || undefined}>
              <Link
                href="/sign-in"
                tabIndex={-1}
                title={`Sign in to open your ${place.label}`}
              >
                <Icon name={place.glyph} size={17} />
              </Link>
            </li>
          ))}
        </ul>
        <div className="landing-window-account">
          <span className="landing-window-face">
            {who ? who.slice(0, 1) : <Icon name="identity" size={14} />}
          </span>
        </div>
      </aside>
      )}
      <div className="landing-window-sheet">{children}</div>
    </figure>
  );
}
