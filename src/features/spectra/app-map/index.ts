import { APP_PAGES, OBJECT_MENUS } from "./pages";
import type { AppRole, ObjectMenu, ObjectMenuItem, PageManifest } from "./types";
import { CODE_AVAILABLE } from "../code/projects/available";

/*
 * What the App Map generates (07). Nothing else in Spectra keeps its own list
 * of pages, destinations or routes: the rail, the routes the AI may follow,
 * Ctrl+K's pages, the AI's app index and describe_app all read these.
 */

export { APP_PAGES, DEVELOPMENT_ROUTES, OBJECT_MENUS } from "./pages";
export type * from "./types";

const byId = new Map(APP_PAGES.map((page) => [page.id, page]));

export function appPage(id: string): PageManifest | undefined {
  return byId.get(id);
}

/** The command that opens a page from the palette and the AI. */
export function openCommandOf(page: PageManifest): string {
  return page.openCommand ?? `app.page.${page.id}`;
}

const segments = (route: string) => route.split("?")[0].split("/").filter(Boolean);

/** Whether a pathname is this route: `[param]` matches one segment, `[[...rest]]` any tail. */
export function routeMatches(route: string, pathname: string): boolean {
  const want = segments(route);
  const have = segments(pathname);
  for (let index = 0; index < want.length; index++) {
    const part = want[index];
    if (part.startsWith("[[...")) return true;
    if (index >= have.length) return false;
    if (!part.startsWith("[") && part !== have[index]) return false;
  }
  return want.length === have.length;
}

/** The member page a pathname shows (a page's own sub-paths count as the page). */
export function pageForPath(pathname: string): PageManifest | undefined {
  const members = APP_PAGES.filter((page) => page.audience !== "public");
  return (
    members.find((page) => routeMatches(page.route, pathname) && !page.route.includes("?")) ??
    members.find((page) => (page.aliases ?? []).some((alias) => routeMatches(alias, pathname))) ??
    members
      .filter((page) => !page.parent)
      .find((page) => pathname.startsWith(`${page.route}/`))
  );
}

/* ---------- The rail ---------- */

export type RailDestination = {
  key: string;
  href: string;
  label: string;
  glyph: NonNullable<PageManifest["rail"]>["glyph"];
  /** Paths that light this destination: the page, its aliases and its children. */
  routes: string[];
  exact?: boolean;
  roles: readonly AppRole[];
  /** Where it sits: the everyday pages, the tools under them, or the admin pages under their label. */
  group: "main" | "tools" | "admin";
};

const GROUP_RANK: Record<RailDestination["group"], number> = { main: 0, tools: 1, admin: 2 };

const childrenOf = (id: string) => APP_PAGES.filter((page) => page.parent === id);

function baseRoute(route: string) {
  const parts = route.split("?")[0].split("/");
  const dynamic = parts.findIndex((part) => part.startsWith("["));
  return dynamic < 0 ? parts.join("/") || "/" : parts.slice(0, dynamic).join("/");
}

export const RAIL_DESTINATIONS: readonly RailDestination[] = APP_PAGES.filter((page) => page.rail)
  .sort((a, b) => a.rail!.order - b.rail!.order)
  .map((page) => {
    const homeLike = page.id === "home";
    const roles = page.audience === "public" ? [] : page.audience.roles;
    const group: RailDestination["group"] = !roles.includes("member") ? "admin" : page.rail!.order >= 4 ? "tools" : "main";
    const own = [page.route, ...(page.aliases ?? []).filter((alias) => alias !== "/")];
    const children = childrenOf(page.id).flatMap((child) => [baseRoute(child.route), ...(child.aliases ?? [])]);
    return {
      key: page.rail!.key ?? page.id,
      href: page.route,
      label: page.rail!.label ?? page.title,
      glyph: page.rail!.glyph,
      routes: [...new Set([...own, ...children])],
      ...(homeLike ? { exact: true } : {}),
      roles,
      group,
    };
  });

/** Orders destinations by their group first, so a reorder within a group never crosses into another. */
export function byRailGroup<T extends { group: RailDestination["group"] }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => GROUP_RANK[a.group] - GROUP_RANK[b.group]);
}

/**
 * The rail in the person's own order. A page that came after they last
 * arranged it stands where it does for everyone, after the same neighbour.
 */
export function inRailOrder<T extends { key: string; group: RailDestination["group"] }>(items: readonly T[], order: readonly string[]): T[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const keys = order.filter((key) => byKey.has(key));
  if (!keys.length) return byRailGroup(items);
  items.forEach((item, index) => {
    if (!keys.includes(item.key)) keys.splice(index ? keys.indexOf(items[index - 1]!.key) + 1 : keys.length, 0, item.key);
  });
  return byRailGroup(keys.map((key) => byKey.get(key)!));
}

/** Code, under School, while it is only for development: not in the App Map, so nothing else offers it. */
const CODE: RailDestination = { key: "code", href: "/code", label: "Code", glyph: "code", routes: ["/code"], roles: ["member"], group: "main" };
const DESTINATIONS = CODE_AVAILABLE ? RAIL_DESTINATIONS.flatMap((page) => (page.key === "school" ? [page, CODE] : [page])) : RAIL_DESTINATIONS;

/** Which destination a path is part of. Threads have their own section below the destinations. */
export function activeRailDestination(pathname: string): string | null {
  return DESTINATIONS.find(({ routes, exact }) => routes.some((route) => pathname === route || (!exact && pathname.startsWith(`${route}/`))))?.key ?? null;
}

/** The rail for one person: admin pages only for those who hold them. */
export function railFor(person: { schoolAdmin: boolean; operator: boolean }): RailDestination[] {
  return DESTINATIONS.filter((destination) =>
    destination.roles.includes("member") ||
    (person.schoolAdmin && destination.roles.includes("school_admin")) ||
    (person.operator && destination.roles.includes("superadmin")),
  );
}

/* ---------- Sub-pages ---------- */

export type SubPage = { id: string; label: string; href: string };

/**
 * The tabs under a page's title (01, "The shell"): its own sub-pages, or its
 * parent's when it is one of them. Each is an address, so Back and the AI can
 * name it.
 */
export function subPagesOf(id: string): SubPage[] {
  const page = appPage(id);
  const owner = page?.subPages ? page : page?.parent ? appPage(page.parent) : undefined;
  return (owner?.subPages ?? []).flatMap((subId) => {
    const sub = appPage(subId);
    return sub ? [{ id: sub.id, label: sub.tab ?? sub.title, href: sub.route }] : [];
  });
}

/** A settings section's address: `/settings/appearance`. */
export function settingsHref(section?: string): string {
  return section ? `/settings/${encodeURIComponent(section)}` : "/settings";
}

/* ---------- Where the AI may go ---------- */

const followPages = APP_PAGES.filter((page) => page.follow);

/** The destinations `open_in_spectra` and Follow can show, in map order. */
export const FOLLOW_KEYS: readonly string[] = followPages.map((page) => page.follow!.key);

export function followPage(key: string): PageManifest | undefined {
  return followPages.find((page) => page.follow!.key === key);
}

/** Where a command is placed: the first page that places it, and how. */
export function placedAction(command: string): { page: PageManifest; action: NonNullable<PageManifest["actions"]>[number] } | undefined {
  for (const page of APP_PAGES) {
    const action = page.actions?.find((entry) => entry.command === command);
    if (action) return { page, action };
  }
  return undefined;
}

const segment = (value: string) => encodeURIComponent(value);

/** The address for a destination and, when it takes one, a target. */
export function followHref(key: string, target?: string): string {
  const page = followPage(key);
  if (!page) return "/library";
  const follow = page.follow!;
  const base = follow.href ?? baseRoute(page.route);
  if (!target || !follow.target) return base;
  if (follow.target === "path") {
    // A page with named sub-pages opens only those; anything else opens the page.
    if (page.subPages) {
      const sub = subPagesOf(page.id).find((entry) => entry.id === `${page.id}.${target}` || entry.href.endsWith(`/${target}`));
      return sub?.href ?? base;
    }
    return `${baseRoute(page.route)}/${segment(target)}`;
  }
  if ("flag" in follow.target) return target === follow.target.flag ? `${base}?${follow.target.flag}=1` : base;
  return `${follow.target.at ?? baseRoute(page.route)}?${follow.target.query}=${segment(target)}`;
}

export type FollowCommand = {
  id: `navigation.open_${string}`;
  key: string;
  title: string;
  description: string;
  keywords: readonly string[];
  ui: readonly `app.${string}`[];
  example: Record<string, string>;
};

const TARGET_HINT = (page: PageManifest) => {
  const target = page.follow!.target;
  if (!target) return "";
  if (target === "path") return " targetId: its id.";
  if ("flag" in target) return ` targetId "${target.flag}" opens it ready to ${target.flag}.`;
  return ` targetId: the ${target.query === "section" ? "section" : "id"} to show.`;
};

/**
 * The open commands of a destination's sub-pages that the AI has no follow of
 * their own for (Profile › Account): opening them is opening the destination.
 */
function subPageOpens(page: PageManifest): `app.${string}`[] {
  return palettePages()
    .filter((sub) => !sub.follow && sub.parent === page.id && openCommandOf(sub).startsWith("app.page."))
    .map((sub) => openCommandOf(sub) as `app.${string}`);
}

/** The catalog's `navigation.open_*` actions: one per destination the AI may open. */
export const FOLLOW_COMMANDS: readonly FollowCommand[] = followPages.map((page) => {
  const follow = page.follow!;
  const label = /^An? /.test(page.title) ? page.title.replace(/^A/, "a") : page.title;
  const open = openCommandOf(page);
  return {
    id: `navigation.open_${follow.key === "artifact" ? "work" : follow.key}`,
    key: follow.key,
    title: `Open ${label}`,
    description: `${page.aiPurpose}${TARGET_HINT(page)}`,
    keywords: [...(follow.keywords ?? []), "go to"],
    ui: [...(open.startsWith("app.") ? [open as `app.${string}`] : []), ...subPageOpens(page), ...(follow.ui ?? [])],
    example: follow.example ? { targetId: follow.example } : ({} as Record<string, string>),
  };
});

/** The destination a pathname is part of, for choreography's surfaces. */
export function followKeyForPath(pathname: string): string | null {
  let page = pageForPath(pathname);
  while (page && !page.follow && page.parent) page = appPage(page.parent);
  return page?.follow?.key ?? null;
}

/* ---------- Ctrl+K and the palette ---------- */

/** Pages a person can open by name: every member page with its own open command. */
export function palettePages(): PageManifest[] {
  const seen = new Set<string>();
  return APP_PAGES.filter((page) => {
    if (page.audience === "public" || page.route.includes("[")) return false;
    const command = openCommandOf(page);
    if (seen.has(command)) return false;
    seen.add(command);
    return true;
  });
}

export type PageCommand = { id: `app.page.${string}`; page: PageManifest; name: string; title: string; description: string; keywords: readonly string[]; route: string };

/** The `app.page.*` commands: one per member page that opens by name. */
export const PAGE_COMMANDS: readonly PageCommand[] = palettePages()
  .filter((page) => openCommandOf(page).startsWith("app.page.") && page.audience !== "public" && page.audience.roles.includes("member"))
  .map((page) => {
    const name = page.name ?? page.rail?.label ?? page.title;
    return {
      id: openCommandOf(page) as `app.page.${string}`,
      page,
      name,
      title: `Open ${name}`,
      description: page.purpose,
      keywords: [page.id, ...(page.follow?.keywords ?? [])],
      /** The choreography surface the command lands on. */
      route: page.id === "home" ? "conversation-route" : `${page.follow?.key ?? page.id}-route`,
    };
  });

/* ---------- The AI's view of the map ---------- */

export type AppIndexPerson = { schoolAdmin: boolean; operator: boolean; hasSchool: boolean; desktop: boolean; flags?: readonly string[] };

/** A member of a school without Spectra for desktop: what a run assumes when it knows nothing more. */
export const DEFAULT_APP_PERSON: AppIndexPerson = { schoolAdmin: false, operator: false, hasSchool: true, desktop: false };

/** Whether this person can use a page: the AI's index lists only what they can. */
export function canUse(page: PageManifest, person: AppIndexPerson): boolean {
  if (page.audience === "public") return false;
  const { roles, abilities = [], flags = [] } = page.audience;
  const role = roles.includes("member") || (person.schoolAdmin && roles.includes("school_admin")) || (person.operator && roles.includes("superadmin"));
  if (!role) return false;
  if (abilities.includes("school") && !person.hasSchool) return false;
  return flags.every((flag) => person.flags?.includes(flag));
}

/** Pages this person can't use yet only for want of an ability, with what they need. */
function needs(page: PageManifest, person: AppIndexPerson): string | null {
  if (page.audience === "public") return null;
  if ((page.audience.abilities ?? []).includes("desktop") && !person.desktop) return "needs Spectra for desktop";
  return null;
}

const DAY_MS = 86_400_000;

/**
 * The compact index every run gets (07, "How the AI knows the app"): each page
 * with its purpose, what is new in the last 14 days, and the pages this person
 * can't use yet with what they need.
 */
export function appIndex(person: AppIndexPerson, now = Date.now(), releasedAt: (release: string) => number | null = () => null): string {
  const lines: string[] = [];
  for (const page of APP_PAGES) {
    if (page.audience === "public") continue;
    const usable = canUse(page, person);
    const missing = needs(page, person);
    if (!usable && !missing) continue;
    const where = page.follow ? ` (open_in_spectra ${page.follow.key})` : "";
    lines.push(`- ${page.id}: ${page.title}. ${page.aiPurpose}${where}${missing ? ` [${missing}]` : ""}`);
  }
  const fresh = APP_PAGES.flatMap((page) => {
    const change = page.changed ?? page.since;
    const at = releasedAt(change.release);
    return at !== null && now - at < 14 * DAY_MS && canUse(page, person) ? [`- ${page.title}: ${change.note}`] : [];
  });
  return [
    "Spectra's pages (describe_app gives any page's sections, actions and menus):",
    ...lines,
    ...(fresh.length ? ["New in the last 14 days:", ...fresh] : []),
  ].join("\n");
}

/** describe_app: a page, a section (`page#section`), an object type or an action. */
export function describeApp(query: string, person: AppIndexPerson) {
  const [pageId, sectionId] = query.split("#");
  const page = appPage(pageId);
  if (page && canUse(page, person)) {
    const sections = (page.sections ?? []).filter((section) => !sectionId || section.id === sectionId);
    return {
      kind: "page" as const,
      id: page.id,
      title: page.title,
      purpose: page.aiPurpose,
      address: page.follow ? { open_in_spectra: page.follow.key } : undefined,
      sections: sections.map((section) => ({
        id: section.id,
        title: section.title,
        purpose: section.purpose,
        ...(section.reveal ? { reveal: section.reveal } : {}),
        actions: (page.actions ?? []).filter((action) => action.section === section.id).map((action) => action.command),
      })),
      actions: (page.actions ?? []).map((action) => ({ command: action.command, placement: action.placement, section: action.section, words: action.words })),
      objects: (page.objects ?? []).map((type) => OBJECT_MENUS.find((menu) => menu.type === type)).filter(Boolean),
      notes: page.aiNotes ?? [],
    };
  }
  const menu = OBJECT_MENUS.find((entry) => entry.type === query);
  if (menu) return { kind: "object" as const, ...menu };
  const placed = APP_PAGES.filter((entry) => canUse(entry, person)).flatMap((entry) =>
    (entry.actions ?? []).filter((action) => action.command === query).map((action) => ({ page: entry.id, ...action })),
  );
  if (placed.length) return { kind: "action" as const, command: query, placements: placed };
  return null;
}

/* ---------- Object menus ---------- */

export function objectMenu(type: string): ObjectMenu | undefined {
  return OBJECT_MENUS.find((menu) => menu.type === type);
}

/**
 * A type's menu as the page can show it right now: the items the page bound
 * (an item it can't do here is left out, never disabled), in the map's order,
 * split into the map's groups with empty groups dropped.
 */
export function menuBlocks<T>(type: string, bind: (item: ObjectMenuItem) => T | null | undefined): { item: ObjectMenuItem; bound: T }[][] {
  const blocks = new Map<number, { item: ObjectMenuItem; bound: T }[]>();
  for (const item of objectMenu(type)?.items ?? []) {
    const bound = bind(item);
    if (bound === null || bound === undefined) continue;
    const group = item.group ?? 0;
    blocks.set(group, [...(blocks.get(group) ?? []), { item, bound }]);
  }
  return [...blocks.entries()].sort(([a], [b]) => a - b).map(([, entries]) => entries);
}

/* ---------- Placements, for the performer ---------- */

/** Where a command sits on a page, when it sits on one. */
export function placementsOf(command: string) {
  return APP_PAGES.flatMap((page) =>
    (page.actions ?? [])
      .filter((action) => action.command === command && action.placement !== "palette" && action.placement !== "ai")
      .map((action) => ({ page, action, section: page.sections?.find((section) => section.id === action.section) })),
  );
}
