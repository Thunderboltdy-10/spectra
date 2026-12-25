/**
 * What counts as a phone (SHELL.md, "On a phone"): a small screen under a
 * finger, standing up or lying down. A narrow window on a computer keeps the
 * rail until there is no room left for it. Read by the page's first script as
 * well, so it is only words.
 */
export const PHONE_QUERY =
  "(max-width: 479px), (max-width: 639px) and (pointer: coarse), (max-width: 960px) and (max-height: 480px) and (pointer: coarse)";
