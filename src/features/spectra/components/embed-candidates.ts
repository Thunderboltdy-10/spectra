import type { SpectraArtifact } from "../data/api";
import { foldWords } from "../library-index/understand";
import { embeddable } from "./use-add-reference";

export const EMBED_CANDIDATE_LIMIT = 40;

export type EmbedCandidateInput = {
  artifacts: readonly SpectraArtifact[];
  /** The work being embedded into: never a candidate for itself. */
  containerId: string;
  query: string;
  /** Semantic search hits for the query, best first. */
  searchIds?: readonly string[];
  /** Work related to the container (links first, then similar), best first. */
  relatedIds?: readonly string[];
};

/**
 * The embed picker's list (EDITORS.md, Embeds: "Recent and related items come
 * first"). It used to be the work list in whatever order it arrived, filtered
 * by one substring of the whole query, so "biology cell" missed "Cell
 * biology" and a search could not find work by what it says inside.
 *
 * Without a query: related work first, then the most recently changed.
 * With one: the work whose title has every word, so what was typed by name is
 * first and stays there while the search is still reading; then semantic hits in
 * their order, then those whose summary, tags or type contain every word.
 */
export function rankEmbedCandidates({
  artifacts,
  containerId,
  query,
  searchIds = [],
  relatedIds = [],
}: EmbedCandidateInput): SpectraArtifact[] {
  const eligible = artifacts.filter(
    (artifact) =>
      embeddable(artifact.blueprintKey) &&
      artifact._id !== containerId &&
      artifact.status !== "deleted",
  );
  const related = rankOf(relatedIds);
  const searched = rankOf(searchIds);
  const byRelatedThenRecent = (a: SpectraArtifact, b: SpectraArtifact) =>
    (related.get(a._id) ?? Infinity) - (related.get(b._id) ?? Infinity) ||
    (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  const words = foldWords(query).split(/\s+/).filter(Boolean);
  if (!words.length)
    return [...eligible].sort(byRelatedThenRecent).slice(0, EMBED_CANDIDATE_LIMIT);
  const matches = (artifact: SpectraArtifact) => {
    const haystack = foldWords(`${artifact.title} ${artifact.summary ?? ""} ${(artifact.tags ?? []).join(" ")} ${artifact.blueprintKey}`);
    return words.every((word) => haystack.includes(word));
  };
  const named = (artifact: SpectraArtifact) => {
    const title = foldWords(artifact.title);
    return words.every((word) => title.includes(word));
  };
  const titled = eligible.filter(named).sort(byRelatedThenRecent);
  const rest = eligible.filter((artifact) => !named(artifact));
  const hits = rest
    .filter((artifact) => searched.has(artifact._id))
    .sort((a, b) => searched.get(a._id)! - searched.get(b._id)!);
  const lexical = rest
    .filter((artifact) => !searched.has(artifact._id) && matches(artifact))
    .sort(byRelatedThenRecent);
  return [...titled, ...hits, ...lexical].slice(0, EMBED_CANDIDATE_LIMIT);
}

function rankOf(ids: readonly string[]) {
  const rank = new Map<string, number>();
  ids.forEach((id, index) => {
    if (!rank.has(id)) rank.set(id, index);
  });
  return rank;
}
