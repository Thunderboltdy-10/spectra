import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { changedRanges, wordDiff } from "../collaboration/word-diff";
import { compareConflictRuns, equationHtml, splitByChanges, type ConflictPiece } from "../components/conflict-runs";
import type { TextSpan } from "../collaboration/word-diff";
import { idAmong } from "../lenses/written-block-ids";

/*
 * A paragraph Word and Spectra both changed, shown where it is.
 *
 * Word's version is drawn as a slip above the paragraph, and Spectra's version
 * (the paragraph itself, still editable) is marked as Spectra's. The words the
 * two don't share are tinted on both, so the difference reads at a glance.
 * Three choices sit on the slip: use Word's, use Spectra's, keep both. The
 * rest of the document is not blocked. The document is never changed here; a choice is handed to the
 * studio, which resolves it on the server once every clash has one.
 */

export type WordConflictChoice = "word" | "spectra" | "both";

export type InPlaceConflict = {
  regionId: string;
  /** Word's paragraph as runs; plain text when it has no rich runs. */
  external: { text: string; runs?: ReadonlyArray<Record<string, unknown>> };
  /** Spectra's paragraph as runs, so equations compare as equations. */
  spectra?: { text: string; runs?: ReadonlyArray<Record<string, unknown>> };
  /** A choice already made and on its way. */
  chosen?: WordConflictChoice;
};

export type WordConflictState = {
  conflicts: readonly InPlaceConflict[];
  application: string;
};

export const wordConflictKey = new PluginKey<{ state: WordConflictState; set: DecorationSet }>("spectraWordConflict");

const CHOICE_LABEL: Record<WordConflictChoice, (application: string) => string> = {
  word: (application) => `Using ${application}'s version`,
  spectra: () => "Using Spectra's version",
  both: () => "Keeping both",
};

const LISTS = new Set(["bulletList", "orderedList", "listItem"]);

/** The paragraph a region stands for. Word numbers each list item on its own, so a list's id is its first item's, and an item's id its first paragraph's. */
function findBlock(doc: ProseMirrorNode, blockId: string) {
  let found: { node: ProseMirrorNode; pos: number } | null = null;
  let within = false;
  const wanted = new Set([blockId]);
  doc.descendants((node, pos) => {
    if (found) return false;
    const own = node.attrs.blockId;
    // A paragraph written in Spectra goes by another id in the Word file.
    const named = own === blockId || (typeof own === "string" && Boolean(idAmong({ id: own, type: "paragraph" }, wanted)));
    if ((named || within) && node.isTextblock) {
      found = { node, pos };
      return false;
    }
    if (named && LISTS.has(node.type.name)) within = true;
    return true;
  });
  return found as { node: ProseMirrorNode; pos: number } | null;
}

function runElement(run: Record<string, unknown>): Node {
  const kind = run.kind;
  if (kind === "equation") {
    // Drawn as the editor draws it, not as its LaTeX source.
    const span = document.createElement("span");
    span.className = "spectra-word-conflict-equation";
    span.innerHTML = equationHtml(String(run.latex ?? ""), run.display === "block");
    return span;
  }
  if (kind === "image") {
    const span = document.createElement("span");
    span.className = "spectra-word-conflict-atom";
    span.textContent = run.altText ? `[${String(run.altText)}]` : "[Image]";
    return span;
  }
  if (kind === "revision" && run.revisionKind === "del") return document.createTextNode("");
  const text = typeof run.text === "string" ? run.text : "";
  const format = (run.format ?? {}) as Record<string, unknown>;
  if (!format.bold && !format.italic && !format.underline && !format.strike && !run.href) return document.createTextNode(text);
  const span = document.createElement("span");
  span.textContent = text;
  if (format.bold) span.style.fontWeight = "700";
  if (format.italic) span.style.fontStyle = "italic";
  const lines = [format.underline || run.href ? "underline" : "", format.strike ? "line-through" : ""].filter(Boolean);
  if (lines.length) span.style.textDecoration = lines.join(" ");
  return span;
}

/** Text with the words the other version lacks tinted. */
function diffElements(text: string, spans: ReadonlyArray<{ start: number; end: number }>): Node[] {
  const nodes: Node[] = [];
  let at = 0;
  for (const span of spans) {
    if (span.start > at) nodes.push(document.createTextNode(text.slice(at, span.start)));
    const mark = document.createElement("mark");
    mark.className = "spectra-word-conflict-changed";
    mark.textContent = text.slice(span.start, span.end);
    nodes.push(mark);
    at = span.end;
  }
  if (at < text.length) nodes.push(document.createTextNode(text.slice(at)));
  return nodes;
}

/** The other app's runs with their formatting, and the differing words tinted inside them. */
function markedRuns(runs: ReadonlyArray<Record<string, unknown>>, spans: ReadonlyArray<{ start: number; end: number }>): Node[] {
  let at = 0;
  return runs.map((run) => {
    const element = runElement(run);
    const text = run.kind === "equation" || run.kind === "image" || (run.kind === "revision" && run.revisionKind === "del")
      ? ""
      : typeof run.text === "string" ? run.text : "";
    if (!text) return element;
    const local = spans
      .filter((span) => span.end > at && span.start < at + text.length)
      .map((span) => ({ start: Math.max(span.start, at) - at, end: Math.min(span.end, at + text.length) - at }));
    at += text.length;
    if (!local.length) return element;
    const parts = diffElements(text, local);
    if (element instanceof Text) {
      const plain = document.createDocumentFragment();
      plain.append(...parts);
      return plain;
    }
    (element as HTMLElement).replaceChildren(...parts);
    return element;
  });
}

/** Word's runs drawn as the editor draws them, the parts Spectra's version lacks tinted. */
function pieceNodes(pieces: readonly ConflictPiece[], changed: readonly TextSpan[]): Node[] {
  return pieces.map((piece) => {
    const isChanged = (from: number, to: number) => changed.some((span) => span.start < to && span.end > from);
    if (piece.kind === "equation" || piece.kind === "image") {
      const atom = runElement(piece.kind === "equation"
        ? { kind: "equation", latex: piece.latex, display: piece.display ? "block" : "inline" }
        : { kind: "image", altText: piece.alt });
      if (!isChanged(piece.start, piece.end)) return atom;
      const mark = document.createElement("mark");
      mark.className = "spectra-word-conflict-changed";
      mark.append(atom);
      return mark;
    }
    const span = document.createElement("span");
    if (piece.bold) span.style.fontWeight = "700";
    if (piece.italic) span.style.fontStyle = "italic";
    const lines = [piece.underline || piece.href ? "underline" : "", piece.strike ? "line-through" : ""].filter(Boolean);
    if (lines.length) span.style.textDecoration = lines.join(" ");
    for (const part of splitByChanges(piece, changed)) {
      const text = piece.text.slice(part.from, part.to);
      if (!part.changed) {
        span.append(document.createTextNode(text));
        continue;
      }
      const mark = document.createElement("mark");
      mark.className = "spectra-word-conflict-changed";
      mark.textContent = text;
      span.append(mark);
    }
    return span;
  });
}

/** A run's words only: what the paragraph's own text holds beside its equations and pictures. */
function wordsOf(runs: ReadonlyArray<Record<string, unknown>> | undefined, fallback: string) {
  if (!runs?.length) return fallback;
  return runs.map((run) => (run.kind === "text" || run.kind === undefined) && typeof run.text === "string" ? run.text : "").join("");
}

/** Where each character of a block's text sits in the document. */
function textPosition(block: { node: ProseMirrorNode; pos: number }, offset: number) {
  let seen = 0;
  let found: number | null = null;
  block.node.descendants((child, childPos) => {
    if (found !== null) return false;
    if (!child.isText) return true;
    const length = child.text?.length ?? 0;
    if (offset <= seen + length) {
      found = block.pos + 1 + childPos + (offset - seen);
      return false;
    }
    seen += length;
    return false;
  });
  return found;
}

function slip(conflict: InPlaceConflict, application: string, choose: ChooseRef, theirsSpans: ReadonlyArray<{ start: number; end: number }> | null) {
  return () => {
    const root = document.createElement("div");
    root.className = "spectra-word-conflict";
    root.contentEditable = "false";
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", `${application}'s version of this paragraph`);
    root.dataset.regionId = conflict.regionId;

    const label = document.createElement("p");
    label.className = "spectra-word-conflict-label";
    label.textContent = `${application}'s version`;
    root.append(label);

    const body = document.createElement("p");
    body.className = "spectra-word-conflict-text";
    // Word's runs keep their formatting and equations; what Spectra's version lacks is tinted inside them.
    const runs = conflict.external.runs ?? [];
    if (runs.length && conflict.spectra?.runs) {
      const compared = compareConflictRuns(conflict.spectra, conflict.external);
      if (compared.external.empty) body.textContent = "Empty paragraph";
      else body.append(...pieceNodes(compared.external.pieces, conflict.chosen ? [] : compared.external.changed));
    } else if (theirsSpans?.length && runs.length) body.append(...markedRuns(runs, theirsSpans));
    else if (theirsSpans?.length && conflict.external.text) body.append(...diffElements(conflict.external.text, theirsSpans));
    else if (runs.length) body.append(...runs.map(runElement));
    else body.textContent = conflict.external.text || "Empty paragraph";
    root.append(body);

    const actions = document.createElement("div");
    actions.className = "spectra-word-conflict-actions";
    if (conflict.chosen) {
      const status = document.createElement("span");
      status.className = "spectra-word-conflict-status";
      status.setAttribute("role", "status");
      status.textContent = `${CHOICE_LABEL[conflict.chosen](application)}…`;
      actions.append(status);
    } else {
      const buttons: Array<[WordConflictChoice, string]> = [
        ["word", `Use ${application}'s`],
        ["spectra", "Use Spectra's"],
        ["both", "Keep both"],
      ];
      for (const [choice, text] of buttons) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "spectra-word-conflict-button";
        button.dataset.choice = choice;
        button.textContent = text;
        button.addEventListener("mousedown", (event) => event.preventDefault());
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          choose(conflict.regionId, choice);
        });
        actions.append(button);
      }
    }
    root.append(actions);
    return root;
  };
}

// A function, not a ref object: Tiptap deep-copies plain objects in configure(),
// so a ref handed in would be a copy that never sees the live handler.
type ChooseRef = (regionId: string, choice: WordConflictChoice) => void;

function decorationsFor(doc: ProseMirrorNode, state: WordConflictState, choose: ChooseRef) {
  const decorations: Decoration[] = [];
  for (const conflict of state.conflicts) {
    const block = findBlock(doc, conflict.regionId);
    if (!block) continue;
    const key = `spectra-word-conflict:${conflict.regionId}:${conflict.chosen ?? "open"}:${conflict.external.text.length}:${block.node.textContent.length}`;
    // Words against words: an equation's source is not part of either paragraph's text here.
    const diff = conflict.chosen ? null : changedRanges(wordDiff(wordsOf(conflict.external.runs, conflict.external.text), block.node.textContent));
    if (diff) {
      for (const span of diff.after) {
        const from = textPosition(block, span.start);
        const to = textPosition(block, span.end);
        if (from !== null && to !== null && to > from) decorations.push(Decoration.inline(from, to, { class: "spectra-word-conflict-changed" }));
      }
    }
    decorations.push(
      Decoration.widget(block.pos, slip(conflict, state.application, choose, diff?.before ?? null), {
        side: -1,
        key,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
      Decoration.node(block.pos, block.pos + block.node.nodeSize, {
        class: "spectra-word-conflict-mine",
        "data-conflict-label": "Spectra's version",
      }),
    );
  }
  return DecorationSet.create(doc, decorations);
}

const EMPTY: WordConflictState = { conflicts: [], application: "Word" };

export const WordConflictDecoration = Extension.create<{ choose: ChooseRef }>({
  name: "spectraWordConflict",

  addOptions() {
    return { choose: () => undefined };
  },

  addProseMirrorPlugins() {
    const choose = this.options.choose;
    return [
      new Plugin({
        key: wordConflictKey,
        state: {
          init: (_config, editorState) => ({ state: EMPTY, set: DecorationSet.create(editorState.doc, []) }),
          apply: (tr, previous, _old, next) => {
            const incoming = tr.getMeta(wordConflictKey) as WordConflictState | undefined;
            if (incoming) return { state: incoming, set: decorationsFor(next.doc, incoming, choose) };
            if (!tr.docChanged) return previous;
            // Typing in your version moves the slip with it; a re-found block
            // keeps its place after larger changes.
            return previous.state.conflicts.length
              ? { state: previous.state, set: decorationsFor(next.doc, previous.state, choose) }
              : previous;
          },
        },
        props: {
          decorations: (editorState) => wordConflictKey.getState(editorState)?.set,
        },
      }),
    ];
  },
});
