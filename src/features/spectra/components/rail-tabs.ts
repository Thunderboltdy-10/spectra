/*
 * The look of a tab in the row along the top of the page (the Library's, a
 * workspace's, Mail's): one place, so every row of tabs reads the same.
 */

export const RAIL_TAB_BODY =
  "flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-chip text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]";

export const RAIL_TAB_CLOSE =
  "ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-chip text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]";

export const railTabClass = (active: boolean) =>
  `group flex h-8 min-w-[120px] max-w-[220px] shrink-0 items-center gap-1.5 rounded-chip border px-2.5 text-caption font-medium transition-colors duration-[var(--motion-fast)] ${
    active
      ? "border-[color-mix(in_oklab,var(--brand-primary)_36%,var(--border-default))] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-[inset_0_2px_var(--brand-primary),0_1px_6px_rgba(27,20,12,0.06)]"
      : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
  }`;

/** The "+" at the end of the row: a bare round button, as a browser's, never a tab of its own. */
export const RAIL_ADD = "rail-tab-add";
