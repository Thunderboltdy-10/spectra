import type { ActorIdentity, InteractionAct, InteractionState, SemanticTarget } from "../../collaboration/interaction-model";
import { stateIsVisible } from "../../collaboration/interaction-model";
import type { CollaborationPresence } from "../../collaboration/types";

/*
 * What someone is doing here, for the one cursor everyone has (hands.ts).
 *
 * A control says so itself, in a frame. A document's editor says only where the
 * caret or the pointer is; here that becomes the same kind of frame, so a
 * person writing is drawn by the same cursor as a person pressing a button.
 */

const blockPath = (id: string) => `/blocks/id:${encodeURIComponent(id)}`;

function pointedAt(person: CollaborationPresence): Pick<SemanticTarget, "path" | "regionId"> | null {
  const anchor = person.cursor?.anchor;
  if (!anchor) return null;
  if (anchor.kind === "block") return { path: blockPath(anchor.id) };
  if (anchor.kind === "address") return { path: `/sheets/-/cells/${anchor.id}` };
  if (anchor.kind === "path") return { path: anchor.id };
  return anchor.kind === "region" ? { path: "/", regionId: anchor.id } : null;
}

export function personFrame(person: CollaborationPresence, artifactId: string): InteractionState | null {
  const own = person.interactionState;
  if (own && stateIsVisible(own)) return own;
  if (person.actorKind === "ai") return own ?? null;
  const actor: ActorIdentity = own?.actor ?? {
    clientId: person.clientId,
    kind: "human",
    name: person.name || "Collaborator",
    ...(person.accountId ? { accountId: person.accountId } : {}),
  };
  const frame = (act: InteractionAct, target: Pick<SemanticTarget, "path" | "regionId">): InteractionState => ({
    v: 2,
    actor,
    act,
    lifecycle: "active",
    target: { artifactId, primitive: "richtext", ...target },
    at: Date.now(),
  });
  const ranges = person.selection?.ranges ?? [];
  const last = ranges.at(-1);
  if (person.selection && last) {
    const line = (offset: number) => ({ offset, ...(last.lineIndex === undefined ? {} : { line: last.lineIndex }) });
    if (person.selection.collapsed) return frame({ kind: "caret", point: line(last.startOffset) }, { path: `${blockPath(last.blockId)}/text` });
    return {
      ...frame({ kind: "select", span: { anchor: line(last.startOffset), head: line(last.endOffset) } }, { path: `${blockPath(last.blockId)}/text` }),
      ...(ranges.length > 1
        ? { alsoSelected: ranges.slice(0, -1).map((range) => ({ path: `${blockPath(range.blockId)}/text`, span: { anchor: { offset: range.startOffset }, head: { offset: range.endOffset } } })) }
        : {}),
    };
  }
  const at = pointedAt(person);
  if (!at || (person.cursor?.mode ?? "pointer") !== "pointer") return own ?? null;
  const { offset, offsetX = offset ?? 0.12, offsetY = 0.28 } = person.cursor!.anchor!;
  return frame({ kind: "hover", at: { x: offsetX, y: offsetY } }, at);
}
