"use client";

import { useMemo } from "react";
import type { SpectraArtifact } from "../data/api";
import type { IndexRow } from "../library-index/index-query";
import { useIndexAnswer } from "../library-index/library-index";
import type { SemanticResult } from "../semantic/types";

/** Names looked up in the device's index for one search. */
const NAMED = 40;
const WORKS: IndexRow["kind"][] = ["work"];

/** What a picker says of an artifact, and all that embedding or linking one needs. */
type Found = Pick<SpectraArtifact, "_id" | "blueprintKey" | "title" | "updatedAt"> & Partial<Pick<SpectraArtifact, "summary" | "nativeFormat" | "accessLevel" | "compatibilityProfile">>;

const listed = (found: Found) => ({ tags: [], status: "active", createdAt: found.updatedAt, ...found }) as unknown as SpectraArtifact;

function fromRow(row: IndexRow): SpectraArtifact | null {
  const type = row.source?.blueprintKey ?? row.typeKey;
  if (!row.sourceId || !type || row.trashedAt !== undefined || row.source?.available === false) return null;
  return listed({
    _id: row.sourceId,
    blueprintKey: type as SpectraArtifact["blueprintKey"],
    title: row.name,
    summary: row.source?.summary,
    nativeFormat: row.source?.nativeFormat,
    // One kept in another app's format may not hold an embed.
    compatibilityProfile: row.source?.nativeFormat ? "strict-native" : undefined,
    updatedAt: row.activityAt,
    // Whether someone else's may be written in is only known once it is read.
    accessLevel: row.source?.owned ? "modify" : "read",
  });
}

function fromResult(result: SemanticResult): SpectraArtifact | null {
  if (result.anchor.kind !== "artifact" || !result.subtype) return null;
  return listed({
    _id: result.anchor.artifactId,
    blueprintKey: result.subtype as SpectraArtifact["blueprintKey"],
    title: result.title,
    updatedAt: result.updatedAt ?? 0,
    accessLevel: result.ownership === "mine" ? "modify" : "read",
  });
}

/** The artifacts at hand, then those only the index or the search knows. */
export function withFound(artifacts: readonly SpectraArtifact[], rows: readonly IndexRow[], results: readonly SemanticResult[]) {
  const known = new Set(artifacts.map((artifact) => artifact._id));
  const more: SpectraArtifact[] = [];
  for (const found of [...rows.map(fromRow), ...results.map(fromResult)]) {
    if (!found || known.has(found._id)) continue;
    known.add(found._id);
    more.push(found);
  }
  return [...artifacts, ...more];
}

/**
 * Every artifact a search may offer. A page holds only the most recent ones, so
 * the rest of the Library comes from the device's index by name and from the
 * search by what they say. Without words, the recent ones are enough.
 */
export function useFindableArtifacts(artifacts: readonly SpectraArtifact[], query: string, results: readonly SemanticResult[] = []) {
  const term = query.trim();
  const rows = useIndexAnswer(term ? { kind: "search", term, kinds: WORKS } : null, NAMED);
  return useMemo(() => (term ? withFound(artifacts, rows ?? [], results) : [...artifacts]), [artifacts, results, rows, term]);
}
