/*
 * A folder opens under something held over it (WORK.md, "Dragging and menus"),
 * so a thing can be carried down through folders without letting go. The
 * organiser on the page says how a folder opens; both of its drags ask here.
 */

export const SPRING_MS = 650;

let opener: ((nodeId: string) => void) | null = null;

/** The organiser on the page, for as long as it is there. */
export function onFolderSpring(open: (nodeId: string) => void) {
  opener = open;
  return () => {
    if (opener === open) opener = null;
  };
}

/** One drag's rests: tell it what the hand is over on every move, and stop it when the drag ends. */
export function folderSpring() {
  let over: HTMLElement | null = null;
  let timer = 0;
  let opened = false;
  const rest = (element: HTMLElement | null) => {
    if (element === over) return;
    window.clearTimeout(timer);
    over?.removeAttribute("data-spring");
    over = element;
    // The strip of places opens its own as they are held.
    const nodeId = element && !element.hasAttribute("data-dock-open") ? (element.dataset.shelfPlace ?? element.dataset.dropNode) : undefined;
    if (!element || !nodeId || nodeId === "root" || !opener) return;
    element.setAttribute("data-spring", "");
    timer = window.setTimeout(() => {
      element.removeAttribute("data-spring");
      opened = true;
      opener?.(nodeId);
    }, SPRING_MS);
  };
  return {
    rest,
    /** Whether a folder opened under this drag, so the page itself is now a place to let go. */
    opened: () => opened,
    stop: () => rest(null),
  };
}
