import { subjectOfCode } from "./class-identity";
import { motifOfName } from "./workspace-motifs";

/*
 * Where something new belongs among the places a person already has
 * (docs/workspace/02-sync.md, "Before you add";
 * docs/product/PROPOSALS.md). Its own words first, which costs nothing and is
 * right most of the time; else the company it would keep: where the things
 * closest in meaning already are. Neither certain, it is left to the person.
 * No model writes anything here.
 */

export type Shelf = { nodeId: string; name: string; /** A workspace outranks a folder of the same subject. */ workspace: boolean; /** Kept in step with a computer or an account: what syncs by itself is never put in it by a guess. */ synced?: true };

const words = (text: string) => text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const stems = (text: string) => new Set(words(`${subjectOfCode(text) ?? ""} ${text}`).filter((word) => word.length > 3).map((word) => word.slice(0, 5)));
/** What says the kind of a thing and not what it is about. */
const PLAIN = new Set(["notes", "essay", "draft", "final", "homew", "works", "sheet", "docum", "prese", "slide", "folde", "files", "schoo", "class", "year", "copy", "untit", "apunt", "traba", "tarea", "deber"]);

/**
 * The place whose own words the thing's name (or the folders it comes from)
 * says. Two places as good as each other settle nothing.
 */
export function shelfByWords(item: { name: string; path?: string }, shelves: readonly Shelf[]): Shelf | null {
  // Its own name, then the folders it is in at the source, nearest first.
  const said = [item.name.replace(/\.[a-z0-9]{2,5}$/i, ""), ...(item.path ?? "").split("/").filter(Boolean).reverse()];
  for (const text of said) {
    const own = stems(text);
    const motif = motifOfName(text);
    const scored = shelves
      .map((shelf) => {
        const shared = [...stems(shelf.name)].filter((stem) => own.has(stem) && !PLAIN.has(stem)).length;
        const subject = motif !== null && motifOfName(shelf.name) === motif;
        // Languages and literature share one engraving and many places: only the same word tells them apart.
        const alike = subject && (motif !== "language" || shared > 0);
        return { shelf, score: (alike ? 2 : 0) + shared * 2 + (shelf.workspace ? 0.5 : 0), matched: alike || shared > 0 };
      })
      .filter((entry) => entry.matched)
      .sort((a, b) => b.score - a.score);
    if (scored[0] && scored[0].score > (scored[1]?.score ?? 0)) return scored[0].shelf;
    if (scored[0]) return null;
  }
  return null;
}

/** Something close in meaning that has a place: the places it is in, nearest first. */
export type Neighbour = { title: string; similarity: number; places: ReadonlyArray<{ nodeId: string; name: string; synced?: true }> };

/** How close a neighbour has to be to count, and how close one alone has to be. */
export const NEAR = 0.34;
const NEAR_ALONE = 0.52;
/** How much of the company has to agree on one place. */
const AGREED = 0.6;

/** The deepest place most of the nearest things share, and the one that says it best. */
export function shelfByCompany(neighbours: readonly Neighbour[]): { nodeId: string; name: string; like: string } | null {
  const near = neighbours.filter((entry) => entry.similarity >= NEAR && entry.places.length).sort((a, b) => b.similarity - a.similarity).slice(0, 8);
  if (!near.length || (near.length === 1 && near[0]!.similarity < NEAR_ALONE)) return null;
  // The closest count for most: a near miss among five should not outvote two clear ones.
  const weight = (entry: Neighbour) => (entry.similarity - NEAR + 0.05) ** 1.5;
  const total = near.reduce((sum, entry) => sum + weight(entry), 0);
  const votes = new Map<string, { name: string; weight: number; count: number; depth: number; like: string }>();
  for (const entry of near)
    entry.places.forEach((place, index) => {
      const vote = votes.get(place.nodeId) ?? { name: place.name, weight: 0, count: 0, depth: entry.places.length - index, like: entry.title };
      vote.weight += weight(entry);
      vote.count += 1;
      votes.set(place.nodeId, vote);
    });
  const agreed = [...votes.entries()].filter(([, vote]) => vote.weight / total >= AGREED && (vote.count > 1 || near.length === 1));
  const [best] = agreed.sort(([, a], [, b]) => b.depth - a.depth || b.weight - a.weight);
  return best ? { nodeId: best[0], name: best[1].name, like: best[1].like } : null;
}
