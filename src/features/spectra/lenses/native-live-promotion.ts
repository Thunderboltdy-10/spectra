import { hasPendingCloudToLocalWrite } from "./native-reconciliation";

export type NativeLivePromotionOperation = {
  direction?: string;
  state?: string;
};

export function nativeMaterializationRequest(artifactId: string) {
  return { action: "materialize" as const, artifactId };
}

/**
 * A live native body is identified by the authored region text, not by the
 * last Convex checkpoint. Checkpoint agreement is not byte promotion.
 */
export function nativeLiveContentKey(content: unknown): string {
  if (content == null || typeof content !== "object") return "";
  let key = keys.get(content);
  if (key === undefined) keys.set(content, key = contentKeyOf(content as Record<string, unknown>));
  return key;
}

const keys = new WeakMap<object, string>();

function contentKeyOf(value: Record<string, unknown>): string {
  if (Array.isArray(value.blocks)) {
    return value.blocks
      .map((block) => {
        const row =
          block && typeof block === "object"
            ? (block as Record<string, unknown>)
            : {};
        const rich = Object.fromEntries(
          Object.entries(row).filter(([key]) => key !== "id" && key !== "text"),
        );
        return `${String(row.id ?? "")}\t${String(row.text ?? "")}${Object.keys(rich).length ? `\t${JSON.stringify(rich)}` : ""}`;
      })
      .join("\n");
  }
  // A board (a OneNote page family) is known by everything on it except where
  // it is being looked at: panning or zooming is not an edit to write back.
  // Without this every board edit had an empty key and never reached OneNote.
  if (Array.isArray(value.nodes) && Array.isArray(value.pages)) {
    const board = Object.fromEntries(
      Object.entries(value).filter(([key]) => key !== "viewport" && key !== "nativeBinding"),
    );
    return `board\t${digest(JSON.stringify(board))}`;
  }
  // A workbook or a deck: which sheet is in front is a view, not an edit.
  if (Array.isArray(value.sheets) || Array.isArray(value.slides)) {
    const held = Object.fromEntries(
      Object.entries(value).filter(([key]) => key !== "activeSheetId" && key !== "nativeBinding"),
    );
    return `${Array.isArray(value.sheets) ? "sheets" : "slides"}\t${digest(JSON.stringify(held))}`;
  }
  return "";
}

/** A short, stable digest (FNV-1a, two lanes) so a large board is a small key. */
function digest(text: string) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x5bd1e995) ^ (b >>> 15);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}:${text.length}`;
}

export function nativeLiveNeedsPromotion(input: {
  initialized: boolean;
  dirty: boolean;
  nativeActivity: boolean;
  unsynchronized: boolean;
  localReplicaPending: boolean;
  operations?: readonly NativeLivePromotionOperation[];
  contentKey: string;
  lastAttemptedKey?: string;
  bridgeAvailable?: boolean;
  lastFailedKey?: string;
  protectedOriginal?: boolean;
}): boolean {
  if (input.protectedOriginal) return false;
  if (
    !input.initialized ||
    input.dirty ||
    input.nativeActivity ||
    input.unsynchronized ||
    input.localReplicaPending
  )
    return false;
  if (input.bridgeAvailable === false) return false;
  if (hasPendingCloudToLocalWrite(input.operations)) return false;
  if (!input.contentKey) return false;
  if (input.lastFailedKey === input.contentKey) return false;
  return input.contentKey !== input.lastAttemptedKey;
}
