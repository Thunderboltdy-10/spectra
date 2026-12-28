"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
} from "react";
import { createPortal } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { CONTEXT_MENU_ESCAPED, formatBarClicks } from "../editor/format-bar-clicks";
import type { GlyphIcon } from "@/components/icons/glyph-icons";
import { cleanOfficeHtml } from "../rich-content/clipboard";

export type StudioMenuItem = {
  key: string;
  label: string;
  icon?: GlyphIcon;
  /** Shown right-aligned: a shortcut, usually. */
  hint?: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
  /**
   * "note" says something rather than does it (what proofing found),
   * "suggestion" is a word offered in place of another, drawn as a chip, and
   * "tool" shares one row with the others of its group (Cut, Copy, Paste).
   */
  kind?: "note" | "suggestion" | "tool";
  /** A submenu, opened on hover. Two with the same key, from two places, become one. */
  items?: readonly StudioMenuItem[];
  /** A note's heading ("Spelling") and the colour of its kind. */
  title?: string;
  tone?: "spelling" | "grammar" | "punctuation" | "clarity";
  /** A note's second, quieter line. */
  detail?: string;
};

const TONE: Record<NonNullable<StudioMenuItem["tone"]>, string> = {
  spelling: "var(--danger, #d93a3a)",
  grammar: "var(--status-info, #2f6fe0)",
  punctuation: "var(--status-info, #2f6fe0)",
  clarity: "var(--brand-primary, #8a5cf6)",
};

/** The look every right-click menu shares: one quiet panel, rows without an empty icon column. */
export const CONTEXT_MENU_CLASS =
  "w-auto min-w-[216px] max-w-[300px] max-h-[calc(100dvh-16px)] overflow-visible rounded-[12px] border-[var(--border-subtle)] p-1 shadow-[0_18px_40px_-18px_rgb(0_0_0/0.35),0_4px_12px_-6px_rgb(0_0_0/0.16)] backdrop-blur-xl";

const ROW = "h-8 gap-2.5 rounded-control px-2.5 py-0 text-caption";

/**
 * One menu out of what several places offered: the proofing note first, then
 * Cut, Copy and Paste, then the rest; submenus with one key merged, so
 * "Insert" from the document and from the studio is one entry.
 */
export function arrangeMenu(
  groups: readonly StudioMenuGroup[],
): StudioMenuGroup[] {
  const merged = new Map<string, StudioMenuItem>();
  const kept = groups.map((group) =>
    group.flatMap((item) => {
      if (!item.items) return [item];
      const first = merged.get(item.key);
      if (!first) {
        const own = { ...item, items: [...item.items] };
        merged.set(item.key, own);
        return [own];
      }
      (first.items as StudioMenuItem[]).push(...item.items);
      return [];
    }),
  );
  const rank = (group: StudioMenuGroup) =>
    group[0]?.key.startsWith("proof-")
      ? 0
      : group.every((item) => item.kind === "tool")
        ? 1
        : 2;
  return kept
    .map((group) => group.filter((item) => !item.items || item.items.length))
    .filter((group) => group.length)
    .map((group, index) => ({ group, index }))
    .sort((a, b) => rank(a.group) - rank(b.group) || a.index - b.index)
    .map(({ group }) => group);
}

/** The groups of a right-click menu, drawn the shared way; `onPick` runs once the menu has closed. */
export function ContextMenuGroups({
  groups,
  onPick,
  variant = "menu",
}: {
  groups: readonly StudioMenuGroup[];
  onPick: (item: StudioMenuItem) => void;
  /** "card": what a click on a marked word opens, as in Word: suggestions as rows, then small icon buttons. */
  variant?: "menu" | "card";
}) {
  const card = variant === "card";
  return (
    <>
      {groups.map((group, index) => {
        const notes = group.filter((item) => item.kind === "note");
        const chips = group.filter((item) => item.kind === "suggestion");
        const tools = group.filter((item) => item.kind === "tool");
        const rows = group.filter((item) => !item.kind);
        const icons = rows.some((item) => item.icon);
        return (
          <div key={group[0]?.key ?? index} role="none">
            {index > 0 ? (
              <DropdownMenuSeparator className="mx-2 my-1 bg-[var(--border-subtle)]" />
            ) : null}
            {notes.map((note) => (
              <div key={note.key} role="none" className="px-2.5 pb-1.5 pt-2">
                {note.title ? (
                  <div className="mb-0.5 flex items-center gap-1.5 text-micro font-semibold text-[var(--text-secondary)]">
                    <span
                      aria-hidden
                      className="size-1.5 rounded-full"
                      style={{
                        background: note.tone
                          ? TONE[note.tone]
                          : "var(--text-tertiary)",
                      }}
                    />
                    {note.title}
                  </div>
                ) : null}
                <div className="text-micro leading-[18px] text-[var(--text-primary)]">
                  {note.label}
                </div>
                {note.detail ? (
                  <div className="mt-0.5 text-micro leading-[17px] text-[var(--text-tertiary)]">
                    {note.detail}
                  </div>
                ) : null}
              </div>
            ))}
            {card
              ? chips.map((chip) => (
                  <DropdownMenuItem
                    key={chip.key}
                    disabled={chip.disabled}
                    onSelect={() => onPick(chip)}
                    className={cn(ROW, "font-semibold")}
                  >
                    <span className="truncate">{chip.label}</span>
                  </DropdownMenuItem>
                ))
              : null}
            {chips.length && !card ? (
              <div
                role="none"
                className="flex flex-wrap gap-1 px-2 pb-1.5 pt-0.5"
              >
                {chips.map((chip) => (
                  <DropdownMenuItem
                    key={chip.key}
                    disabled={chip.disabled}
                    onSelect={() => onPick(chip)}
                    className="w-auto max-w-full rounded-full border border-[var(--border-subtle)] px-2.5 py-[3px] text-micro font-semibold text-[var(--text-primary)] data-[highlighted]:border-transparent data-[highlighted]:bg-[color-mix(in_oklab,var(--brand-primary)_14%,transparent)]"
                  >
                    <span className="truncate">{chip.label}</span>
                  </DropdownMenuItem>
                ))}
              </div>
            ) : null}
            {tools.length ? (
              <div role="none" className="flex gap-0.5">
                {tools.map((tool) => {
                  const ToolIcon = tool.icon;
                  if (card && ToolIcon) {
                    const glyph = <ToolIcon aria-hidden className="size-4" />;
                    const look =
                      "size-8 justify-center rounded-control p-0 text-[var(--text-secondary)] [&>:not(:first-child)]:hidden";
                    return tool.items?.length ? (
                      <DropdownMenuSub key={tool.key}>
                        <DropdownMenuSubTrigger
                          aria-label={tool.label}
                          title={tool.label}
                          className={look}
                        >
                          {glyph}
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent
                          layer="composer-dock"
                          className={CONTEXT_MENU_CLASS}
                        >
                          <ContextMenuGroups
                            groups={[tool.items]}
                            onPick={onPick}
                          />
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    ) : (
                      <DropdownMenuItem
                        key={tool.key}
                        aria-label={tool.label}
                        title={tool.label}
                        onSelect={() => onPick(tool)}
                        className={look}
                      >
                        {glyph}
                      </DropdownMenuItem>
                    );
                  }
                  return (
                    <DropdownMenuItem
                      key={tool.key}
                      disabled={tool.disabled}
                      title={tool.hint}
                      onSelect={() => onPick(tool)}
                      className="h-8 flex-1 justify-center gap-1.5 rounded-control px-2 py-0 text-caption"
                    >
                      {ToolIcon ? <ToolIcon aria-hidden /> : null}
                      {tool.label}
                    </DropdownMenuItem>
                  );
                })}
              </div>
            ) : null}
            {rows.map((item) => {
              const ItemIcon = item.icon;
              const body = (
                <>
                  {icons ? (
                    <span className={cn("grid size-4 shrink-0 place-items-center", !item.danger && "text-[var(--text-tertiary)]")}>
                      {ItemIcon ? <ItemIcon className="size-3.5" /> : null}
                    </span>
                  ) : null}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.hint ? (
                    <span className="shrink-0 pl-4 text-micro tabular-nums text-[var(--text-tertiary)]">
                      {item.hint}
                    </span>
                  ) : null}
                </>
              );
              if (item.items?.length)
                return (
                  <DropdownMenuSub key={item.key}>
                    <DropdownMenuSubTrigger
                      disabled={item.disabled}
                      className={ROW}
                    >
                      {body}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent
                      layer="composer-dock"
                      className={CONTEXT_MENU_CLASS}
                    >
                      <ContextMenuGroups
                        groups={[item.items]}
                        onPick={onPick}
                      />
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                );
              return (
                <DropdownMenuItem
                  key={item.key}
                  disabled={item.disabled}
                  className={cn(
                    ROW,
                    item.danger &&
                      "text-[var(--danger)] data-[highlighted]:text-[var(--danger)]",
                  )}
                  onSelect={() => onPick(item)}
                >
                  {body}
                </DropdownMenuItem>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

export type StudioMenuGroup = readonly StudioMenuItem[];

/** What was right-clicked. The selection is read before the menu takes focus. */
export type StudioMenuContext = {
  target: Element;
  x: number;
  y: number;
  selection: string;
};

export type StudioMenuProvider = (
  context: StudioMenuContext,
) => readonly StudioMenuGroup[] | null | undefined;

type ProviderRef = MutableRefObject<StudioMenuProvider>;

const StudioMenuRegistry = createContext<{
  add: (provider: ProviderRef) => () => void;
} | null>(null);

/** The latest of a value, for a menu item that runs after the render that built it. */
export function useLatest<T>(value: T): MutableRefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

/**
 * A work's own entries for the menu at the place right-clicked. Entries from
 * the innermost part come first; the studio's common ones always come last.
 */
export function useStudioContextItems(provider: StudioMenuProvider): void {
  const registry = useContext(StudioMenuRegistry);
  const latest = useLatest(provider);
  useEffect(() => registry?.add(latest), [latest, registry]);
}

const NOT_OURS =
  'input, textarea, select, .studio-pane, [role="menu"], [role="dialog"], [role="listbox"]';

/** The studio's right-click: `common` closes every menu, whatever else the place offers. */
export function useStudioContextMenu(common: StudioMenuProvider) {
  const providers = useRef(new Set<ProviderRef>());
  const latestCommon = useLatest(common);
  const pending = useRef<(() => void) | null>(null);
  const restore = useRef<(() => void) | null>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    groups: readonly StudioMenuGroup[];
  } | null>(null);

  const registry = useMemo(
    () => ({
      add: (provider: ProviderRef) => {
        providers.current.add(provider);
        return () => {
          providers.current.delete(provider);
        };
      },
    }),
    [],
  );

  const onContextMenu = useCallback(
    (event: ReactMouseEvent) => {
      // A native menu held back on purpose (Shift), and places that keep their own.
      if (
        (event.defaultPrevented && !formatBarClicks.has(event.nativeEvent)) ||
        event.shiftKey
      )
        return;
      if (!(event.target instanceof Element) || event.target.closest(NOT_OURS))
        return;
      const domSelection = window.getSelection();
      const context: StudioMenuContext = {
        target: event.target,
        x: event.clientX,
        y: event.clientY,
        selection: domSelection?.toString().trim() ?? "",
      };
      const groups: StudioMenuGroup[] = [];
      for (const provider of providers.current)
        groups.push(...(provider.current(context) ?? []));
      groups.push(...(latestCommon.current(context) ?? []));
      const visible = arrangeMenu(groups);
      if (!visible.length) return;
      event.preventDefault();
      // The menu takes focus; a verb on the text has to find it where it was.
      const focused =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const range = domSelection?.rangeCount
        ? domSelection.getRangeAt(0).cloneRange()
        : null;
      restore.current = () => {
        focused?.focus({ preventScroll: true });
        if (range && focused?.contains(range.commonAncestorContainer)) {
          const now = window.getSelection();
          now?.removeAllRanges();
          now?.addRange(range);
        }
      };
      setMenu({ x: event.clientX, y: event.clientY, groups: visible });
    },
    [latestCommon],
  );

  const element = menu
    ? createPortal(
        <DropdownMenu
          modal={false}
          open
          onOpenChange={(open) => !open && setMenu(null)}
        >
          <DropdownMenuTrigger asChild>
            <span
              aria-hidden
              style={{
                position: "fixed",
                left: menu.x,
                top: menu.y,
                width: 0,
                height: 0,
              }}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            side="bottom"
            sideOffset={2}
            className={CONTEXT_MENU_CLASS}
            layer="composer-dock"
            data-studio-context-menu=""
            onEscapeKeyDown={() => window.dispatchEvent(new Event(CONTEXT_MENU_ESCAPED))}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const run = pending.current;
              pending.current = null;
              if (!run) return;
              restore.current?.();
              run();
            }}
          >
            <ContextMenuGroups
              groups={menu.groups}
              onPick={(item) => {
                pending.current = item.onSelect;
              }}
            />
          </DropdownMenuContent>
        </DropdownMenu>,
        // The panel moves on a transform, which would carry a fixed anchor with it.
        layerRoot(),
      )
    : null;

  return { onContextMenu, element, registry };
}

export { StudioMenuRegistry };

/**
 * A menu at a point, outside any studio: a text field's right-click, the card
 * a marked word opens. `onClose` gets the item picked, if any, once focus is
 * back where it was, so a verb on the text finds it.
 */
export function FloatingMenu({
  at,
  groups,
  onClose,
  label,
  variant,
}: {
  at: { x: number; y: number };
  groups: readonly StudioMenuGroup[];
  onClose: (picked: StudioMenuItem | null) => void;
  label?: string;
  variant?: "menu" | "card";
}) {
  const picked = useRef<StudioMenuItem | null>(null);
  return createPortal(
    <DropdownMenu
      modal={false}
      open
      onOpenChange={(open) => !open && undefined}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          style={{
            position: "fixed",
            left: at.x,
            top: at.y,
            width: 0,
            height: 0,
          }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={4}
        className={CONTEXT_MENU_CLASS}
        layer="composer-dock"
        aria-label={label}
        data-studio-context-menu=""
        onEscapeKeyDown={() => onClose(null)}
        onPointerDownOutside={() => onClose(null)}
        onFocusOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <ContextMenuGroups
          groups={groups}
          variant={variant}
          onPick={(item) => {
            picked.current = item;
            onClose(item);
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>,
    layerRoot(),
  );
}

/** Runs the browser's own verb on the place the menu came from, and says if it could. */
export function editorVerb(verb: "cut" | "copy"): boolean {
  try {
    return document.execCommand(verb);
  } catch {
    return false;
  }
}

type PasteView = {
  pasteText?: (text: string) => boolean;
  pasteHTML?: (html: string) => boolean;
};

/** The clipboard's HTML, where the browser lets a page read it. */
async function clipboardHtml() {
  try {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes("text/html"))
        return await (await item.getType("text/html")).text();
    }
  } catch {
    // Reading anything but text is not allowed here: paste the text.
  }
  return "";
}

/**
 * Paste at the caret: through the editor when there is one, so its model
 * stays in step, with its formatting (a paste from Word keeps its lists);
 * elsewhere as text.
 */
export async function pasteAtCaret(place?: Element | null): Promise<boolean> {
  try {
    const view = (
      place as (Element & { editor?: { view?: PasteView } }) | null | undefined
    )?.editor?.view;
    if (view?.pasteHTML) {
      const html = await clipboardHtml();
      if (html) return view.pasteHTML(cleanOfficeHtml(html));
    }
    const text = await navigator.clipboard.readText();
    if (!text) return false;
    if (view?.pasteText) return view.pasteText(text);
    return document.execCommand("insertText", false, text);
  } catch {
    return false;
  }
}
