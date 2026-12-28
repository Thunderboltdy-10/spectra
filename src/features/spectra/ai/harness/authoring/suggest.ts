import { changedParts, changedSheets, listParts, partNoun, type SuggestedChange, type SuggestedType } from "../../../../../../shared/suggested-edits";
import { resolveArtifactWriteInput } from "../../../operations/artifact-write-content";
import { documentChunks } from "./document";
import { listOutline } from "./items";
import { presentationOutline } from "./presentation";

/*
 * An edit cut into the parts it touches, to wait in the artifact instead of
 * being made (docs/ai/HARNESS.md, "Suggested edits").
 */

const SHOWN = 700;
const clip = (text: string) => (text.length > SHOWN ? `${text.slice(0, SHOWN)}…` : text);

const documentParts = (content: unknown) => documentChunks(content).map(({ id, node, markdown }) => ({ id, value: node, text: /^<!-- keep:/.test(markdown) ? "" : clip(markdown) }));

/** What the edit changes, part by part. `rest`: it also changes something that can't wait on its own (the order, the theme, a chart). */
export function suggestedChanges(type: SuggestedType, before: unknown, after: unknown, prompt = ""): { changes: SuggestedChange[]; rest: boolean } {
  if (type === "document") return changedParts(documentParts(before), documentParts(after), partNoun(type));
  // Both as a save would keep them, so only what the edit did is different.
  const kept = (content: unknown) => resolveArtifactWriteInput(type, before, { content }, prompt).content;
  const [was, now] = [kept(before), kept(after)];
  if (type === "sheets") return changedSheets(was, now);
  const words = (content: unknown) => (index: number) =>
    clip(
      type === "presentation"
        ? presentationOutline(content, { slides: [index + 1, index + 1], max: SHOWN }).replace(/^\d+\. \[[^\]]*\] /, "")
        : listOutline(type, content, { from: index + 1, to: index + 1, max: SHOWN }).split("\n").slice(1).join("\n").replace(/^\s*\d+[.)]\s*/, ""),
    );
  const parts = changedParts(listParts(type, was, words(was)), listParts(type, now, words(now)), partNoun(type));
  const outside = (content: unknown) => {
    const { slides: _slides, cards: _cards, questions: _questions, ...others } = (content ?? {}) as Record<string, unknown>;
    return JSON.stringify(others);
  };
  return { changes: parts.changes, rest: parts.rest || outside(was) !== outside(now) };
}
