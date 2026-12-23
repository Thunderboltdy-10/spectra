import { exportable } from "../files/export-plan";
import type { TreeNode } from "../organization/tree-client";
import type { TrayItem } from "./tray-store";

/*
 * What each of the tray's actions can take. An action goes to everything in
 * the tray it applies to and says plainly what stayed and why; when it applies
 * to none of it, that reason stands on the button instead.
 */

/** Something in the tray with its Library row as it is now; no row when it was never filed. */
export type TrayRow = { item: TrayItem; node: TreeNode | null; place?: string };

export type TrayActionId = "tile" | "work" | "move" | "share" | "ask" | "favorite" | "show-in" | "duplicate" | "copy" | "export" | "place-share" | "trash";

type Rule = { takes: (row: TrayRow) => boolean; why: string; most?: number };

/** The most artifacts that open side by side in one go. */
export const MOST_TILES = 24;

const isArtifact = ({ item }: TrayRow) => item.kind === "artifact";
const mine = ({ node }: TrayRow) => node?.source?.owned !== false;
const filed = ({ node, item }: TrayRow) => Boolean(node) && item.kind !== "workspace" && item.kind !== "thread";
const copies = new Set(["document", "flashcard_deck", "quiz", "presentation", "sheets", "code", "whiteboard"]);

export const TRAY_RULES: Record<TrayActionId, Rule> = {
  tile: { takes: isArtifact, why: "only artifacts open side by side", most: MOST_TILES },
  work: { takes: isArtifact, why: "a work holds artifacts" },
  move: { takes: filed, why: "only folders and artifacts in your Library can move" },
  share: { takes: (row) => isArtifact(row) && mine(row), why: "only your own artifacts can be shared from here" },
  ask: { takes: isArtifact, why: "only artifacts go with a question" },
  favorite: { takes: ({ node }) => Boolean(node), why: "only things in your Library can be favorites" },
  "show-in": { takes: filed, why: "only folders and artifacts in your Library can show in another place" },
  duplicate: { takes: (row) => filed(row) && row.item.type !== "planner_task", why: "tasks, threads and workspaces have no copy" },
  copy: { takes: (row) => isArtifact(row) && copies.has(row.item.type ?? ""), why: "only artifacts made in Spectra can be copied", most: 20 },
  export: { takes: (row) => isArtifact(row) && exportable(row.item.type ?? ""), why: "only documents, slides and sheets can be exported" },
  "place-share": { takes: (row) => isArtifact(row) && mine(row) && Boolean(row.node?.workspaceContextId), why: "only your own artifacts inside a workspace can be shared with it" },
  trash: { takes: ({ node }) => Boolean(node), why: "only things in your Library can go to the Trash" },
};

export function trayTakes(id: TrayActionId, rows: readonly TrayRow[]) {
  const { takes, most = Infinity } = TRAY_RULES[id];
  const able = rows.filter(takes);
  return { taken: able.slice(0, most), over: Math.max(0, able.length - most), stayed: rows.length - able.length };
}

const sentence = (text: string) => `${text[0]!.toUpperCase()}${text.slice(1)}.`;

/** Why nothing here can take this, for the button. */
export function cannotWords(id: TrayActionId) {
  return sentence(TRAY_RULES[id].why);
}

/** What an action left as it was: "2 stayed: only artifacts open side by side." */
export function stayedWords(id: TrayActionId, { stayed, over }: { stayed: number; over: number }) {
  const { why, most } = TRAY_RULES[id];
  if (stayed) return `${stayed} stayed: ${why}.`;
  if (over) return `${over} stayed: ${most} at a time.`;
  return null;
}
