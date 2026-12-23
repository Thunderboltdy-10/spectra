/* What the editors' floating bar and the right-click menu tell each other, apart from the editor itself. */

/** Sent on the window when Escape closes a right-click menu. */
export const CONTEXT_MENU_ESCAPED = "spectra:context-menu-escaped";

/** A right-click the floating bar answered, which the studio's own menu still may. */
export const formatBarClicks = new WeakSet<Event>();
