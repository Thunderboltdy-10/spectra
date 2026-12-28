import { WORKSPACE_MOTIFS, motifOfName, type WorkspaceMotifKey } from "./workspace-motifs";
import { subjectOfCode } from "./class-identity";

/*
 * Rules for proposals that need no database (docs/product/PROPOSALS.md).
 */

export const MAX_PLACES = 8;
export const MAX_MOVES = 60;
export const MAX_RENAMES = 12;
/** Works on one card: a first look through someone's things finds several. */
export const MAX_WORKS = 8;
/** What one first setup from ChatGPT or Claude can hold. */
export const SETUP_CAPS = { subjects: 12, works: 8, dates: 16, facts: 8 } as const;
/** Waiting at once. One more takes the place of the oldest. */
export const MAX_WAITING = 6;

/** The same evidence as before: at least half of it was already turned down, taken or left. */
export function sameEvidence(evidence: readonly string[], before: readonly string[]) {
  if (!evidence.length) return false;
  const had = new Set(before);
  return evidence.filter((each) => had.has(each)).length * 2 >= evidence.length;
}

/** How the AI names a place another proposal would make: "proposed:<id>:<key>". */
export const proposedRef = (proposalId: string, key: string) => `proposed:${proposalId}:${key}`;
export function readProposedRef(text: string) {
  const match = /^proposed:([^:]+):(.+)$/.exec(text);
  return match ? { proposal: match[1]!, key: match[2]! } : null;
}

/** Subjects whose name says enough to file by, and what a workspace for one is called. */
const SUBJECT_NAMES: Partial<Record<WorkspaceMotifKey, string>> = {
  physics: "Physics",
  chemistry: "Chemistry",
  biology: "Biology",
  mind: "Psychology",
  maths: "Maths",
  statistics: "Statistics",
  computing: "Computer Science",
  economics: "Economics",
  business: "Business",
  history: "History",
  politics: "Politics",
  land: "Geography",
};
const GROUPED = new Set<string>(WORKSPACE_MOTIFS.filter((motif) => motif.group === "Sciences" || motif.group === "Maths and computing" || motif.group === "People and society").map((motif) => motif.key));

/** The start of each word long enough to tell one language from another. */
const stems = (name: string) => new Set((`${subjectOfCode(name) ?? ""} ${name}`).normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 3).map((word) => word.slice(0, 5)));

/**
 * Loose things whose names say a subject, with where they would go: a
 * workspace of that subject, or a new one when enough of them wait and there
 * is none. Two workspaces of one subject leave it alone: whose it is can't be
 * told from a name.
 */
export function filingBySubject<Id extends string>(loose: ReadonlyArray<{ nodeId: Id; name: string }>, shelves: ReadonlyArray<{ nodeId: Id; name: string }>) {
  const groups = new Map<string, { into: { node: Id } | { name: string }; nodeIds: Id[] }>();
  for (const { nodeId, name } of loose) {
    const motif = motifOfName(name);
    if (!motif || (!GROUPED.has(motif) && motif !== "language")) continue;
    const said = stems(name);
    const fits = shelves.filter((shelf) => motifOfName(shelf.name) === motif && (motif !== "language" || [...stems(shelf.name)].some((stem) => said.has(stem))));
    if (fits.length > 1) continue;
    const subject = SUBJECT_NAMES[motif];
    const [shelf] = fits;
    if (!shelf && !subject) continue;
    const key = shelf ? shelf.nodeId : motif;
    const group = groups.get(key) ?? { into: shelf ? { node: shelf.nodeId } : { name: subject! }, nodeIds: [] };
    group.nodeIds.push(nodeId);
    groups.set(key, group);
  }
  return [...groups.values()].filter((group) => group.nodeIds.length >= ("node" in group.into ? 2 : 3)).sort((a, b) => b.nodeIds.length - a.nodeIds.length)[0] ?? null;
}
