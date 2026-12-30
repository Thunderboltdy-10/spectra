/** Whether this browser's page was last dark: read in the page's head, so it is dark from its first frame. */
export const LAST_DARK_KEY = "spectra:dark";

export function wasDark(): boolean | null {
  try {
    const last = window.localStorage.getItem(LAST_DARK_KEY);
    return last === null ? null : last === "true";
  } catch {
    return null;
  }
}

/**
 * Where dark is allowed. The public pages (landing, sign-in, sign-up, joining,
 * legal) are drawn for light only, so they always show light; the theme the
 * person chose comes back as soon as they are in the app again.
 */
const PUBLIC_PREFIXES = ["/landing", "/sign-in", "/sign-up", "/join", "/request-access", "/legal", "/public", "/school-data"];

export function isPublicPath(pathname: string | null | undefined) {
  if (!pathname) return false;
  if (pathname === "/") return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

let held: boolean | null = null;

/** Light or dark as whoever holds this page has it, over the person's own choice: Spectra inside another app wears that app's. */
export function holdDocumentDark(dark: boolean) {
  held = dark;
  setDocumentDark(dark);
}

/** Every switch to light or dark goes through here, so a public page can hold light. */
export function setDocumentDark(asked: boolean) {
  const dark = held ?? asked;
  const root = document.documentElement;
  root.dataset.spectraDark = String(dark);
  try {
    window.localStorage.setItem(LAST_DARK_KEY, String(dark));
  } catch {
    // Storage can be off: the next page starts light and turns dark once it is up.
  }
  root.classList.toggle("dark", dark && root.dataset.spectraPublic === undefined);
}

export function setPublicDocument(isPublic: boolean) {
  const root = document.documentElement;
  if (isPublic) {
    root.dataset.spectraPublic = "";
    root.classList.remove("dark");
    root.style.colorScheme = "light";
    return;
  }
  delete root.dataset.spectraPublic;
  root.style.colorScheme = "";
  if (root.dataset.spectraDark === "true") root.classList.add("dark");
}
