import type { KeyboardEvent as ReactKeyboardEvent } from "react";

/* One list of choices in the menu's panels: how a row looks, and the keys. */

export const panelRow =
  "flex h-9 w-full min-w-0 items-center gap-2 rounded-control px-2.5 text-left text-caption outline-none transition-colors hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring-color)]";

/** The arrow keys move through one list of choices, and turn to the tab they reach. */
export function moveThrough(event: ReactKeyboardEvent<HTMLElement>) {
  const back = event.key === "ArrowUp" || event.key === "ArrowLeft";
  if (!back && event.key !== "ArrowDown" && event.key !== "ArrowRight") return;
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"],[role="tab"]')];
  const at = all.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  event.preventDefault();
  const next = all[(at + (back ? -1 : 1) + all.length) % all.length];
  next?.focus();
  if (next?.getAttribute("role") === "tab") next.click();
}
