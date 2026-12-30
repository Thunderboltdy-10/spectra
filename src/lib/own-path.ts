/*
 * Where a page may send somebody after signing in, connecting or opening a
 * link: a path on this site. What comes from an address is anybody's to write,
 * and an open redirect is a phishing tool.
 */

/** A path on this site. A browser reads "/\\elsewhere" and "/<tab>/elsewhere" as another site. */
export const ownPath = (to: string) => to.startsWith("/") && !to.startsWith("//") && !/[\\\t\r\n]/.test(to);

/** `redirect_url` as a path on this site, or nothing. Clerk's own links write the whole address, so one of this host counts. */
export function returnPath(value: string | undefined, host: string | null): string | undefined {
  if (!value || ownPath(value)) return value || undefined;
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  const path = `${url.pathname}${url.search}${url.hash}`;
  return host && url.host === host && ownPath(path) ? path : undefined;
}
