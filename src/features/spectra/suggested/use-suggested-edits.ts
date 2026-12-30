"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSteady } from "@/components/ui/steady";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { canSuggestIn, stillFits, withSuggestion } from "../../../../shared/suggested-edits";
import { expectLanding } from "../anchors/open-anchor";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import type { InPlaceSuggestion, SuggestionAnswer } from "../editor/suggested-edit-decoration";

/*
 * Spectra's suggested edits in the artifact that is open (docs/ai/HARNESS.md,
 * "Suggested edits"). A document draws and applies its own; the other kinds
 * change their content here, as the person's own edit.
 */

const NONE: readonly InPlaceSuggestion[] = [];
/** One that stopped fitting is let go of after a moment, so an undo can still bring it back. */
const OUTDATED_AFTER_MS = 20_000;
const SAID_FOR_MS = 7_000;

/** What the document's editor does with them. */
export type DocumentSuggestions = {
  changes: readonly InPlaceSuggestion[];
  current: string | null;
  /** Set by the editor: makes these and says which it could. */
  apply: { current: ((ids: readonly string[]) => string[]) | null };
  onAnswer: (id: string, answer: SuggestionAnswer) => void;
  onFits: (ids: ReadonlySet<string>) => void;
};

export function useSuggestedEdits({ artifactId, type, on, settled, content, onContent }: {
  artifactId: string;
  type: string;
  /** False in a preview, and where the person can't edit. */
  on: boolean;
  /** The live copy has arrived, so what no longer fits really changed. */
  settled: boolean;
  content: unknown;
  onContent: (next: unknown) => void;
}) {
  const kind = canSuggestIn(type) ? type : null;
  const read = useQuery(api.suggestedEdits.inArtifact, useAuthedArgs(on && kind ? { artifactId } : "skip"));
  const settle = useMutation(api.suggestedEdits.settle);
  // Gone from the page at the press; the server's list follows.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [inDocument, setInDocument] = useState<ReadonlySet<string> | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ids: string[]; count: number } | null>(null);
  const apply = useRef<((ids: readonly string[]) => string[]) | null>(null);
  const waiting = useMemo(() => (read?.changes ?? NONE).filter((change) => !answered.has(change.id)) as readonly InPlaceSuggestion[], [answered, read]);
  const shown = useMemo(
    () => (kind === null || !waiting.length ? NONE : kind === "document" ? (inDocument ? waiting.filter((change) => inDocument.has(change.id)) : NONE) : waiting.filter((change) => stillFits(kind, content, change))),
    [content, inDocument, kind, waiting],
  );
  const current = shown.find((change) => change.id === at) ?? null;

  const away = settled && waiting.length > shown.length && (kind !== "document" || inDocument !== null) ? waiting.filter((change) => !shown.includes(change)).map((change) => change.id).join(" ") : "";
  useEffect(() => {
    if (!away) return;
    const timer = setTimeout(() => void settle({ ids: away.split(" ") as Id<"suggestedEdits">[], answer: "outdated" }).catch(() => undefined), OUTDATED_AFTER_MS);
    return () => clearTimeout(timer);
  }, [away, settle]);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(null), SAID_FOR_MS);
    return () => clearTimeout(timer);
  }, [said]);

  const go = useCallback(
    (change: InPlaceSuggestion | undefined) => {
      setAt(change?.id ?? null);
      if (change) expectLanding(artifactId, { id: change.kind === "add" ? (change.after ?? shown[0]?.regionId ?? change.regionId) : change.regionId });
    },
    [artifactId, shown],
  );

  const answer = useCallback(
    (ids: readonly string[], answered: SuggestionAnswer) => {
      const changes = shown.filter((change) => ids.includes(change.id));
      let done = changes.map((change) => change.id);
      if (answered === "accepted" && kind) {
        if (kind === "document") done = apply.current?.(done) ?? [];
        else {
          const next = changes.reduce((made, change) => withSuggestion(kind, made, change), content);
          if (next !== content) onContent(next);
        }
      }
      if (!done.length) return;
      setAnswered((before) => new Set([...before, ...done]));
      setSaid(answered === "declined" ? { ids: done, count: done.length } : null);
      if (current && done.includes(current.id)) go(done.length < shown.length ? (shown.slice(shown.indexOf(current)).find((change) => !done.includes(change.id)) ?? shown.find((change) => !done.includes(change.id))) : undefined);
      void settle({ ids: done as Id<"suggestedEdits">[], answer: answered }).catch(() => undefined);
    },
    [content, current, go, kind, onContent, settle, shown],
  );
  const takeBack = useCallback(() => {
    if (!said) return;
    setAnswered((before) => new Set([...before].filter((id) => !said.ids.includes(id))));
    setSaid(null);
    void settle({ ids: said.ids as Id<"suggestedEdits">[], answer: "waiting" }).catch(() => undefined);
  }, [said, settle]);

  // The document is not drawn again for every word written in it, only for what is suggested there.
  const { onAnswer } = useSteady({ onAnswer: (id: string, given: SuggestionAnswer) => answer([id], given) });
  const document = useMemo<DocumentSuggestions | undefined>(
    () => (kind === "document" && on ? { changes: waiting, current: at, apply, onAnswer, onFits: setInDocument } : undefined),
    [at, kind, on, onAnswer, waiting],
  );
  return { shown, current, why: read?.why, prepared: read?.source === "prepared", inPlace: kind === "document", go, answer, said, takeBack, document };
}

export type SuggestedEdits = ReturnType<typeof useSuggestedEdits>;
