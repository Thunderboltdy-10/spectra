/** The two computers the programs outside Spectra are drawn for. */
export type Os = "mac" | "windows";

/** Where the one they picked is kept, so the page is drawn for it from the start the next time too. */
export const OS_COOKIE = "spectra-shown-on";

/** The one a page starts with: what they picked before, or a Mac on a Mac, or Windows. */
export const osFor = (picked: string | undefined, userAgent: string): Os => (picked === "mac" || picked === "windows" ? picked : /macintosh|mac os x/i.test(userAgent) && !/iphone|ipad/i.test(userAgent) ? "mac" : "windows");
