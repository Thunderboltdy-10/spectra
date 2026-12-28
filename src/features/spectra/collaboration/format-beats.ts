import type { AiStreamBeat } from "./interaction-choreography";
import type { ArtifactLiveValue } from "./artifact-yjs-model";
import { blocksOf, editBlocks, sameValue, type RoomBlock } from "./room-blocks";

/*
 * An edit that changes how words look and not what they say: the words are
 * selected and the button a person would press for it is pressed. The names
 * are the ones on the buttons (commands/shared/text-format.ts).
 */

const LOOKS: Record<string, string> = {
  bold: "Bold",
  italic: "Italic",
  underline: "Underline",
  strike: "Strikethrough",
  color: "Text colour",
  highlight: "Highlight",
  background: "Highlight",
  fontFamily: "Font",
  fontSize: "Size",
  fontSizePoints: "Size",
  verticalAlign: "Superscript",
  smallCaps: "Small caps",
};
const LAYOUT: Record<string, string> = {
  alignment: "Alignment",
  align: "Alignment",
  textAlign: "Alignment",
  lineSpacing: "Line spacing",
  lineHeight: "Line spacing",
  shading: "Shading",
};
/** Past this many blocks the rest are simply done. */
const MOST_BLOCKS = 6;
const SELECT_MS = 260;
const PRESS_MS = 420;

type Run = { from: number; to: number; format: Record<string, unknown> };

function runsOf(block: RoomBlock): Run[] {
  const runs: Run[] = [];
  let at = 0;
  for (const item of Array.isArray(block.record.inlineContent) ? (block.record.inlineContent as Array<Record<string, unknown>>) : []) {
    const text = typeof item.text === "string" ? item.text : "";
    runs.push({ from: at, to: at + text.length, format: (item.format as Record<string, unknown> | undefined) ?? {} });
    at += text.length;
  }
  return runs;
}

/** What a paragraph says about itself, wherever its kind of document keeps it. */
function paragraphOf(block: RoomBlock): Record<string, unknown> {
  const attrs = (block.record.attrs as Record<string, unknown> | undefined) ?? {};
  return { ...block.record, ...attrs, ...((attrs.paragraphFormat ?? attrs.format) as Record<string, unknown> | undefined), type: block.type };
}

/** The words whose look changed, and the button for each look that did. */
export function formatPress(before: RoomBlock, after: RoomBlock): { from: number; to: number; buttons: string[] } | null {
  const [was, is] = [runsOf(before), runsOf(after)];
  const buttons = new Set<string>();
  let [from, to] = [after.text.length, 0];
  const at = (runs: Run[], offset: number) => runs.find((run) => offset >= run.from && offset < run.to)?.format ?? {};
  const edges = [...new Set([...was, ...is].flatMap((run) => [run.from, run.to]))].sort((left, right) => left - right);
  edges.slice(0, -1).forEach((edge, index) => {
    const [old, now] = [at(was, edge), at(is, edge)];
    for (const [look, button] of Object.entries(LOOKS)) {
      if (sameValue(old[look] || undefined, now[look] || undefined)) continue;
      buttons.add((now[look] ?? old[look]) === "subscript" ? "Subscript" : button);
      from = Math.min(from, edge);
      to = Math.max(to, edges[index + 1]!);
    }
  });
  const whole: string[] = [];
  const [old, now] = [paragraphOf(before), paragraphOf(after)];
  const isList = (record: Record<string, unknown>) => record.type === "list" || Boolean(record.list);
  const listed = isList(now) ? now : old;
  const numbered = listed.ordered ?? (listed.list as { format?: unknown } | undefined)?.format === "decimal";
  if (isList(old) !== isList(now) || (isList(now) && !sameValue(old.list, now.list))) whole.push(numbered ? "Numbered list" : "Bulleted list");
  else if (old.type !== now.type || !sameValue(old.level, now.level) || !sameValue(old.styleId, now.styleId)) whole.push("Style");
  for (const [field, button] of Object.entries(LAYOUT)) if (!sameValue(old[field], now[field])) whole.push(button);
  if (whole.length) [from, to] = [0, after.text.length];
  const all = [...new Set([...whole, ...buttons])];
  return all.length && to > from ? { from, to, buttons: all } : null;
}

/** The beats of an edit that only changes how words look; null when it does anything else. */
export function formatBeats(base: ArtifactLiveValue, desired: ArtifactLiveValue): AiStreamBeat[] | null {
  const edit = editBlocks(base, desired);
  if (edit.added.size || edit.removed.size || !edit.changed.size) return null;
  const changes = [...edit.changed.values()];
  if (changes.some(({ before, after }) => before.text !== after.text)) return null;
  const presses = changes.map(({ before, after }) => ({ id: after.id, press: formatPress(before, after) }));
  if (presses.some(({ press }) => !press)) return null;
  const index = new Map(blocksOf(desired).map((block, position) => [block.id, position]));
  const beats: AiStreamBeat[] = [];
  for (const { id, press } of presses.slice(0, MOST_BLOCKS)) {
    const words = { focusPath: `/content/blocks/${index.get(id)}/text`, selectionStart: press!.from, selectionEnd: press!.to, caretOffset: press!.to, paced: true } as const;
    beats.push({ ...words, value: beats.length ? desired : base, delayMs: beats.length ? PRESS_MS : 0, previewGesture: "selecting", cursorMode: "selecting" });
    press!.buttons.slice(0, 3).forEach((button, at) =>
      beats.push({ ...words, value: desired, delayMs: at ? PRESS_MS : SELECT_MS, previewGesture: "selecting", cursorMode: "selecting", press: button }));
  }
  // The last button is pressed before the hand leaves it.
  beats.push({ ...beats.at(-1)!, delayMs: PRESS_MS });
  return beats;
}
