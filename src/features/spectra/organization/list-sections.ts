import type { SchoolTask } from "../school/school-model";
import type { WorkUnitRead } from "../work-units/work-unit-model";
import { groupByWhen } from "./shelf-model";
import { isPlaceNode, type TreeNode } from "./tree-client";

/*
 * The List's sections (LIBRARY.md, "Views"): the same ones, in the same order
 * and folded by the same keys as on Cards, so both views are one page drawn
 * two ways. Every heading takes one row's height, which keeps the list's
 * window a matter of counting.
 */

export type ListRow =
  | { kind: "node"; key: string; node: TreeNode }
  | { kind: "unit"; key: string; unit: WorkUnitRead }
  | { kind: "task"; key: string; task: SchoolTask };

/** `count` where the heading counts something other than its rows. */
export type ListSection = { foldKey: string; label: string; rows: ListRow[]; count?: number };

export type ListEntry = ListRow | { kind: "heading"; key: string; foldKey: string; label: string; count: number; folded: boolean };

const nodeRows = (nodes: readonly TreeNode[]): ListRow[] => nodes.map((node) => ({ kind: "node", key: node.nodeId, node }));
const unitRows = (units: readonly WorkUnitRead[]): ListRow[] => units.map((unit) => ({ kind: "unit", key: `unit:${unit.workUnitId}`, unit }));

/** What is in progress, with what was finished these days under it: the heading counts only the first. */
const worksInProgress = (foldKey: string, units: readonly WorkUnitRead[]): ListSection => ({ foldKey, label: "In progress", rows: unitRows(units), count: units.filter((unit) => unit.status !== "completed").length });
const worksCompleted = (units: readonly WorkUnitRead[]): ListSection => ({ foldKey: "works:completed", label: "Work completed", rows: unitRows(units) });

/** Works, once on the page however many of its sections would hold them. */
function once(nodes: readonly TreeNode[], seen: Set<string>) {
  return nodes.filter((node) => !seen.has(node.nodeId) && seen.add(node.nodeId));
}

const byWhen = (nodes: readonly TreeNode[], now: number): ListSection[] =>
  groupByWhen(nodes, (node) => node.activityAt, now).map((group) => ({ foldKey: `when:${group.key}`, label: group.label, rows: nodeRows(group.items) }));

const filled = (sections: ListSection[]) => sections.filter((section) => section.rows.length);

/** The top of the Library. `workspaces` come in the order the person keeps them. */
export function topSections({ top, workspaces, recent, units, completed = [], tasks, now }: { top: readonly TreeNode[]; workspaces: readonly TreeNode[]; recent: readonly TreeNode[]; units: readonly WorkUnitRead[]; completed?: readonly WorkUnitRead[]; tasks: readonly SchoolTask[]; now: number }): ListSection[] {
  const seen = new Set<string>();
  const shelved = once(workspaces, seen);
  const folders = once(top.filter((node) => node.kind !== "workspace" && isPlaceNode(node)), seen);
  const loose = once(top.filter((node) => !isPlaceNode(node)), seen);
  return filled([
    worksInProgress("library:in-progress", units),
    worksCompleted(completed),
    { foldKey: "library:workspaces", label: "Spaces", rows: nodeRows(shelved) },
    { foldKey: "library:folders", label: "Folders", rows: nodeRows(folders) },
    { foldKey: "library:coming-up", label: "Due soon", rows: tasks.map((task) => ({ kind: "task", key: `task:${task.recordId}`, task })) },
    { foldKey: "library:loose", label: "Loose items", rows: nodeRows(loose) },
    ...byWhen(once(recent, seen), now),
  ]);
}

/** Inside a folder or a workspace: what is in progress there, its folders in their own order, then its work, newest first. */
export function placeSections({ folders, contents, units, now }: { folders: readonly TreeNode[]; contents: readonly TreeNode[]; units: readonly WorkUnitRead[]; now: number }): ListSection[] {
  const seen = new Set<string>();
  const places = once([...folders, ...contents.filter(isPlaceNode)], seen);
  const held = new Set(contents.flatMap((node) => node.sourceId ?? []));
  return filled([
    worksInProgress("place:in-progress", units.filter((unit) => unit.links.some((link) => held.has(String(link.artifactId))))),
    { foldKey: "library:workspaces", label: "Spaces", rows: nodeRows(places.filter((node) => node.kind === "workspace")) },
    { foldKey: "folder:folders", label: "Folders", rows: nodeRows(places.filter((node) => node.kind !== "workspace")) },
    ...byWhen(once(contents, seen), now),
  ]);
}

/** Every work, from the side's Works. */
export const workSections = (going: readonly WorkUnitRead[], completed: readonly WorkUnitRead[]): ListSection[] => filled([worksInProgress("works:in-progress", going), worksCompleted(completed)]);

/** The sections as the list draws them: each heading, then its rows unless it is folded. */
export function entriesOf(sections: readonly ListSection[], folded: ReadonlySet<string>): ListEntry[] {
  return sections.flatMap((section): ListEntry[] => {
    const closed = folded.has(section.foldKey);
    return [{ kind: "heading", key: `heading:${section.foldKey}`, foldKey: section.foldKey, label: section.label, count: section.count ?? section.rows.length, folded: closed }, ...(closed ? [] : section.rows)];
  });
}
