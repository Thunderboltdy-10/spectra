import { embedShown, embedSize } from "../../../../shared/embed-sections";
import type { PresentationObject } from "./model";

/*
 * An artifact embedded on a slide or a board: the room it takes there when it
 * is first placed, by what of it is shown. After that its box is the person's.
 */

export type PlacedReference = {
  embedId: string;
  placementOperationId?: string;
  containerRegionId?: string;
  sourceArtifactId: string;
  versionPolicy?: string;
  pinnedVersionId?: string;
  displayPreferences?: unknown;
};

/** In a slide's units, a thousand across. */
export function placedSize(type: string | undefined, displayPreferences: unknown): { width: number; height: number } {
  const shown = embedShown(displayPreferences);
  const asked = embedSize(displayPreferences);
  const own = shown.chart ? { width: 480, height: 300 }
    : shown.range ? { width: 460, height: 240 }
    : type === "presentation" ? { width: 512, height: 288 }
    : type === "flashcard_deck" ? { width: 440, height: 270 }
    : type === "quiz" ? { width: 460, height: 340 }
    : type === "planner_task" || type === "timetable" ? { width: 400, height: 200 }
    : { width: 460, height: 320 };
  if (asked.width) return { width: Math.min(960, asked.width), height: Math.min(540, asked.height ?? Math.round((asked.width * own.height) / own.width)) };
  return own;
}

/**
 * What a page calls an embed in its own content. Never the artifact's name:
 * whoever opens the page reads that content, also those who can't open what is
 * embedded. Its name comes with the embed, for those who can.
 */
export const EMBEDDED = "Embedded artifact";

/** The slide's own record of an embed; `label` only when the person gave it one. */
export function slideEmbedObject(reference: PlacedReference, label: string | undefined, box: { x: number; y: number; width: number; height: number }, readingOrder: number): PresentationObject {
  const id = reference.containerRegionId ?? reference.embedId;
  return {
    id,
    type: "embed",
    ...box,
    rotation: 0,
    content: {
      embedId: reference.embedId,
      ...(reference.placementOperationId ? { placementOperationId: reference.placementOperationId } : {}),
      containerRegionId: id,
      label: label ?? EMBEDDED,
      sourceArtifactId: reference.sourceArtifactId,
      versionPolicy: reference.versionPolicy ?? "live",
      ...(reference.versionPolicy === "pinned" ? { pinnedVersionId: reference.pinnedVersionId } : {}),
    },
    altText: label ?? EMBEDDED,
    readingOrder,
    sourceBinding: { artifactId: String(reference.sourceArtifactId), kind: "artifact", live: reference.versionPolicy !== "pinned" },
  } as PresentationObject;
}
