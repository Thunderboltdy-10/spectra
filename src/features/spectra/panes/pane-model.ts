import type { IconName } from "@/components/icons";
import { appPage, pageForPath } from "../app-map";
import { HOME_PATH } from "../chat/home-routes";

/*
 * Main and Side, each with a row of tabs (docs/workspace/01-map.md, "Panes and
 * tabs"). Pure: the store, the rows and the drags all go through these.
 *
 * A Main tab holds an address and follows it, as a browser tab does: going
 * somewhere changes what the tab in front shows, unless another tab already
 * shows that place, in which case that tab comes to the front instead. A Side
 * tab holds a thread, an artifact or one of the pages that can sit beside.
 */

export type PaneName = "main" | "side";
export type TabKind = "page" | "artifact" | "thread";

export type PaneTab = {
  id: string;
  kind: TabKind;
  /** What it is: a page's root ("/library"), an artifact or a thread id, or a Side page's key. */
  ref: string;
  /** Where Main shows it. */
  href: string;
  title: string;
  glyph: IconName;
  /** The page an artifact beside is open on, where a page keeps its own (`pageBeside`). */
  page?: string;
};

export type Panes = {
  main: PaneTab[];
  mainActive: string | null;
  side: PaneTab[];
  sideActive: string | null;
  /** What each page has in front beside it (null: put down). `EVERYWHERE` is the thread that goes along with the person. */
  fronts?: Record<string, string | null>;
};

/** Where the front that isn't one page's own is kept. */
export const EVERYWHERE = "*";

/** What a drag carries: anything that can become a tab. */
export type TabSeed = Omit<PaneTab, "id">;

export const EMPTY_PANES: Panes = { main: [], mainActive: null, side: [], sideActive: null };
export const MAIN_TAB_LIMIT = 12;
/** How many one page keeps beside it, and how many every page together. */
export const SIDE_TAB_LIMIT = 8;
const SIDE_TAB_TOTAL = 40;

let counter = 0;
export function tabId() {
  counter += 1;
  return `t${Date.now().toString(36)}${counter.toString(36)}`;
}

export const sameThing = (a: Pick<PaneTab, "kind" | "ref" | "page">, b: Pick<PaneTab, "kind" | "ref" | "page">) =>
  a.kind === b.kind && a.ref === b.ref && (a.page ?? "") === (b.page ?? "");

/**
 * What stands beside a page, in the row's order. The Library and Home
 * keep their own artifacts; the other pages share theirs. A thread
 * goes along with the person, except to Home, where it is the page itself.
 */
export const tabsBeside = (side: readonly PaneTab[], page?: string) =>
  side.filter((tab) => (tab.kind === "thread" ? !page?.startsWith("home") : (tab.page ?? "") === (page ?? "")));

/** The tab in front beside a page, if one of its own is. */
export const frontBeside = (panes: Pick<Panes, "side" | "sideActive">, page?: string): PaneTab | null =>
  tabsBeside(panes.side, page).find((tab) => tab.id === panes.sideActive) ?? null;

/** What a page has in front beside it, as it was left: a thread taken along, its own artifact, or nothing. */
export function frontKept(panes: Pick<Panes, "side" | "fronts">, page?: string): string | null {
  const own = panes.fronts?.[page ?? ""];
  const id = own === undefined ? panes.fronts?.[EVERYWHERE] : own;
  return id && tabsBeside(panes.side, page).some((tab) => tab.id === id) ? id : null;
}

/** The same panes with this front remembered. A thread brought forward comes along to every page. */
export function rememberFront<P extends Panes>(panes: P, page?: string): P {
  const front = panes.side.find((tab) => tab.id === panes.sideActive);
  if (front?.kind === "thread") return { ...panes, fronts: { [EVERYWHERE]: front.id } };
  const key = front?.page ?? (front ? "" : page ?? "");
  const there = new Set(panes.side.map((tab) => tab.id));
  // A tab that is gone is nobody's front any more: its page rests.
  const fronts = Object.fromEntries(Object.entries(panes.fronts ?? {}).map(([at, id]) => [at, id && there.has(id) ? id : null]));
  return { ...panes, fronts: { ...fronts, [key]: front?.id ?? null } };
}

/** The one that comes forward when a tab leaves: the one after it, else the one before. */
export function nextBeside(tabs: readonly PaneTab[], id: string): PaneTab | null {
  const index = tabs.findIndex((tab) => tab.id === id);
  return tabs[index + 1] ?? tabs[index - 1] ?? null;
}

/** Whether it has its own name yet. An address gives an artifact or a thread none. */
export const isNamed = ({ kind, title }: Pick<PaneTab, "kind" | "title">) => kind === "page" || (title !== "Artifact" && title !== "Thread");

/** The tab an address makes in Main. Titles of artifacts and threads arrive later (`retitle`). */
export function seedForAddress(href: string): TabSeed {
  const url = new URL(href, "http://spectra.local");
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const threadId = path === HOME_PATH || path === "/chat" ? url.searchParams.get("threadId") : null;
  if (threadId) return { kind: "thread", ref: threadId, href: `${url.pathname}${url.search}`, title: "Thread", glyph: "conversations" };
  const work = /^\/library\/([^/]+)$/.exec(path);
  if (work) {
    const id = decodeURIComponent(work[1]!);
    return { kind: "artifact", ref: id, href: `${url.pathname}${url.search}`, title: "Artifact", glyph: "document" };
  }
  // A sub-page is its page's tab: moving between Connections' tabs stays in one tab.
  let page = pageForPath(path);
  for (let depth = 0; page?.parent && depth < 4; depth += 1) page = appPage(page.parent) ?? page;
  const route = page?.route.split("?")[0];
  return {
    kind: "page",
    ref: route && !route.includes("[") ? route : `/${path.split("/")[1] ?? ""}`,
    href: `${url.pathname}${url.search}`,
    title: page?.title ?? "Spectra",
    glyph: page?.rail?.glyph ?? "home",
  };
}

const at = (tabs: PaneTab[], id: string | null) => (id ? tabs.findIndex((tab) => tab.id === id) : -1);

function insert(tabs: PaneTab[], tab: PaneTab, index?: number) {
  const next = tabs.filter((entry) => entry.id !== tab.id);
  next.splice(index === undefined ? next.length : Math.max(0, Math.min(index, next.length)), 0, tab);
  return next;
}

/** The neighbour that comes forward when a tab leaves: the one after it, else the one before. */
function neighbour(tabs: PaneTab[], id: string) {
  const index = at(tabs, id);
  return tabs[index + 1]?.id ?? tabs[index - 1]?.id ?? null;
}

/**
 * The address changed. The tab in front now shows it, unless another Main tab
 * already holds that place: then that one comes forward and keeps its own
 * tab's history.
 */
export function follow(panes: Panes, href: string, seed: TabSeed = seedForAddress(href)): Panes {
  const holder = panes.main.find((tab) => sameThing(tab, seed));
  if (holder) {
    const main = panes.main.map((tab) => (tab.id === holder.id ? { ...tab, href: seed.href } : tab));
    return { ...panes, main, mainActive: holder.id };
  }
  const active = panes.main.find((tab) => tab.id === panes.mainActive);
  if (!active) return openTab(panes, "main", seed).panes;
  const main = panes.main.map((tab) => (tab.id === active.id ? { ...seed, id: tab.id } : tab));
  return { ...panes, main };
}

/** Opens something as a tab of a pane, at `index` (the end by default). Something already open there comes forward. */
export function openTab(panes: Panes, pane: PaneName, seed: TabSeed | PaneTab, index?: number): { panes: Panes; tab: PaneTab } {
  const tabs = panes[pane];
  const held = tabs.find((tab) => sameThing(tab, seed));
  // A tab moving across from the other pane keeps its id.
  const tab = held ? { ...held, ...seed, ...(!isNamed(seed) ? { title: held.title, glyph: held.glyph } : {}), id: held.id } : { ...seed, id: "id" in seed ? seed.id : tabId() };
  let next = insert(tabs, tab, held && index === undefined ? at(tabs, held.id) : index);
  // Too many: the oldest that isn't the new one goes.
  const trim = (limit: number, counts: (entry: PaneTab) => boolean) => {
    while (next.filter(counts).length > limit) {
      const oldest = next.find((entry) => counts(entry) && entry.id !== tab.id)!;
      next = next.filter((entry) => entry !== oldest);
    }
  };
  if (pane === "main") trim(MAIN_TAB_LIMIT, () => true);
  else {
    trim(SIDE_TAB_LIMIT, (entry) => (entry.page ?? "") === (tab.page ?? "") && (entry.kind === "thread") === (tab.kind === "thread"));
    trim(SIDE_TAB_TOTAL, () => true);
  }
  return pane === "main" ? { panes: { ...panes, main: next, mainActive: tab.id }, tab } : { panes: { ...panes, side: next, sideActive: tab.id }, tab };
}

/** Closes a tab; its neighbour comes forward. Returns the tab now in front of that pane. */
export function closeTab(panes: Panes, pane: PaneName, id: string): { panes: Panes; front: PaneTab | null } {
  const tabs = panes[pane];
  if (at(tabs, id) < 0) return { panes, front: tabs.find((tab) => tab.id === (pane === "main" ? panes.mainActive : panes.sideActive)) ?? null };
  const activeKey = pane === "main" ? "mainActive" : "sideActive";
  const nextActive = panes[activeKey] === id ? neighbour(tabs, id) : panes[activeKey];
  const rest = tabs.filter((tab) => tab.id !== id);
  return { panes: { ...panes, [pane]: rest, [activeKey]: nextActive }, front: rest.find((tab) => tab.id === nextActive) ?? null };
}

/** Moves a tab within its row, or across to the other pane at `index`. */
export function moveTab(panes: Panes, id: string, to: PaneName, index?: number): Panes {
  const from: PaneName = at(panes.main, id) >= 0 ? "main" : "side";
  const tab = panes[from].find((entry) => entry.id === id);
  if (!tab) return panes;
  if (from === to) return { ...panes, [to]: insert(panes[to], tab, index) };
  const closed = closeTab(panes, from, id).panes;
  return openTab(closed, to, tab, index).panes;
}

/** Ctrl+Tab and Ctrl+Shift+Tab: the next or previous tab of a pane, round the ends. */
export function cycle(panes: Panes, pane: PaneName, step: 1 | -1, page?: string): PaneTab | null {
  const tabs = pane === "side" ? tabsBeside(panes.side, page) : panes.main;
  if (!tabs.length) return null;
  const index = at(tabs, pane === "main" ? panes.mainActive : panes.sideActive);
  return tabs[(Math.max(0, index) + step + tabs.length) % tabs.length] ?? null;
}

/** Names a tab once its artifact or thread is known. */
export function retitle(panes: Panes, kind: TabKind, ref: string, title: string, glyph?: IconName): Panes {
  const name = (tabs: PaneTab[]) =>
    tabs.some((tab) => tab.kind === kind && tab.ref === ref && (tab.title !== title || (glyph && tab.glyph !== glyph)))
      ? tabs.map((tab) => (tab.kind === kind && tab.ref === ref ? { ...tab, title, glyph: glyph ?? tab.glyph } : tab))
      : tabs;
  const main = name(panes.main);
  const side = name(panes.side);
  return main === panes.main && side === panes.side ? panes : { ...panes, main, side };
}

/** Tabs kept on this device, checked before use: anything malformed is dropped. */
export function readPanes(raw: unknown): Panes {
  if (!raw || typeof raw !== "object") return EMPTY_PANES;
  const value = raw as Partial<Panes>;
  const valid = (tab: unknown): tab is PaneTab => {
    const t = tab as PaneTab;
    return Boolean(t) && typeof t.id === "string" && typeof t.ref === "string" && typeof t.href === "string" && typeof t.title === "string" && typeof t.glyph === "string" && ["page", "artifact", "thread"].includes(t.kind) && t.href.startsWith("/");
  };
  const main = Array.isArray(value.main) ? value.main.filter(valid).slice(-MAIN_TAB_LIMIT) : [];
  const side = Array.isArray(value.side) ? value.side.filter(valid).filter((tab) => tab.kind !== "page" || tab.ref.startsWith("side:")).slice(-SIDE_TAB_TOTAL) : [];
  const held = (tabs: PaneTab[], id: unknown) => (typeof id === "string" && tabs.some((tab) => tab.id === id) ? id : null);
  const fronts = value.fronts && typeof value.fronts === "object"
    ? Object.fromEntries(Object.entries(value.fronts).slice(0, 40).map(([page, id]) => [page, held(side, id)]))
    : undefined;
  // Main always has one in front; beside, nothing in front means it was closed.
  return { main, mainActive: held(main, value.mainActive) ?? main.at(-1)?.id ?? null, side, sideActive: held(side, value.sideActive), ...(fronts ? { fronts } : {}) };
}
