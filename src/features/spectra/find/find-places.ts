import type { IconName } from "@/components/icons/glyphs";
import { APP_PAGES, appPage, followHref, type AppRole, type PageManifest } from "../app-map";
import { SETTING_ROWS, SETTINGS_SECTIONS, settingHref } from "../settings/settings-sections";

/*
 * Every place Ctrl+K can open (docs/workspace/01-map.md, "Ctrl+K: find, open
 * and do"): each page and sub-page in the App Map, each section with an
 * address of its own (a settings section, a School tab, Trash), and each
 * setting, opened at its row. Generated from the App Map, so a new page is
 * findable the day it is declared. `app.navigate` opens the same list for
 * the AI, by id.
 */

export type FindPlace = {
  /** Stable: the page id, `page#section`, or `setting:<label>`. */
  id: string;
  title: string;
  /** Where it sits, shown beside it ("Settings", "Profile"). */
  within?: string;
  href: string;
  glyph: IconName;
  /** The other words it answers to. */
  words: readonly string[];
  roles: readonly AppRole[];
  kind: "page" | "section" | "setting";
};

const rolesOf = (page: PageManifest): readonly AppRole[] => (page.audience === "public" ? [] : page.audience.roles);

/** The glyph a page shows: its own in the rail, else its parent's. */
function glyphOf(page: PageManifest): IconName {
  if (page.rail) return page.rail.glyph;
  const parent = page.parent ? appPage(page.parent) : undefined;
  return parent?.rail?.glyph ?? "location";
}

function hrefOf(page: PageManifest) {
  return page.follow ? followHref(page.follow.key) : page.route;
}

/** "An artifact" and "A workspace" stand for things, not places to open by name. */
const standsForAThing = (page: PageManifest) => /^An? [a-z]/.test(page.title) || page.route.includes("[");

function buildPlaces(): FindPlace[] {
  const places: FindPlace[] = [];
  for (const page of APP_PAGES) {
    if (page.audience === "public" || standsForAThing(page)) continue;
    const parent = page.parent ? appPage(page.parent) : undefined;
    const title = page.parent ? page.title : (page.rail?.label ?? page.name ?? page.title);
    places.push({
      id: page.id,
      title,
      ...(parent ? { within: parent.title } : {}),
      href: hrefOf(page),
      glyph: glyphOf(page),
      words: [...(page.follow?.keywords ?? []), ...(page.tab ? [page.tab] : []), ...(page.aliases ?? []).map((alias) => alias.replace(/^\//, ""))],
      roles: rolesOf(page),
      kind: "page",
    });
    for (const section of page.sections ?? []) {
      const reveal = section.reveal;
      if (!reveal || reveal.kind === "panel") continue;
      const href = reveal.kind === "path" ? reveal.path : `${page.route}?${reveal.param}=${encodeURIComponent(reveal.value)}`;
      const settings = page.id === "settings" ? SETTINGS_SECTIONS.find((entry) => entry.id === section.id) : undefined;
      places.push({
        id: `${page.id}#${section.id}`,
        title: section.title,
        within: page.title,
        href,
        glyph: (settings?.icon as IconName | undefined) ?? (section.id === "trash" ? "trash" : glyphOf(page)),
        words: section.words ?? [],
        roles: rolesOf(page),
        kind: "section",
      });
    }
  }
  const settingsRoles = rolesOf(appPage("settings")!);
  for (const row of SETTING_ROWS) {
    const section = SETTINGS_SECTIONS.find((entry) => entry.id === row.section)!;
    places.push({
      id: `setting:${row.label}`,
      title: row.label,
      within: `Settings › ${section.label}`,
      href: settingHref(row.label),
      glyph: "settings",
      words: row.words ?? [],
      roles: settingsRoles,
      kind: "setting",
    });
  }
  return places;
}

export const FIND_PLACES: readonly FindPlace[] = buildPlaces();

/** The places this person can open: admin pages only for those who hold them. */
export function placesFor(person: { schoolAdmin: boolean; operator: boolean }): FindPlace[] {
  return FIND_PLACES.filter(
    (place) =>
      place.roles.includes("member") ||
      (person.schoolAdmin && place.roles.includes("school_admin")) ||
      (person.operator && place.roles.includes("superadmin")),
  );
}

export function findPlace(id: string): FindPlace | undefined {
  return FIND_PLACES.find((place) => place.id === id);
}

/* ---------- Matching ---------- */

const fold = (text: string) => text.toLocaleLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/**
 * How well a name answers what was typed, 0 when it doesn't. The whole name
 * first, then its start, then a word's start, then anywhere; every typed word
 * has to be there. Exported for tests.
 */
export function nameScore(name: string, query: string): number {
  const text = fold(name).trim();
  const needle = fold(query).trim();
  if (!needle || !text) return 0;
  if (text === needle) return 100;
  if (text.startsWith(needle)) return 82 - Math.min(12, (text.length - needle.length) / 4);
  const at = text.indexOf(needle);
  if (at > 0 && /[\s\-_.(›/]/.test(text[at - 1]!)) return 66;
  if (at > 0) return 48;
  const words = needle.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((word) => text.includes(word))) return 40;
  // Initials, for two letters or more: "cs" finds "Correct spelling".
  if (needle.length >= 2 && !needle.includes(" ")) {
    const initials = text.split(/[\s\-_.]+/).map((word) => word[0]).join("");
    if (initials.startsWith(needle)) return 34;
  }
  return 0;
}

/** Positions of the typed text in a name, to draw them bolder; empty when it matched by other words. */
export function matchedRange(name: string, query: string): [number, number] | null {
  const needle = fold(query).trim();
  if (!needle) return null;
  const at = fold(name).indexOf(needle);
  return at < 0 ? null : [at, at + needle.length];
}

/** A place's score: its name, else the words people use for it (a little lower). */
export function placeScore(place: FindPlace, query: string): number {
  const own = nameScore(place.title, query);
  const words = Math.max(0, ...place.words.map((word) => nameScore(word, query) * 0.86));
  const within = place.within ? nameScore(`${place.within} ${place.title}`, query) * 0.7 : 0;
  // Pages are where people go most; a setting needs a closer match to outrank one.
  // A page inside another sharing a top page's name ("Settings" in Connections) gives way to it.
  const weight = place.kind === "page" ? (place.within ? 1.05 : 1.06) : place.kind === "section" ? 1 : 0.92;
  return Math.max(own, words, within) * weight;
}
