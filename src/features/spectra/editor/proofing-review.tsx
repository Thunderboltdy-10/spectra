"use client";

import { useEffect, useMemo, useState } from "react";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { Icon } from "@/components/icons";
import { LANGUAGE_NAME } from "../writing/proofing/language";
import { applyProofFix, ignoreProofFinding, PROOF_KIND_LABEL, proofFindingAt, proofFindings, type ProofFinding } from "./proofing";
import type { ProofKind } from "../writing/proofing/grammar";

const KINDS: readonly ProofKind[] = ["spelling", "grammar", "punctuation", "clarity"];

/**
 * Review spelling and grammar, as Word's Editor pane does: how many of each
 * kind, then one finding at a time in its sentence, with its corrections and
 * Ignore. Going on moves the text to the next one.
 */
export function ProofingReview({ editor, documentId, readOnly, onClose }: { editor: Editor; documentId: string; readOnly: boolean; onClose: () => void }) {
  const [, setVersion] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [only, setOnly] = useState<ProofKind | null>(null);

  useEffect(() => {
    const bump = () => setVersion((value) => value + 1);
    editor.on("transaction", bump);
    return () => void editor.off("transaction", bump);
  }, [editor]);

  const all = proofFindings(editor.state);
  const findings = useMemo(() => (only ? all.filter((finding) => finding.kind === only) : all), [all, only]);
  const counts = KINDS.map((kind) => [kind, all.filter((finding) => finding.kind === kind).length] as const);
  const at = findings.length ? Math.min(cursor, findings.length - 1) : -1;
  const current = at >= 0 ? findings[at]! : null;
  const detail = current ? proofFindingAt(editor.view, current.from) : null;

  // The finding in view and selected, as Word scrolls to it.
  const focusKey = current ? `${current.key}:${current.from}` : "";
  useEffect(() => {
    if (!current) return;
    const { view } = editor;
    const to = Math.max(current.to, current.from);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, current.from, to)).scrollIntoView().setMeta("addToHistory", false));
    // Only when the finding in hand changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  const sentence = (finding: ProofFinding) => {
    const $from = editor.state.doc.resolve(finding.from);
    const text = $from.parent.textContent;
    const start = finding.from - $from.start();
    const end = start + (finding.to - finding.from);
    const left = Math.max(0, text.lastIndexOf(". ", start - 1) + 2, start - 70);
    const right = Math.min(text.length, start + 90);
    return { before: `${left > 0 ? "…" : ""}${text.slice(left, start)}`, found: text.slice(start, end) || " ", after: `${text.slice(end, right)}${right < text.length ? "…" : ""}` };
  };

  const step = (by: number) => setCursor((value) => (findings.length ? (Math.min(value, findings.length - 1) + by + findings.length) % findings.length : 0));
  const settle = () => setCursor((value) => Math.min(value, Math.max(0, findings.length - 2)));

  return (
    <aside className="proofing-review" aria-label="Spelling and grammar">
      <header className="proofing-review-head">
        <h2>Spelling and grammar</h2>
        <button type="button" className="proofing-review-close" onClick={onClose} aria-label="Close spelling and grammar">
          <Icon name="close" size={14} />
        </button>
      </header>
      <div className="proofing-review-kinds" role="tablist" aria-label="Show">
        <button type="button" role="tab" aria-selected={only === null} data-on={only === null ? "" : undefined} onClick={() => setOnly(null)}>
          All <span>{all.length}</span>
        </button>
        {counts.map(([kind, count]) => (
          <button key={kind} type="button" role="tab" aria-selected={only === kind} data-on={only === kind ? "" : undefined} data-kind={kind} disabled={!count} onClick={() => { setOnly(kind); setCursor(0); }}>
            {PROOF_KIND_LABEL[kind]} <span>{count}</span>
          </button>
        ))}
      </div>
      {current && detail ? (
        <section className="proofing-review-card" data-kind={current.kind}>
          <p className="proofing-review-kind">
            {PROOF_KIND_LABEL[current.kind]}
            {current.language ? ` · ${LANGUAGE_NAME[current.language]}` : ""}
            <span>{at + 1} of {findings.length}</span>
          </p>
          <p className="proofing-review-message">{current.message}</p>
          <p className="proofing-review-sentence">
            {sentence(current).before}
            <mark data-kind={current.kind}>{sentence(current).found}</mark>
            {sentence(current).after}
          </p>
          {detail.offers.length ? (
            <div className="proofing-review-offers">
              {detail.offers.slice(0, 5).map((offer) => (
                <button key={offer || "remove"} type="button" disabled={readOnly} onClick={() => { if (applyProofFix(editor.view, current, offer)) settle(); }}>
                  {offer === "" ? "Remove it" : offer.trim() === "" ? "One space" : offer}
                </button>
              ))}
            </div>
          ) : (
            <p className="proofing-review-none">{current.kind === "spelling" ? "No suggestions. Retype it, or leave it if it's right." : "Change it in the text, or leave it as it is."}</p>
          )}
          <div className="proofing-review-actions">
            <button type="button" onClick={() => { ignoreProofFinding(editor.view, current, "once", documentId); settle(); }}>Ignore</button>
            <button type="button" onClick={() => { ignoreProofFinding(editor.view, current, "all", documentId); settle(); }}>Ignore all</button>
            {current.word ? <button type="button" onClick={() => { ignoreProofFinding(editor.view, current, "dictionary", documentId); settle(); }}>Add to dictionary</button> : null}
            <span className="proofing-review-steps">
              <button type="button" onClick={() => step(-1)} aria-label="Previous">
                <Icon name="chevronUp" size={14} />
              </button>
              <button type="button" onClick={() => step(1)} aria-label="Next">
                <Icon name="chevronDown" size={14} />
              </button>
            </span>
          </div>
        </section>
      ) : (
        <p className="proofing-review-clear">{all.length ? "Nothing of this kind." : "No spelling or grammar to look at."}</p>
      )}
    </aside>
  );
}
