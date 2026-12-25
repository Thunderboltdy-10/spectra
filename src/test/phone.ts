import { PHONE_QUERY } from "@/features/spectra/shell/phone-query";

/** Until it is undone, the test's window is a phone's: only that one question about its size is answered yes. */
export function asPhone() {
  const before = window.matchMedia;
  // A row of tabs slides the open one into view, which the test's window has no way to do.
  Element.prototype.scrollTo ??= () => {};
  window.matchMedia = ((query: string) => ({ ...before.call(window, query), matches: query === PHONE_QUERY, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as typeof window.matchMedia;
  return () => {
    window.matchMedia = before;
  };
}
