import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { ASIDE_MOST, asideTotal, type AsideFolder } from "../src/lib/connectors/bulk-folders";

/*
 * Folders of source material a synced folder set aside instead of bringing
 * them in (src/lib/connectors/bulk-folders.ts): what was found, which of them
 * the person asked for and which they left. Kept on the synced folder's own
 * row, online (`sourceMounts`) or on a computer (`bridgeMounts`).
 */

export const vAsideFolder = v.object({
  /** The folder's id at the source; on a computer, its path in the synced folder. */
  id: v.string(),
  path: v.string(),
  count: v.number(),
  kind: v.union(v.literal("pictures"), v.literal("parts"), v.literal("numbered")),
});

export const vAside = v.object({
  found: v.array(vAsideFolder),
  bringIn: v.array(v.string()),
  leave: v.array(v.string()),
});

type Aside = { found: AsideFolder[]; bringIn: string[]; leave: string[] };
export type AsideMount = Doc<"sourceMounts"> | Doc<"bridgeMounts">;

export const asideTitle = (mount: AsideMount) => ("rootTitle" in mount ? mount.rootTitle : mount.rootLabel);
export const asideCause = (id: Id<"sourceMounts"> | Id<"bridgeMounts">) => `aside:${id}`;

/** Set-aside folders nobody has answered for yet. */
export function openAside(mount: { aside?: Aside }) {
  if (!mount.aside) return [];
  const settled = new Set([...mount.aside.bringIn, ...mount.aside.leave]);
  return mount.aside.found.filter((folder) => !settled.has(folder.id));
}

/**
 * What a look through the folder set aside, put with what earlier ones did.
 * `whole`: every folder was looked at, so one not named is no longer there. A
 * folder already answered for keeps its answer.
 */
export function withFound(aside: Aside | undefined, found: readonly AsideFolder[], whole: boolean): Aside | undefined {
  const bringIn = aside?.bringIn ?? [];
  const asked = new Set(bringIn);
  const now = new Map((whole ? [] : aside?.found ?? []).map((folder) => [folder.id, folder]));
  for (const folder of found) {
    const known = now.get(folder.id) ?? aside?.found.find((item) => item.id === folder.id);
    now.set(folder.id, { ...folder, path: (folder.path || known?.path || "").slice(0, 300) });
  }
  const list = [...now.values()].filter((folder) => !asked.has(folder.id)).slice(0, ASIDE_MOST);
  if (!list.length && !bringIn.length) return undefined;
  const there = new Set(list.map((folder) => folder.id));
  return { found: list, bringIn, leave: (aside?.leave ?? []).filter((id) => there.has(id)) };
}

/** The question in Needs you. */
export function asideQuestion(mount: AsideMount, open: readonly AsideFolder[]) {
  return {
    kind: "choose" as const,
    title: `Bring in the source material in "${asideTitle(mount)}"?`,
    detail: `Your documents are in. ${asideTotal(open)} look like source material, so they stayed out.`,
    actions: [{ label: "Choose", to: "folders" as const }],
  };
}
