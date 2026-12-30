import type { ComponentType } from "react";
import type { IconName } from "@/components/icons/glyphs";
import { presentNode } from "../artifacts/presentation";
import type { KBarEntry, KBarSearchResult } from "../commands/kbar";
import { fitsNarrow, type IndexRow } from "../library-index/index-query";
import { NO_NAMES, saysWhat, type SearchNames, type Understood } from "../library-index/understand";
import { nameScore, placeScore, type FindPlace } from "./find-places";

/*
 * What Ctrl+K lists for what was typed (docs/workspace/01-map.md): places,
 * things in the Library, things to do, things in connected accounts that
 * aren't in the Library yet, and last, asking Spectra. Pure, so the box and
 * its tests agree on the order.
 */

export type Glyph = IconName | ComponentType<{ className?: string }>;

/** What a thing opens. */
export type ThingTarget =
  | { type: "work"; workId: string; region?: unknown }
  /** One of the person's works, which opens on its own page. */
  | { type: "unit"; workUnitId: string }
  | { type: "folder"; nodeId: string }
  | { type: "workspace"; workspaceId: string; nodeId?: string }
  | { type: "thread"; threadId: string; title: string };

/** A page or file in a connected account, found by its name. */
export type OutsideFind = { id: string; title: string; sourceKey: string; sourceName: string; glyph: IconName; state: "ready" | "adding" | "added"; workId?: string };

/** Something the box itself does: New document, Sync now, Move to… */
export type FindAction = { id: string; label: string; glyph: Glyph; tint?: string; words?: readonly string[]; within?: string; /** Tab or Enter asks where, in the box. */ asksWhere?: boolean };

/** `tint` is the colour the glyph is drawn in: a type's hue for artifacts. */
type RowBase = { id: string; label: string; within?: string; glyph: Glyph; tint?: string; score: number };

export type FindRow = RowBase &
  (
    | { kind: "place"; href: string }
    | { kind: "thing"; thing: ThingTarget; container: boolean }
    | { kind: "command"; entry: KBarEntry }
    | { kind: "action"; action: FindAction }
    | { kind: "outside"; outside: OutsideFind }
    | { kind: "look"; sourceKey: string }
    | { kind: "ask"; text: string }
    | { kind: "destination"; nodeId: string | null }
  );

export type FindGroup = { key: "recent" | "places" | "things" | "do" | "outside" | "ask"; title?: string; rows: FindRow[] };

export const GROUP_TITLES: Record<FindGroup["key"], string | undefined> = {
  recent: "Recent",
  places: "Go to",
  things: "In your Library",
  do: "Do",
  outside: "Not in your Library yet",
  ask: undefined,
};

const LIMITS = { places: 5, things: 7, do: 5, outside: 5, recent: 6 } as const;

/** Where a row of the index sits: the folders above it, or the Library. */
export function placeOfRow(row: IndexRow) {
  return row.parentPath?.length ? row.parentPath.join(" › ") : "Library";
}

function thingOf(row: IndexRow): { thing: ThingTarget; glyph: IconName; tint?: string; container: boolean } | null {
  const source = row.kind === "link" && row.target ? { ...row, kind: row.target.kind, sourceId: row.target.sourceId, typeKey: row.target.typeKey, nodeId: row.target.nodeId } : row;
  if (source.kind === "work" && source.sourceId) {
    const look = presentNode(source.typeKey, row.source?.title ?? row.name, row.source?.nativeFormat ?? row.target?.nativeFormat);
    return { thing: { type: "work", workId: source.sourceId }, glyph: look.glyph, tint: look.color, container: false };
  }
  if (source.kind === "folder") return { thing: { type: "folder", nodeId: source.nodeId }, glyph: "folder", container: true };
  if (source.kind === "workspace") {
    const workspaceId = row.workspace?.workspaceId ?? source.sourceId;
    return workspaceId ? { thing: { type: "workspace", workspaceId, nodeId: source.nodeId }, glyph: "school", container: true } : null;
  }
  if (source.kind === "thread" && source.sourceId) return { thing: { type: "thread", threadId: source.sourceId, title: row.name }, glyph: "conversations", container: false };
  return null;
}

/** What was asked for by kind, day or place stands with the good matches, under a name that is exactly it. */
const UNDERSTOOD_SCORE = 78;

/** A row of the device's index as a row of the box. */
export function indexRowToFind(row: IndexRow, query: string, at: number, asked?: Understood): FindRow | null {
  const thing = thingOf(row);
  if (!thing) return null;
  const name = row.name || "Untitled";
  // Understood, the index already chose: by name, or by what it is.
  const score = !query ? 50 : asked?.narrow ? Math.max(nameScore(name, query), UNDERSTOOD_SCORE) : nameScore(name, query);
  if (query && score <= 0) return null;
  return {
    id: `thing:${row.nodeId}`,
    kind: "thing",
    label: name,
    within: placeOfRow(row),
    glyph: thing.glyph,
    ...(thing.tint ? { tint: thing.tint } : {}),
    thing: thing.thing,
    container: thing.container,
    // The index answers best first; ties keep its order.
    score: score + (thing.container ? 2 : 0) - at * 0.01,
  };
}

/** A result found by meaning (an artifact's words, a chat) as a row of the box. */
function semanticToFind(result: KBarSearchResult, query: string, whereIs?: (workId: string) => IndexRow | undefined): FindRow | null {
  const own = nameScore(result.title, query);
  // Found by what is inside, not its name: below a name match, above loose ones.
  const score = Math.max(own, 44 - (result.rank ?? 0) * 1.5);
  if (result.kind === "artifact") {
    // Where it sits and how it looks come from the Library, as for every other row.
    const row = whereIs?.(result.id);
    const look = row ? presentNode(row.typeKey, row.source?.title ?? row.name, row.source?.nativeFormat) : undefined;
    return {
      id: `thing:work:${result.id}`,
      kind: "thing",
      label: row?.name || result.title,
      within: row ? placeOfRow(row) : "Library",
      glyph: look?.glyph ?? "document",
      ...(look ? { tint: look.color } : {}),
      thing: { type: "work", workId: result.id, ...(result.params.region ? { region: result.params.region } : {}) },
      container: false,
      score,
    };
  }
  if (result.kind === "thread")
    return {
      id: `thing:thread:${result.id}`,
      kind: "thing",
      label: result.title,
      within: "Conversations",
      glyph: "conversations",
      thing: { type: "thread", threadId: result.id, title: result.title },
      container: false,
      score,
    };
  return null;
}

function workToFind(work: SearchNames["works"][number], score: number): FindRow {
  return { id: `thing:unit:${work.id}`, kind: "thing", label: work.name || "Untitled", within: "Works", glyph: "work", thing: { type: "unit", workUnitId: work.id }, container: false, score: score + 1 };
}

function commandToFind(entry: KBarEntry): FindRow {
  return { id: entry.id, kind: "command", label: entry.label, ...(entry.contextLabel ? { within: entry.contextLabel } : {}), glyph: entry.command.icon as Glyph, entry, score: entry.score };
}

function actionScore(action: FindAction, query: string) {
  return Math.max(nameScore(action.label, query), ...(action.words ?? []).map((word) => nameScore(word, query) * 0.86));
}

function sameThing(row: FindRow) {
  if (row.kind !== "thing") return row.id;
  const thing = row.thing;
  return thing.type === "unit" ? `unit:${thing.workUnitId}` : thing.type === "work" ? `work:${thing.workId}` : thing.type === "thread" ? `thread:${thing.threadId}` : thing.type === "folder" ? `node:${thing.nodeId}` : `workspace:${thing.workspaceId}`;
}

export type FindInput = {
  query: string;
  /** What the query was understood to say; its things then come chosen by kind, day and place. */
  asked?: Understood;
  /** The person's works, found by name. */
  works?: SearchNames["works"];
  places: readonly FindPlace[];
  /** Commands ranked for this page (`buildKBarEntries`), page commands left out. */
  commands: readonly KBarEntry[];
  actions: readonly FindAction[];
  /** The device index's answer for the query, best first. */
  indexRows: readonly IndexRow[];
  /** What the meaning search found (artifacts by their words, chats). */
  semantic: readonly KBarSearchResult[];
  /** Recently changed things, for the empty box. */
  recent: readonly IndexRow[];
  outside: readonly OutsideFind[];
  /** Connected accounts that can't be searched from here, offered to look in. */
  looks: ReadonlyArray<{ sourceKey: string; name: string; glyph: IconName }>;
  /** The Library row of a work, for where a meaning match sits. */
  whereIs?: (workId: string) => IndexRow | undefined;
};

const QUESTION_START = /^(what|where|when|why|how|who|which|whose|can|could|should|would|do|does|did|is|are|was|will|help|explain|tell|show me|make|write|summari[sz]e|plan|teach|give)\b/i;

/**
 * A query that reads as something to ask rather than a name to find: a
 * question, a request, or a sentence. Then "Ask Spectra" comes first, so
 * Enter asks instead of opening, or flipping, whatever happened to match.
 */
export function readsAsQuestion(query: string) {
  const text = query.trim();
  if (!text) return false;
  return text.endsWith("?") || QUESTION_START.test(text) || text.split(/\s+/).length >= 5;
}

/** "physics slides from last week" has the length of a request and is a search all the same: nothing in it is left over. */
export const whollyUnderstood = (asked: Understood | undefined) => Boolean(asked && asked.parts.length > 1 && !asked.words);

/** The box's groups, in the order they are shown. */
export function findGroups(input: FindInput): FindGroup[] {
  const query = input.query.trim();
  if (!query) {
    const recent = input.recent.slice(0, LIMITS.recent).map((row, at) => indexRowToFind(row, "", at)).filter((row): row is FindRow => Boolean(row));
    const doRows = [...input.commands.map(commandToFind), ...input.actions.map((action) => actionRow(action, 60))]
      .sort((a, b) => b.score - a.score)
      .slice(0, LIMITS.do);
    const pages = input.places.filter((place) => place.kind === "page" && !place.within).map((place) => placeRow(place, 50));
    return [
      { key: "recent" as const, title: GROUP_TITLES.recent, rows: recent },
      { key: "do" as const, title: GROUP_TITLES.do, rows: doRows },
      { key: "places" as const, title: GROUP_TITLES.places, rows: pages },
    ].filter((group) => group.rows.length);
  }

  const places = input.places
    .map((place) => placeRow(place, placeScore(place, query)))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, LIMITS.places);

  const seen = new Set<string>();
  const { asked } = input;
  const narrow = asked?.narrow;
  // Found by its words, a thing still has to be the kind that was asked for, from those days and from there.
  const byMeaning = narrow
    ? input.semantic.filter((result) => {
        const row = result.kind === "artifact" ? input.whereIs?.(result.id) : undefined;
        return row !== undefined && fitsNarrow(row, narrow);
      })
    : input.semantic;
  const things = [
    ...(input.works ?? NO_NAMES.works).flatMap((work) => {
      const score = nameScore(work.name, query);
      return score > 0 ? [workToFind(work, score)] : [];
    }),
    ...input.indexRows.map((row, at) => indexRowToFind(row, query, at, asked)),
    ...byMeaning.map((result) => semanticToFind(result, query, input.whereIs)),
  ]
    .filter((row): row is FindRow => Boolean(row))
    .filter((row) => {
      const key = sameThing(row);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, LIMITS.things);

  const doRows = [
    ...input.commands.map(commandToFind).map((row) => ({ ...row, score: Math.min(row.score, 100) * 0.9 })),
    ...input.actions.map((action) => actionRow(action, actionScore(action, query))),
  ]
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, LIMITS.do);

  const ranked = [
    { key: "places" as const, title: GROUP_TITLES.places, rows: places },
    { key: "things" as const, title: narrow ? `${GROUP_TITLES.things}: ${saysWhat(asked.parts)}` : GROUP_TITLES.things, rows: things },
    { key: "do" as const, title: GROUP_TITLES.do, rows: doRows },
  ]
    .filter((group) => group.rows.length)
    .sort((a, b) => (b.rows[0]?.score ?? 0) - (a.rows[0]?.score ?? 0));

  const outside: FindRow[] = [
    ...input.outside.slice(0, LIMITS.outside).map(
      (found): FindRow => ({ id: `outside:${found.sourceKey}:${found.id}`, kind: "outside", label: found.title || "Untitled", within: found.sourceName, glyph: found.glyph, outside: found, score: 0 }),
    ),
    ...input.looks.map((look): FindRow => ({ id: `look:${look.sourceKey}`, kind: "look", label: `Look in ${look.name}`, within: "Add from there", glyph: look.glyph, sourceKey: look.sourceKey, score: 0 })),
  ];

  const ask = { key: "ask" as const, rows: [{ id: "ask", kind: "ask", label: query, glyph: "agent", text: query, score: 0 } satisfies FindRow] };
  const rest = [...ranked, ...(outside.length ? [{ key: "outside" as const, title: GROUP_TITLES.outside, rows: outside }] : [])];
  return readsAsQuestion(query) && !whollyUnderstood(asked) ? [ask, ...rest] : [...rest, ask];
}

function placeRow(place: FindPlace, score: number): FindRow {
  return { id: `place:${place.id}`, kind: "place", label: place.title, ...(place.within ? { within: place.within } : {}), glyph: place.glyph, href: place.href, score };
}

function actionRow(action: FindAction, score: number): FindRow {
  return { id: `action:${action.id}`, kind: "action", label: action.label, ...(action.within ? { within: action.within } : {}), glyph: action.glyph, ...(action.tint ? { tint: action.tint } : {}), action, score };
}

/**
 * The box narrowed to one folder or workspace: what is in it, or what in it
 * matches, and asking Spectra once something is typed.
 */
export function scopedGroups(indexRows: readonly IndexRow[], query: string, asked?: Understood): FindGroup[] {
  const term = query.trim();
  const rows = indexRows
    .map((row, at) => {
      const found = indexRowToFind(row, term, at, asked);
      // Straight inside the folder: where it is goes without saying.
      return found && !row.parentPath?.length ? { ...found, within: undefined } : found;
    })
    .filter((row): row is FindRow => Boolean(row))
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);
  return [
    ...(rows.length ? [{ key: "things" as const, title: !term ? "In here" : asked?.narrow ? `In here: ${saysWhat(asked.parts)}` : GROUP_TITLES.things, rows }] : []),
    ...(term ? [{ key: "ask" as const, rows: [{ id: "ask", kind: "ask", label: term, glyph: "agent", text: term, score: 0 } satisfies FindRow] }] : []),
  ];
}

/** The rows in the order the arrows move through them. */
export function flatRows(groups: readonly FindGroup[]): FindRow[] {
  return groups.flatMap((group) => group.rows);
}

/**
 * Where "Move to ›" can send things: the Library itself, then the folders
 * and workspaces that match, never one of the things being moved.
 */
export function destinationRows(indexRows: readonly IndexRow[], query: string, moving: ReadonlySet<string>): FindRow[] {
  const home: FindRow = { id: "destination:home", kind: "destination", label: "Library", within: "The top of your Library", glyph: "library", nodeId: null, score: query ? nameScore("Library", query) : 100 };
  const rows = indexRows
    .filter((row) => (row.kind === "folder" || row.kind === "workspace") && !moving.has(row.nodeId))
    .map((row, at): FindRow => ({
      id: `destination:${row.nodeId}`,
      kind: "destination",
      label: row.name,
      within: placeOfRow(row),
      glyph: row.kind === "folder" ? "folder" : "school",
      nodeId: row.nodeId,
      score: (query ? nameScore(row.name, query) : 50) - at * 0.01,
    }))
    .filter((row) => row.score > 0);
  return [...(home.score > 0 ? [home] : []), ...rows].sort((a, b) => b.score - a.score).slice(0, 8);
}
