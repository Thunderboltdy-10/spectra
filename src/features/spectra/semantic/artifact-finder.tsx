"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { presentNode } from "../artifacts/presentation";
import { useTreeQuickView, useTreeSearch, type TreeNode } from "../organization/tree-client";
import { matchesAllWords, mergeMeaningMatches, useMeaningHits } from "./meaning-matches";

/*
 * Finding artifacts to act on, by name or by what they are about: one list for
 * every place that asks "which one?" (the "+" over the page, a set of tiles, a
 * work, a question from Spectra). With nothing typed it shows the latest ones.
 */

export type FoundArtifact = { id: string; title: string; typeKey?: string; nativeFormat?: string; /** Why it was found, when its name does not say. */ passage?: string };

const WORKS: TreeNode["kind"][] = ["work"];
const SHOWN = 40;

const fromNode = (node: TreeNode): FoundArtifact | null =>
  node.sourceId ? { id: node.sourceId, title: node.source?.title ?? node.name, typeKey: node.typeKey, nativeFormat: node.source?.nativeFormat } : null;

/** The artifacts a few words name or describe, the ones named first. */
export function useArtifactFinder(query: string, without?: ReadonlySet<string>) {
  const words = query.trim();
  const recent = useTreeQuickView(words.length < 2 ? "recent" : null, WORKS);
  const named = useTreeSearch(words, WORKS);
  const meaning = useMeaningHits(words, ["artifact"]);
  const found = useMemo(() => {
    const rows = (nodes: readonly TreeNode[]) => nodes.map(fromNode).filter((row): row is FoundArtifact => row !== null);
    const list =
      words.length < 2
        ? rows(recent.nodes).filter((row) => matchesAllWords(row.title, words))
        : mergeMeaningMatches<FoundArtifact>({
            literal: rows(named.results),
            hits: meaning.hits,
            idOf: (row) => row.id,
            extra: (hit) => ({ id: hit.itemId, title: hit.title, typeKey: hit.subtype, passage: hit.snippet }),
          });
    const seen = new Set(without);
    return list.filter(({ id }) => !seen.has(id) && Boolean(seen.add(id))).slice(0, SHOWN);
  }, [meaning.hits, named.results, recent.nodes, without, words]);
  const loading = words.length < 2 ? recent.status === "LoadingFirstPage" : meaning.loading || named.status === "LoadingFirstPage";
  return { found, loading };
}

export function ArtifactFinder({
  label,
  about = "",
  quiet = false,
  without,
  picked,
  onPick,
  onPickAll,
  before,
  className,
}: {
  /** What is being asked for: "Find an artifact to add". */
  label: string;
  /** What to look for until something is typed here: a goal, say. */
  about?: string;
  /** Leaves the typing where it is when it appears. */
  quiet?: boolean;
  /** Already here, so not offered again. */
  without?: ReadonlySet<string>;
  /** Picking several: which are picked now. */
  picked?: ReadonlySet<string>;
  onPick: (artifact: FoundArtifact) => void;
  /** Picking several: everything the words found, at once. */
  onPickAll?: (artifacts: readonly FoundArtifact[]) => void;
  /** Rows of the caller's own, over the artifacts, for what is typed. */
  before?: (query: string) => ReactNode;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const list = useId();
  const { found, loading } = useArtifactFinder(query.trim() ? query : about, without);
  const current = Math.min(at, found.length - 1);
  useEffect(() => {
    if (current > 0) document.getElementById(`${list}-${current}`)?.scrollIntoView?.({ block: "nearest" });
  }, [current, list]);
  return (
    <div className={cn("artifact-finder", className)}>
      <input
        autoFocus={!quiet}
        role="combobox"
        aria-expanded
        aria-controls={list}
        aria-activedescendant={found[current] ? `${list}-${current}` : undefined}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setAt(0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setAt(Math.max(0, Math.min(found.length - 1, current + (event.key === "ArrowDown" ? 1 : -1))));
          } else if (event.key === "Enter" && found[current]) {
            event.preventDefault();
            onPick(found[current]);
          }
        }}
        placeholder={label}
        aria-label={label}
        className="artifact-finder-input"
      />
      <div className="artifact-finder-list spectra-thin-scrollbar">
        {before?.(query)}
        {onPickAll && query.trim().length > 1 && found.filter(({ id }) => !picked?.has(id)).length > 1 ? (
          <button type="button" className="artifact-finder-row artifact-finder-all" onClick={() => onPickAll(found)}>
            <Icon name="check" size={16} className="shrink-0" />
            Pick all {found.length}
          </button>
        ) : null}
        <div id={list} role="listbox" aria-label="Artifacts" aria-multiselectable={picked ? true : undefined}>
          {found.map((artifact, index) => {
            const look = presentNode(artifact.typeKey, artifact.title, artifact.nativeFormat);
            const chosen = picked?.has(artifact.id);
            return (
              <button
                key={artifact.id}
                id={`${list}-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={picked ? Boolean(chosen) : index === current}
                data-current={index === current || undefined}
                className="artifact-finder-row"
                onPointerMove={() => setAt(index)}
                onClick={() => onPick(artifact)}
              >
                <Icon name={look.glyph} size={16} className="shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{artifact.title}</span>
                  {artifact.passage ? <span className="artifact-finder-passage">{artifact.passage}</span> : null}
                </span>
                {chosen ? <Icon name="check" size={14} className="shrink-0" /> : <span className="shrink-0 text-micro text-[var(--text-tertiary)]">{look.label}</span>}
              </button>
            );
          })}
        </div>
        {!found.length ? <p className="artifact-finder-quiet">{loading ? "Looking" : query.trim() ? "Nothing like that yet. Try other words." : "Your artifacts appear here."}</p> : null}
      </div>
    </div>
  );
}
