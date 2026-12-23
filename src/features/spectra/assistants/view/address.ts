/*
 * Spectra's own address, kept in memory. Inside an assistant the page's real
 * address belongs to the host, so the app reads and writes this one instead:
 * the build points `window.location` and `window.history` here.
 *
 * As in Next.js, `pushState` moves the address and leaves the page mounted;
 * only the router (`go`) and Back change which page is drawn.
 */

type Entry = { href: string; route: string; state: unknown };

const root = document.getElementById("root");
export const SPECTRA_ADDRESS = new URL(root?.dataset.spectra || "https://www.spectra.ink").origin;

/** Pages drawn in here. Anything else of Spectra's opens in the browser. */
const HELD = /^\/(?:home|library|workspace|calendar|mail|school|connections|devices|settings|profile|analytics|managebac|assignments|shared|agents)(?:\/|$)/;

let entries: Entry[] = [{ href: "/home", route: "/home", state: null }];
let at = 0;
let outside: (url: string) => void = () => undefined;
const listeners = new Set<() => void>();

const now = () => entries[at]!;
const parsed = () => new URL(now().href, SPECTRA_ADDRESS);
const tell = () => listeners.forEach((listener) => listener());
const relative = (url: URL) => `${url.pathname}${url.search}${url.hash}`;

export const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const pathNow = () => parsed().pathname;
export const searchNow = () => parsed().search;
/** The page to draw, with the parameters it was opened with. */
export const routeNow = () => now().route;
export const setOutside = (open: (url: string) => void) => {
  outside = open;
};

/** Where an address leads: a page held here, or somewhere for the browser. */
export function destination(href: string | URL) {
  const url = new URL(href, parsed());
  return { url, held: url.origin === SPECTRA_ADDRESS && (url.pathname === "/" || HELD.test(url.pathname)) };
}

export function go(href: string | URL, { replace = false }: { replace?: boolean } = {}) {
  const { url, held } = destination(href);
  if (!held) return outside(url.href);
  const next = url.pathname === "/" ? "/home" : relative(url);
  const current = parsed();
  if (url.hash && url.pathname === current.pathname && url.search === current.search) {
    document.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView();
    entries[at] = { ...now(), href: next };
    return tell();
  }
  if (next === now().href) replace = true;
  write({ href: next, route: next, state: null }, replace);
}

function write(entry: Entry, replace: boolean) {
  entries = replace ? entries.with(at, entry) : [...entries.slice(0, at + 1), entry].slice(-200);
  at = replace ? at : entries.length - 1;
  tell();
}

/** The page alone, as when the panel opens at a place: nothing behind it to go back to. */
export function startAt(href: string) {
  entries = [{ href, route: href, state: null }];
  at = 0;
  tell();
}

function step(delta: number) {
  // A browser moves through its history after the call returns, never inside it.
  setTimeout(() => {
    const to = at + delta;
    if (!delta || !entries[to]) return;
    at = to;
    tell();
    window.dispatchEvent(new PopStateEvent("popstate", { state: now().state }));
  });
}

function record(replace: boolean) {
  return (state: unknown, _unused: string, href?: string | URL | null) => {
    const url = href == null ? parsed() : new URL(href, parsed());
    if (url.origin !== SPECTRA_ADDRESS) throw new DOMException("That address is not Spectra's.", "SecurityError");
    write({ href: relative(url), route: now().route, state }, replace);
  };
}

export const history = {
  get length() {
    return entries.length;
  },
  get state() {
    return now().state;
  },
  scrollRestoration: "auto" as ScrollRestoration,
  pushState: record(false),
  replaceState: record(true),
  back: () => step(-1),
  forward: () => step(1),
  go: (delta = 0) => step(delta),
};

let reload: () => void = () => undefined;
export const setReload = (run: () => void) => {
  reload = run;
};

const part = (name: "protocol" | "host" | "hostname" | "port" | "pathname" | "search" | "origin") => ({ get: () => parsed()[name] });
export const location = Object.defineProperties(
  {
    assign: (href: string | URL) => go(href),
    replace: (href: string | URL) => go(href, { replace: true }),
    reload: () => reload(),
    toString: () => parsed().href,
  },
  {
    href: { get: () => parsed().href, set: (href: string) => go(href) },
    hash: { get: () => parsed().hash, set: (hash: string) => go(hash.startsWith("#") ? hash : `#${hash}`) },
    protocol: part("protocol"),
    host: part("host"),
    hostname: part("hostname"),
    port: part("port"),
    pathname: part("pathname"),
    search: part("search"),
    origin: part("origin"),
  },
) as unknown as Location;
