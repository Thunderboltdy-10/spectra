import katex from "katex";
import { changedRanges, wordDiff, type TextSpan } from "../collaboration/word-diff";

/*
 * One paragraph's runs read the way the editor draws them, so two versions can
 * be compared as text without losing what isn't text. An equation or a picture
 * counts as one character of the compared text: the same equation on both
 * sides is the same character, so it only shows as changed when it changed.
 */

export type ConflictRun = Record<string, unknown>;

export type ConflictPiece =
  | {
      kind: "text";
      start: number;
      end: number;
      text: string;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      strike?: boolean;
      href?: string;
    }
  | { kind: "equation"; start: number; end: number; latex: string; display: boolean }
  | { kind: "image"; start: number; end: number; alt: string };

/** Characters an atom stands for while comparing (Unicode's private use area). */
const FIRST_ATOM = 0xe000;

/** Atoms named the same way on both sides of one comparison. */
export type AtomNames = Map<string, string>;

function atomChar(names: AtomNames, key: string) {
  let char = names.get(key);
  if (!char) {
    char = String.fromCharCode(FIRST_ATOM + (names.size % 6400));
    names.set(key, char);
  }
  return char;
}

/** The runs as compared text and the pieces that draw it. */
export function readConflictRuns(runs: readonly ConflictRun[] | undefined, fallback: string, names: AtomNames) {
  const pieces: ConflictPiece[] = [];
  let plain = "";
  if (!runs?.length) {
    if (fallback) pieces.push({ kind: "text", start: 0, end: fallback.length, text: fallback });
    return { plain: fallback, pieces };
  }
  for (const run of runs) {
    const kind = run.kind;
    if (kind === "equation") {
      const latex = String(run.latex ?? "");
      plain += atomChar(names, `eq:${latex}`);
      pieces.push({ kind: "equation", start: plain.length - 1, end: plain.length, latex, display: run.display === "block" });
      continue;
    }
    if (kind === "image") {
      const alt = String(run.altText ?? "");
      plain += atomChar(names, `img:${String(run.partName ?? run.assetId ?? alt)}`);
      pieces.push({ kind: "image", start: plain.length - 1, end: plain.length, alt });
      continue;
    }
    // A deletion Word still tracks is not part of what the paragraph reads.
    if (kind === "revision" && run.revisionKind === "del") continue;
    const text = typeof run.text === "string" ? run.text : "";
    if (!text) continue;
    const format = (run.format ?? {}) as Record<string, unknown>;
    const start = plain.length;
    plain += text;
    pieces.push({
      kind: "text",
      start,
      end: plain.length,
      text,
      ...(format.bold ? { bold: true } : {}),
      ...(format.italic ? { italic: true } : {}),
      ...(format.underline ? { underline: true } : {}),
      ...(format.strike ? { strike: true } : {}),
      ...(typeof run.href === "string" ? { href: run.href } : {}),
    });
  }
  return { plain, pieces };
}

/** Both versions of one clash, read together so their atoms share names. */
export function compareConflictRuns(
  spectra: { runs?: readonly ConflictRun[]; text: string },
  external: { runs?: readonly ConflictRun[]; text: string },
) {
  const names: AtomNames = new Map();
  const ours = readConflictRuns(spectra.runs, spectra.text, names);
  const theirs = readConflictRuns(external.runs, external.text, names);
  const ranges = changedRanges(wordDiff(theirs.plain, ours.plain));
  return {
    spectra: { pieces: ours.pieces, changed: ranges.after, empty: !ours.plain.trim() },
    external: { pieces: theirs.pieces, changed: ranges.before, empty: !theirs.plain.trim() },
  };
}

/**
 * The version to start from, when one plainly holds the other: it has every
 * word the other has and more. Two that each say something of their own have
 * no such answer, and the person chooses.
 */
export function fullerVersion(compared: ReturnType<typeof compareConflictRuns>): "spectra" | "word" | undefined {
  const { spectra, external } = compared;
  if (spectra.empty || external.empty) return undefined;
  if (!external.changed.length && spectra.changed.length) return "spectra";
  if (!spectra.changed.length && external.changed.length) return "word";
  return undefined;
}

/** A piece's text cut where the changes start and end, each part saying whether it changed. */
export function splitByChanges(piece: { start: number; end: number }, changed: readonly TextSpan[]) {
  const parts: Array<{ from: number; to: number; changed: boolean }> = [];
  let at = piece.start;
  for (const span of changed) {
    if (span.end <= at || span.start >= piece.end) continue;
    const from = Math.max(span.start, at);
    if (from > at) parts.push({ from: at - piece.start, to: from - piece.start, changed: false });
    const to = Math.min(span.end, piece.end);
    parts.push({ from: from - piece.start, to: to - piece.start, changed: true });
    at = to;
  }
  if (at < piece.end) parts.push({ from: at - piece.start, to: piece.end - piece.start, changed: false });
  return parts;
}

const drawn = new Map<string, string>();

/** An equation as KaTeX draws it in the editor, kept once drawn. */
export function equationHtml(latex: string, display: boolean) {
  const key = `${display ? "D" : "T"}${latex}`;
  let html = drawn.get(key);
  if (html === undefined) {
    html = katex.renderToString(latex || "\\square", { throwOnError: false, displayMode: display, strict: "ignore" });
    if (drawn.size > 400) drawn.clear();
    drawn.set(key, html);
  }
  return html;
}
