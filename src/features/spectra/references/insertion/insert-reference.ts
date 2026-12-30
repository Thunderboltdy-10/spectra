import type { ArtifactTypeKey } from "../../artifacts/types";
import { getWorkReferenceContract, validateReferenceView } from "../registry";
import type { ReferenceNode } from "../model/reference-node";

export type ReferenceInsertionOrigin = "command" | "paste" | "drag" | "context" | "ai" | "suggestion";
export type NativeReferenceInsertion = {
  hostWorkType: ArtifactTypeKey;
  primitive: ReturnType<typeof getWorkReferenceContract>["insertion"];
  origin: ReferenceInsertionOrigin;
  referenceId: string;
  payload: Record<string, unknown>;
};

export function createNativeReferenceInsertion(hostWorkType: ArtifactTypeKey, reference: ReferenceNode, origin: ReferenceInsertionOrigin): NativeReferenceInsertion {
  const contract = getWorkReferenceContract(hostWorkType);
  const view = typeof reference.displayPreferences?.view === "string"
    ? reference.displayPreferences.view
    : undefined;
  const anchorKind = typeof reference.displayPreferences?.anchorKind === "string"
    ? reference.displayPreferences.anchorKind
    : "work:root";
  const sourceType = reference.displayPreferences?.sourceWorkType;
  if (typeof sourceType === "string" && view && !validateReferenceView(sourceType as ArtifactTypeKey, anchorKind, view)) {
    throw new Error("REFERENCE_VIEW_UNSUPPORTED");
  }
  const common = { ...reference };
  const payload: Record<string, unknown> = contract.insertion === "tiptap_node"
    ? { type: "spectraReference", attrs: common }
    : contract.insertion === "slide_element"
      ? { type: "reference", elementId: reference.embedId, reference: common }
      : contract.insertion === "board_object"
        ? { kind: "reference", objectId: reference.embedId, reference: common }
        : contract.insertion === "sheet_object"
          ? { kind: "reference", objectId: reference.embedId, reference: common }
          : contract.insertion === "detail_block"
            ? { kind: "reference", blockId: reference.embedId, reference: common }
            : contract.insertion === "calendar_reference"
              ? { kind: "calendar_reference", reference: common }
              : { kind: "source_reference", sourceElementId: reference.embedId, reference: common };
  return { hostWorkType, primitive: contract.insertion, origin, referenceId: reference.embedId, payload };
}

const WORK_ID = /^[a-z0-9_-]{6,120}$/i;

/**
 * The artifact a link leads to, when a link to one in this Spectra is all the
 * text there is: its own address, or a page of the app with it open.
 */
export function parseSpectraWorkUrl(value: string, origin = typeof window === "undefined" ? undefined : window.location.origin) {
  const text = value.trim();
  if (!/^(?:https?:\/\/|\/(?!\/))\S+$/i.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text, origin ?? "https://spectra.invalid");
  } catch {
    return null;
  }
  if (origin && url.origin !== origin) return null;
  const named = /^\/(?:library|artifacts)\/([^/]+)\/?$/i.exec(url.pathname)?.[1];
  const workId = named ?? url.searchParams.get("artifactId") ?? url.searchParams.get("artifact");
  if (!workId || !WORK_ID.test(workId)) return null;
  return { workId, fragment: url.hash.length > 1 ? decodeURIComponent(url.hash.slice(1)) : undefined };
}

export function insertionFromPaste(hostWorkType: ArtifactTypeKey, value: string, build: (target: { workId: string; fragment?: string }) => ReferenceNode) {
  const target = parseSpectraWorkUrl(value);
  return target ? createNativeReferenceInsertion(hostWorkType, build(target), "paste") : null;
}
