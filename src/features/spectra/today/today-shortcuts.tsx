"use client";

import Link from "next/link";
import type { CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { shortcutGlyph } from "./home-edit";
import { shortcutKey, type HomeShortcut } from "./home-view";

/*
 * Shortcuts: the places this person pinned to Home, one press away. A row of
 * slim labels, each in the colour of what it opens: a workspace by its spine,
 * a folder and a work by their mark.
 */

const KIND: Record<HomeShortcut["kind"], string> = { page: "Page", workspace: "Workspace", folder: "Folder", work: "Work" };

export function TodayShortcuts({ shortcuts }: { shortcuts: readonly HomeShortcut[] }) {
  if (!shortcuts.length) return null;
  return (
    <section aria-labelledby="today-shortcuts" className="today-shortcuts">
      <h2 id="today-shortcuts" className="sr-only">
        Shortcuts
      </h2>
      <ul className="today-shortcut-row">
        {shortcuts.map((shortcut) => (
          <li key={shortcutKey(shortcut)} className="min-w-0">
            <Link
              href={shortcut.href}
              prefetch={false}
              className="today-shortcut"
              data-kind={shortcut.kind}
              style={shortcut.color ? ({ "--shortcut-ink": shortcut.color } as CSSProperties) : undefined}
            >
              <Icon name={shortcutGlyph(shortcut)} size={17} className="today-shortcut-mark" />
              <span className="min-w-0">
                <span className="today-shortcut-title">{shortcut.title}</span>
                <span className="today-shortcut-kind">{KIND[shortcut.kind]}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
