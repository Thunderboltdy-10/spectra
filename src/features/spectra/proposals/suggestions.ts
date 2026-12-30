"use client";

import { useMemo } from "react";
import type { ProposalRead } from "../../../../convex/proposals";
import { placeWord } from "./proposal-words";
import { useProposals } from "./use-proposals";

/**
 * What a suggestion would be once accepted, so it can stand among those:
 * a work with the works, a workspace with the workspaces, a folder with the
 * folders. Sorting and new names make nothing, and stand with the folders.
 */
export type SuggestionKind = "work" | "workspace" | "folder" | "tidy";

export function suggestionKind({ setUp, works, places }: Pick<ProposalRead, "setUp" | "works" | "places">): SuggestionKind {
  if (setUp || works.length) return "work";
  const made = places.find((place) => place.isNew);
  return made ? (made.kind === "workspace" ? "workspace" : "folder") : "tidy";
}

/** Whether it belongs on the shelf of a place; `null` is the top of the Library. */
export function suggestedAt(proposal: ProposalRead, nodeId: string | null) {
  // A first setup is answered on Home.
  if (proposal.setUp) return false;
  const kind = suggestionKind(proposal);
  if (kind === "work" || kind === "workspace") return nodeId === null;
  if (kind === "folder") {
    const made = proposal.places.find((place) => place.isNew)!;
    return (proposal.places.find((place) => place.id === made.into)?.nodeId ?? null) === nodeId;
  }
  return proposal.at.some((place) => (place ?? null) === nodeId) || (nodeId === null && !proposal.at.length);
}

/** What a suggestion would do to one artifact, in words that follow its name; null when it isn't about it. */
export function suggestedFor(proposal: Pick<ProposalRead, "setUp" | "places" | "renames" | "works">, artifactId: string): string | null {
  // A first setup is answered on Home, whole.
  if (proposal.setUp) return null;
  const place = proposal.places.find((each) => each.items.some((item) => item.artifactId === artifactId));
  if (place) return place.isNew ? `Put it in a new ${placeWord(place.kind)}, ${place.name}` : `Move it to ${place.kind === "library" ? "the top of your Library" : place.name}`;
  const rename = proposal.renames.find((each) => each.artifactId === artifactId);
  if (rename) return `Rename it to ${rename.name}`;
  const work = proposal.works.find((each) => each.artifacts.some((artifact) => String(artifact.artifactId) === artifactId));
  return work ? `Start a work with it, ${work.title}` : null;
}

/** Everything suggested about one artifact, for its About. */
export function useSuggestionsFor(artifactId: string) {
  const all = useProposals();
  return useMemo(() => all.flatMap((proposal) => {
    const does = suggestedFor(proposal, artifactId);
    return does ? [{ proposal, does }] : [];
  }), [all, artifactId]);
}

/** The suggestions of these kinds that stand on a place's shelf. */
export function useSuggestionsAt(nodeId: string | null, ...kinds: SuggestionKind[]) {
  const all = useProposals();
  const wanted = kinds.join();
  return useMemo(() => all.filter((proposal) => wanted.split(",").includes(suggestionKind(proposal)) && suggestedAt(proposal, nodeId)), [all, nodeId, wanted]);
}
