"use client";

import { useMutation } from "convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { api } from "../../../../convex/_generated/api";
import type { SpectraArtifact } from "../data/api";
import type { ArtifactTypeKey } from "../artifacts/types";
import type { CompatibilityProfile } from "../commands/types";
import type { ReferenceNode } from "../references";
import type { ArtifactEmbedInteraction } from "../../../../shared/artifact-embed";
import { isArtifactTypeKey } from "../artifacts/identity";
import { getWorkReferenceContract } from "../references";
import { withEmbedShown, type EmbedShown } from "../../../../shared/embed-sections";
import { embedCapabilitiesFor } from "../capabilities";
import { spectraBus } from "../events";
import { TEXT_HOLDS_EMBEDS } from "../../../../shared/text-embeds";

export type AddReferenceOptions = {
  containerRegionId?: string;
  mode?: "compact" | "expanded";
  /** Defaults to using the work where it sits whenever its type allows it. */
  interaction?: ArtifactEmbedInteraction;
  versionPolicy?: "live" | "pinned";
  pinnedVersionId?: string;
  view?: string;
  /** Which of the work's parts this place shows; one at a time when not said. */
  shown?: EmbedShown;
  /** Lay it on this embed's card as another tab. */
  stackOnto?: string;
  /** Where in the page: at the caret when not said. */
  at?: "end" | { x: number; y: number };
  /** Puts it in the page itself, instead of asking the page's editor to. */
  place?: (reference: ReferenceNode) => void | Promise<void>;
};

/** What can stand in another artifact: every kind Spectra makes, and any file in the Library. */
export function embeddable(type: string) {
  return isArtifactTypeKey(type) || type === "resource";
}

/** The kinds of artifact with a place for others beside their words. In a quiz, cards and a task they go among the words (shared/text-embeds.ts). */
export const HOLDS_EMBEDS: ReadonlySet<string> = new Set(["document", "whiteboard", "presentation"]);

/** Whether an embedded work of this type can be used where it sits (answered, turned, run). */
export function referenceSupportsInteraction(type: string) {
  return isArtifactTypeKey(type) && embedCapabilitiesFor(type, "interact").length > 0;
}

/**
 * Adds a work to a page as a live reference: the embed record first, then the
 * node in the host's editor, removing the record again if the editor refuses
 * it. The inline picker and the References panel both add through here.
 */
export function useAddReference({
  containerType = "artifact",
  containerId,
  containerWorkType,
  compatibilityProfile = "spectra-native",
}: {
  containerType?: "artifact" | "thread";
  containerId: string;
  containerWorkType?: ArtifactTypeKey;
  compatibilityProfile?: CompatibilityProfile;
}) {
  const createReference = useMutation(api.artifactEmbeds.create);
  const removeReference = useMutation(api.artifactEmbeds.remove);

  return async function addReference(source: SpectraArtifact, options: AddReferenceOptions = {}) {
    if (compatibilityProfile === "strict-native")
      throw new Error("An Office file holds only what Office can, so artifacts can't be embedded in it.");
    if (!embeddable(source.blueprintKey)) throw new Error("This kind of artifact cannot be shown here.");
    const view = options.view ?? (isArtifactTypeKey(source.blueprintKey) ? getWorkReferenceContract(source.blueprintKey).targets[0]?.views[0] : undefined);
    const mode = options.mode ?? "compact";
    const interaction = options.interaction ?? (referenceSupportsInteraction(source.blueprintKey) ? "interact" : "read");
    const versionPolicy = options.versionPolicy ?? "live";
    const containerRegionId = options.containerRegionId ?? "artifact:structure";
    const displayPreferences = options.shown
      ? withEmbedShown(view ? { view } : {}, options.shown)
      : view
        ? { view }
        : undefined;
    // Words hold only which embed it is, so nothing in them could confirm a placement later.
    const inText = Boolean(containerWorkType && TEXT_HOLDS_EMBEDS.has(containerWorkType));
    const placementOperationId = containerType === "artifact" && !inText ? crypto.randomUUID() : undefined;
    const result = await createReference({
      containerType,
      containerId,
      containerRegionId,
      sourceArtifactId: source._id as Id<"spectraArtifacts">,
      mode,
      interaction,
      versionPolicy,
      pinnedVersionId:
        versionPolicy === "pinned" ? (options.pinnedVersionId as Id<"spectraArtifactVersions">) : undefined,
      contextPolicy: "summary",
      displayPreferences,
      placementOperationId,
    });
    if (!options.place && (containerType !== "artifact" || !containerWorkType || (!inText && !HOLDS_EMBEDS.has(containerWorkType))))
      return result.embedId;
    try {
      const reference: ReferenceNode = {
        embedId: result.embedId,
        placementOperationId,
        containerType,
        containerId,
        containerRegionId,
        sourceArtifactId: source._id,
        mode,
        interaction,
        versionPolicy,
        ...(versionPolicy === "pinned" ? { pinnedVersionId: options.pinnedVersionId } : {}),
        contextPolicy: "summary",
        displayPreferences,
        state: "ready",
      };
      if (options.place) {
        await options.place(reference);
        return result.embedId;
      }
      const listeners = await spectraBus.commandAsync("reference.insert", {
        hostWorkId: containerId,
        reference,
        stackOnto: options.stackOnto,
        source: { workId: source._id, type: source.blueprintKey, title: source.title },
        place: options.at,
      });
      if (listeners === 0) throw new Error("The page is not ready for an embed yet.");
      return result.embedId;
    } catch (error) {
      await removeReference({ embedId: result.embedId as Id<"artifactEmbeds"> }).catch(() => undefined);
      throw error;
    }
  };
}
