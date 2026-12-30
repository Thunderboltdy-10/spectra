"use client";

import { type GlyphIcon } from "@/components/icons/glyph-icons";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { planLayout, type BarCommand, type CollapseStep } from "@/components/ui/adaptive-bar";
import { DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { WorkbarMenuAction, WorkbarMore } from "./artifact-workbar";

/*
 * The right end of an artifact header, on AdaptiveBar's plan engine. The
 * status control and the people here are pinned: they never collapse. The
 * header's own commands (Share, About, Comments, Open full) step into the header's
 * More when the title needs the room, so the header never grows a second
 * overflow button beside the one it has.
 */

export type HeaderCommand = {
  id: string;
  label: string;
  icon: GlyphIcon;
  onSelect: () => void;
  /** Showing right now: pressing it again puts it away. */
  pressed?: boolean;
  /** Something waits there: a dot on it, and these words for a screen reader. */
  waiting?: string;
  /** Extra attributes for the button in the row (a command target). */
  attrs?: Record<string, string>;
};

/** What the work's name keeps before a header command gives way. */
export const HEADER_IDENTITY_MIN = 168;
/** A long name never asks for more than this, nor for more than its share of a narrow row: past it the name fades out, and what can be done stays in sight. */
const HEADER_IDENTITY_MAX = 420;
const HEADER_IDENTITY_SHARE = 0.46;
/** On a phone or in a narrow panel the name comes first: two buttons and a readable name beat four buttons and half a word. */
const NARROW_ROW = 480;
const NARROW_IDENTITY_SHARE = 0.6;
const COMMAND_WIDTH = 36;
const GAP = 4;

/** Commands leave from the end of the row: the last one is the least needed. */
function planOf(commands: readonly HeaderCommand[]): CollapseStep[] {
  return [...commands].reverse().map((command) => ({ toMenu: command.id }));
}

/** The width a work's name wants: its whole text, plus the kind mark, within bounds. */
function identityWant(row: HTMLElement) {
  const title = row.querySelector<HTMLTextAreaElement | HTMLElement>(".spectra-artifact-title");
  const text = title instanceof HTMLTextAreaElement ? title.value || title.placeholder : title?.textContent ?? "";
  if (!title || !text) return HEADER_IDENTITY_MIN;
  const context = measureCanvas()?.getContext("2d");
  if (!context) return HEADER_IDENTITY_MIN;
  const style = getComputedStyle(title);
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  // What stands before the name (the way back on a phone, the kind mark), and a little air.
  const lead = Math.max(34, title.getBoundingClientRect().left - row.getBoundingClientRect().left);
  const want = context.measureText(text).width + lead + 10;
  const share = row.clientWidth < NARROW_ROW ? NARROW_IDENTITY_SHARE : HEADER_IDENTITY_SHARE;
  return Math.round(Math.max(HEADER_IDENTITY_MIN, Math.min(HEADER_IDENTITY_MAX, row.clientWidth * share, want)));
}

let canvas: HTMLCanvasElement | null = null;
function measureCanvas() {
  if (typeof document === "undefined") return null;
  canvas ??= document.createElement("canvas");
  return canvas;
}

/** Marks a name the room cuts short, so only that one fades out. A ref for the title's field. */
export function markCutTitle(title: HTMLTextAreaElement | null) {
  if (!title || typeof ResizeObserver === "undefined") return;
  const mark = () => title.toggleAttribute("data-cut", title.scrollWidth > title.clientWidth + 1);
  const observer = new ResizeObserver(mark);
  observer.observe(title);
  if (title.parentElement) observer.observe(title.parentElement);
  title.addEventListener("input", mark);
  title.addEventListener("blur", mark);
  return () => {
    observer.disconnect();
    title.removeEventListener("input", mark);
    title.removeEventListener("blur", mark);
  };
}

/** Which header commands step into More at this width. Pure, for tests. */
export function shedHeaderCommands({
  commands,
  rowWidth,
  fixedWidth,
  identityWidth = HEADER_IDENTITY_MIN,
  commandWidth = COMMAND_WIDTH,
}: {
  commands: readonly HeaderCommand[];
  /** The whole header row. */
  rowWidth: number;
  /** The pinned controls, More and Close. */
  fixedWidth: number;
  /** What the name in front wants: its whole width, within bounds. */
  identityWidth?: number;
  /** One button in the row: larger under a thumb. */
  commandWidth?: number;
}): Set<string> {
  const bar: BarCommand[] = commands.map((command) => ({
    id: command.id,
    icon: null,
    label: command.label,
    labelPolicy: "never",
  }));
  const widths = Object.fromEntries(commands.map((command) => [command.id, { full: commandWidth, icon: commandWidth }]));
  const available = rowWidth - identityWidth - fixedWidth - GAP;
  // The header's More is always there (it is in `fixedWidth`), so shedding
  // never adds a button: cancel the gap the engine keeps for one.
  const layout = planLayout({ commands: bar, plan: planOf(commands), widths, available, gap: GAP, more: -GAP });
  return new Set(layout.inMenu);
}

export function ArtifactHeaderActions({
  presence,
  status,
  commands,
  moreLabel,
  more,
  close,
}: {
  /** The people here: never collapses. */
  presence: ReactNode;
  /** The status control: never collapses, and sits just before More. */
  status: ReactNode;
  commands: readonly HeaderCommand[];
  moreLabel: string;
  /** The More menu's own entries. */
  more: ReactNode;
  close: ReactNode;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef<HTMLSpanElement>(null);
  const tailRef = useRef<HTMLSpanElement>(null);
  const [shed, setShed] = useState<ReadonlySet<string>>(() => new Set());
  // With every command in More and the name still short of room, the status keeps its mark and drops its words.
  const [tight, setTight] = useState(false);
  const wordsWidth = useRef(0);
  const signature = commands.map((command) => command.id).join("|");

  useLayoutEffect(() => {
    const host = hostRef.current;
    const row = host?.parentElement;
    if (!host || !row) return;
    const fit = () => {
      const rowWidth = row.clientWidth;
      // Not laid out yet (tests, a hidden panel): keep everything in the row.
      if (rowWidth < 40) return;
      const words = tailRef.current?.querySelector<HTMLElement>(".spectra-status-words");
      const shown = words && words.offsetWidth ? words.offsetWidth + GAP : 0;
      if (shown) wordsWidth.current = shown;
      const fixedWidth =
        (pinnedRef.current?.getBoundingClientRect().width ?? 0) +
        (tailRef.current?.getBoundingClientRect().width ?? 0) -
        shown +
        GAP * 2;
      const identityWidth = identityWant(row);
      const commandWidth = Math.max(COMMAND_WIDTH, host.querySelector<HTMLElement>(".header-command")?.offsetWidth ?? 0);
      const next = shedHeaderCommands({ commands, rowWidth, fixedWidth: fixedWidth + shown, identityWidth, commandWidth });
      setShed((current) => (sameSet(current, next) ? current : next));
      const spare = rowWidth - identityWidth - fixedWidth - GAP;
      setTight(next.size === commands.length && spare < (shown || wordsWidth.current));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    // A renamed work wants a different width.
    const title = row.querySelector(".spectra-artifact-title");
    title?.addEventListener("input", fit);
    if (pinnedRef.current) observer.observe(pinnedRef.current);
    // The status words come and go: the tail's width moves with them.
    if (tailRef.current) observer.observe(tailRef.current);
    return () => {
      observer.disconnect();
      title?.removeEventListener("input", fit);
    };
    // `signature` stands for the commands: their handlers change every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const visible = commands.filter((command) => !shed.has(command.id));
  const folded = commands.filter((command) => shed.has(command.id));

  return (
    <div ref={hostRef} className="spectra-artifact-header-actions flex shrink-0 items-center gap-1" data-tight={tight || undefined}>
      <span ref={pinnedRef} className="inline-flex items-center gap-1" data-header-pinned>
        {presence}
      </span>
      {visible.map((command) => {
        const Glyph = command.icon;
        return (
          <span key={command.id} className="header-command" data-waiting={command.waiting ? "" : undefined}>
            <IconButton label={command.waiting ? `${command.label}. ${command.waiting}` : command.label} onClick={command.onSelect} pressed={command.pressed} icon={<Glyph className="size-4" />} {...command.attrs} />
          </span>
        );
      })}
      <span ref={tailRef} className="inline-flex items-center gap-1">
        {status}
        <span className="header-command" data-waiting={folded.some((command) => command.waiting) ? "" : undefined}>
        <WorkbarMore label={moreLabel}>
          {folded.map((command) => {
            const Glyph = command.icon;
            return (
              <WorkbarMenuAction key={command.id} onSelect={command.onSelect}>
                <Glyph className="h-4 w-4" /> {command.label}
                {command.waiting ? <span className="ml-auto text-[var(--text-tertiary)]">{command.waiting}</span> : null}
              </WorkbarMenuAction>
            );
          })}
          {folded.length ? <DropdownMenuSeparator /> : null}
          {more}
        </WorkbarMore>
        </span>
        {close}
      </span>
    </div>
  );
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}
