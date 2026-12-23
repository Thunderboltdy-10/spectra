import type { TreeNode } from "../organization/tree-client";

/* What can be in the tray, named the same way on the page and by Spectra on the server. */

export type TrayKind = "artifact" | "thread" | "folder" | "workspace";
export type TrayItem = {
  key: string;
  kind: TrayKind;
  /** The artifact or thread, or the Library row of a folder or workspace. */
  id: string;
  title: string;
  /** What kind of artifact it is, for its glyph. */
  type?: string;
  nativeFormat?: string;
  /** The Library row it was picked at, a reference's own when it was one. Absent when found by meaning. */
  nodeId?: string;
};

export const TRAY_KINDS: readonly TrayKind[] = ["artifact", "thread", "folder", "workspace"];

export const trayKey = (kind: TrayKind, id: string) => `${kind}:${id}`;

/** What a Library row is to the tray; a reference is what it stands for. */
export function trayItemOf(node: TreeNode): TrayItem | null {
  const real = node.kind === "link" ? (node.target?.available ? node.target : null) : node;
  if (!real) return null;
  const kind: TrayKind = real.kind === "work" ? "artifact" : (real.kind as TrayKind);
  const id = kind === "artifact" || kind === "thread" ? real.sourceId : real.nodeId;
  if (!id || !TRAY_KINDS.includes(kind)) return null;
  const nativeFormat = node.source?.nativeFormat ?? node.target?.nativeFormat;
  return { key: trayKey(kind, id), kind, id, nodeId: node.nodeId, title: node.name, ...(real.typeKey ? { type: real.typeKey } : {}), ...(nativeFormat ? { nativeFormat } : {}) };
}
