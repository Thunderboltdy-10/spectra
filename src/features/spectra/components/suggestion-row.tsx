"use client";

import type { CSSProperties, ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { WorkingMark } from "@/components/ui/skeleton";

/*
 * One thing worth doing: what it is drawn as, what and why, and the one press
 * that does it (LANGUAGE.md, "Suggestions"). Home's suggestions and a work's
 * ways on are the same row, so a suggestion looks like one wherever it is.
 */
export function SuggestionRow({
  look,
  title,
  why,
  children,
  action,
  named,
  busy = false,
  done = false,
  disabled = false,
  kind,
  small = false,
  onPress,
}: {
  look: { glyph: IconName; color: string; soft: string };
  title: ReactNode;
  why?: ReactNode;
  /** Under the words: the task it adds, how to do it. */
  children?: ReactNode;
  /** What the press does, in a word or two. */
  action: string;
  /** What it is about, for a screen reader, when `title` is not plain words. */
  named?: string;
  busy?: boolean;
  done?: boolean;
  disabled?: boolean;
  kind?: string;
  /** Where there is only room for its title: one line, the whole of it pressed. */
  small?: boolean;
  onPress: () => void;
}) {
  const name = named ?? (typeof title === "string" ? title : "");
  const style = { "--move-ink": look.color, "--move-tint": look.soft } as CSSProperties;
  if (small)
    return (
      <li className="suggestion-row" data-small data-kind={kind} data-done={done || undefined} style={style}>
        <button type="button" className="suggestion-row-press" title={typeof why === "string" ? why : undefined} disabled={busy || disabled} onClick={onPress}>
          <Icon name={done ? "check" : look.glyph} size={14} aria-hidden />
          <span className="suggestion-row-title">{title}</span>
          <span className="suggestion-row-action" aria-hidden>
            {busy ? <WorkingMark /> : action}
          </span>
        </button>
      </li>
    );
  return (
    <li className="suggestion-row" data-kind={kind} data-done={done || undefined} style={style}>
      <span className="suggestion-row-tile" aria-hidden>
        <Icon name={done ? "check" : look.glyph} size={15} />
      </span>
      <div className="min-w-0">
        <div className="suggestion-row-title">{title}</div>
        {why ? <p className="suggestion-row-why">{why}</p> : null}
        {children}
      </div>
      <button type="button" className="suggestion-row-action" disabled={busy || disabled} onClick={onPress} aria-label={name ? `${action}: ${name}` : undefined}>
        {busy ? <WorkingMark /> : action}
      </button>
    </li>
  );
}
