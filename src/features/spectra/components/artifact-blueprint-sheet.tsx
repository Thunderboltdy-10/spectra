"use client";

import { workTypeMeta } from "./artifact-card";
import { requireBlueprint, requireArtifactTypeManifest } from "../artifacts/blueprint-catalog";
import type { ArtifactTypeKey } from "../artifacts/types";
import { normalizeWhiteboardContent } from "../whiteboard/model";
import { normalizePresentationContent } from "../presentation/model";

// The default payload each new work starts from (the choices themselves: blueprint-choices.ts).
// (The old full-screen blueprint editor sheet that lived here had not been
// rendered anywhere for a long time; every type now opens in its own studio.)

type EditableBlueprintKey = ArtifactTypeKey;

export type ArtifactPayload = {
  blueprintKey: EditableBlueprintKey;
  title: string;
  summary?: string;
  content: unknown;
  tags?: string[];
};


export function defaultArtifactSummary(blueprintKey: EditableBlueprintKey) {
  return requireArtifactTypeManifest(blueprintKey).identity.description;
}

export function defaultArtifactTitle(blueprintKey: EditableBlueprintKey) {
  return `New ${workTypeMeta[blueprintKey].label}`;
}

export function createDefaultArtifactPayload(blueprintKey: EditableBlueprintKey): ArtifactPayload {
  const content = structuredClone(requireBlueprint(blueprintKey).defaultContent);
  return {
    blueprintKey,
    title: defaultArtifactTitle(blueprintKey),
    summary: defaultArtifactSummary(blueprintKey),
    content:
      blueprintKey === "whiteboard"
        ? normalizeWhiteboardContent(content)
        : blueprintKey === "presentation"
          ? normalizePresentationContent(content)
          : content,
    tags: [],
  };
}
