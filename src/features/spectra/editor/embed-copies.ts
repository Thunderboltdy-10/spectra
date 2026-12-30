import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { stackedEmbedIds, withoutStacked, withReplaced } from "./reference-stack";

/*
 * Embeds that came into a page by a copy: pasted a second time, or brought
 * from another artifact. Each is given a record of its own, so that changing or
 * removing one leaves the one it was copied from alone.
 */

/** `beside`: the first one stands in another field of the same artifact. */
export type EmbedCopy = { embedId: string; regionId: string; from: "here" | "beside" | "elsewhere" };

function places(doc: ProseMirrorNode) {
  const found: Array<{ position: number; node: ProseMirrorNode; embedId: string }> = [];
  doc.descendants((node, position) => {
    if (node.type.name !== "spectraReference") return;
    for (const embedId of stackedEmbedIds(node.attrs)) found.push({ position, node, embedId });
  });
  return found;
}

const isElsewhere = (node: ProseMirrorNode, hostId: string) => typeof node.attrs.containerId === "string" && node.attrs.containerId !== "" && node.attrs.containerId !== hostId;

/** The embeds in the page that share a record with another one, or whose record is another artifact's. `others` are those in the artifact's other fields. */
export function embedCopies(doc: ProseMirrorNode, hostId: string, others?: ReadonlySet<string>): EmbedCopy[] {
  const seen = new Set<string>();
  return places(doc).flatMap(({ node, embedId }) => {
    const elsewhere = isElsewhere(node, hostId);
    const beside = others?.has(embedId) ?? false;
    const again = beside || seen.has(embedId);
    if (!elsewhere) seen.add(embedId);
    const regionId = typeof node.attrs.containerRegionId === "string" ? node.attrs.containerRegionId : "";
    return elsewhere || again ? [{ embedId, regionId, from: elsewhere ? ("elsewhere" as const) : beside ? ("beside" as const) : ("here" as const) }] : [];
  });
}

/**
 * Gives one copy its own record in `tr`; the last one there when it shares it, as they are all alike.
 * Without a record it can't stand here, and goes.
 */
export function settleCopy(tr: Transaction, hostId: string, { embedId, from }: EmbedCopy, next: string | null) {
  const held = places(tr.doc).filter((place) => place.embedId === embedId && (from === "elsewhere") === isElsewhere(place.node, hostId));
  const place = held.at(-1);
  if (!place || (from === "here" && held.length < 2)) return tr;
  const { attrs, nodeSize } = place.node;
  const left = next ? withReplaced(attrs, embedId, next, "") : withoutStacked(attrs, embedId);
  if (!left) return tr.delete(place.position, place.position + nodeSize);
  // Brought from elsewhere, a stack belongs here once each of its embeds does.
  const all = from !== "elsewhere" || !next || stackedEmbedIds(attrs).at(-1) === embedId;
  return tr.setNodeMarkup(place.position, undefined, { ...left, ...(next && attrs.embedId === embedId ? { placementOperationId: null } : {}), ...(all && next ? { containerId: hostId } : {}) });
}
