"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { foldUnchanged, wordDiff } from "../collaboration/word-diff";
import type { InPlaceSuggestion } from "../editor/suggested-edit-decoration";
import type { SuggestedEdits } from "./use-suggested-edits";

/*
 * How many edits wait in this artifact, and a way through them. In a document
 * each one is answered where it is; elsewhere this shows what it would change.
 */

function Difference({ change }: { change: InPlaceSuggestion }) {
  const segments = useMemo(() => foldUnchanged(wordDiff(change.kind === "add" ? "" : (change.was ?? ""), change.kind === "remove" ? "" : (change.now ?? ""))), [change]);
  return (
    <p className="suggested-bar-words">
      {segments.map((segment, index) =>
        segment.kind === "same" ? <span key={index}>{segment.text}</span> : segment.kind === "added" ? <ins key={index}>{segment.text}</ins> : <del key={index}>{segment.text}</del>,
      )}
    </p>
  );
}

export function SuggestedBar({ edits }: { edits: SuggestedEdits }) {
  const { shown, current, said } = edits;
  if (!shown.length)
    return said ? (
      <div className="suggested-bar" role="status">
        <div className="suggested-bar-row">
          <span className="suggested-bar-count">{said.count === 1 ? "Suggestion declined" : `${said.count} suggestions declined`}</span>
          <Button size="sm" variant="ghost" onClick={edits.takeBack}>Undo</Button>
        </div>
      </div>
    ) : null;
  const index = current ? shown.indexOf(current) : -1;
  const step = (by: number) => edits.go(shown[index < 0 ? (by > 0 ? 0 : shown.length - 1) : (index + by + shown.length) % shown.length]);
  const every = shown.map((change) => change.id);
  const one = shown.length === 1;
  const detail = !edits.inPlace && current;
  return (
    <section className="suggested-bar" aria-label="Suggested edits">
      {detail ? (
        <div className="suggested-bar-one" key={current.id}>
          <p className="suggested-bar-where">{current.label}{current.why ? <span>{current.why}</span> : null}</p>
          <Difference change={current} />
        </div>
      ) : null}
      <div className="suggested-bar-row">
        <span className="suggested-bar-count" title={edits.why}>
          {index < 0 || one ? `${shown.length} ${one ? "suggestion" : "suggestions"}` : `${index + 1} of ${shown.length}`}
        </span>
        {one && index === 0 ? null : (
          <span className="suggested-bar-steps">
            <IconButton size="compact" icon="chevronLeft" label="Previous suggestion" onClick={() => step(-1)} />
            <IconButton size="compact" icon="chevronRight" label="Next suggestion" onClick={() => step(1)} />
          </span>
        )}
        {detail ? (
          <>
            <Button size="sm" onClick={() => edits.answer([current.id], "accepted")}>{current.kind === "remove" ? "Take out" : "Accept"}</Button>
            <Button size="sm" variant="ghost" onClick={() => edits.answer([current.id], "declined")}>Decline</Button>
          </>
        ) : (
          <>
            <Button size="sm" onClick={() => edits.answer(every, "accepted")}>{one ? "Accept" : "Accept all"}</Button>
            <Button size="sm" variant="ghost" onClick={() => edits.answer(every, "declined")}>{one ? "Decline" : "Decline all"}</Button>
          </>
        )}
      </div>
    </section>
  );
}
