/*
 * What adding a few things comes to, in words, before they are added
 * (docs/workspace/02-sync.md, "Before you add"). Pure, so every sentence is
 * tested. Nothing to say is an empty list, and then the sheet shows nothing.
 */

export type SyncedBy = { kind: "computer" | "account"; name: string };
/** A Library folder and what it is in there (`null`: the top). */
export type PlanFolder = { nodeId: string; name: string; place: string | null };

export type AddPlanItem = { externalId: string; name: string; folder: boolean } & (
  /** Nothing of it is here; `holds` are the folders inside it that already are. */
  | { state: "new"; holds?: Array<PlanFolder & { by: SyncedBy | null }> }
  /** Already in Spectra and in step: `within` names the synced folder it came with. */
  | { state: "here"; at?: PlanFolder; within?: string; by?: SyncedBy; workId?: string }
  /** The same folder, brought in another way: the two become one. */
  | { state: "joins"; at: PlanFolder; by: SyncedBy }
  /** Inside a folder brought in another way. */
  | { state: "inside"; at: PlanFolder; within: string; by: SyncedBy }
);

export type PlanLine = {
  key: string;
  kind: "here" | "join" | "around" | "place";
  /** What will happen, in one sentence. */
  text: string;
  /** Why it is fine, in another, when it needs one. */
  more?: string;
  /** Somewhere to look at. */
  open?: { nodeId: string } | { workId: string };
};

const quoted = (name: string) => `“${name}”`;
const listed = (names: string[]) => {
  const shown = names.slice(0, 3).map(quoted);
  const left = names.length - shown.length;
  if (left > 0) return `${shown.join(", ")} and ${left} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0] ?? "";
};
const where = (folder: PlanFolder) => (folder.place ? ` in ${folder.place}` : "");

/** What pressing Add leaves alone because it is already here and in step. */
export const alreadyHere = (items: readonly AddPlanItem[], mode: "sync" | "copy") =>
  new Set(mode === "sync" ? items.filter((item) => item.state === "here").map((item) => item.externalId) : []);

export function planLines(items: readonly AddPlanItem[], mode: "sync" | "copy"): PlanLine[] {
  const lines: PlanLine[] = [];
  const here = items.filter((item) => item.state === "here");
  if (mode === "copy") {
    // A copy is its own thing on purpose: worth a word only when the original is already here.
    const twice = items.filter((item) => item.state !== "new");
    if (twice.length)
      lines.push({ key: "copy", kind: "here", text: `${listed(twice.map((item) => item.name))} ${twice.length === 1 ? "is" : "are"} already in Spectra and in sync.`, more: "A copy will be separate: later changes won't reach it." });
    return lines;
  }
  if (here.length === 1) {
    const [item] = here;
    const inside = item!.within && item!.within !== item!.name ? `: it came with ${quoted(item!.within)}` : item!.at ? where(item!.at) : "";
    lines.push({
      key: "here", kind: "here", text: `${quoted(item!.name)} is already here${inside}.`, more: "It stays in step by itself, so there's nothing to add.",
      ...(item!.workId ? { open: { workId: item!.workId } } : item!.at ? { open: { nodeId: item!.at.nodeId } } : {}),
    });
  } else if (here.length)
    lines.push({ key: "here", kind: "here", text: `${listed(here.map((item) => item.name))} are already here and in step.`, more: here.length === items.length ? "There's nothing to add." : "Only the rest comes in." });
  for (const item of items) {
    if (item.state === "joins")
      lines.push({
        key: `join:${item.externalId}`, kind: "join", open: { nodeId: item.at.nodeId },
        text: `${quoted(item.name)} already comes in from ${item.by.name}. The two become one folder${where(item.at)}.`,
        more: item.by.kind === "computer" ? "No file comes in twice, and it keeps syncing when that computer is off." : "No file comes in twice.",
      });
    if (item.state === "inside")
      lines.push({
        key: `inside:${item.externalId}`, kind: "join", open: { nodeId: item.at.nodeId },
        text: `${quoted(item.name)} is part of ${quoted(item.within)}, which comes in from ${item.by.name}. It stays there.`,
        more: item.by.kind === "computer" ? "Its files join the ones you have, and keep syncing when that computer is off." : "Its files join the ones you have.",
      });
    if (item.state === "new" && item.holds?.length) {
      const loose = item.holds.filter((folder) => !folder.place);
      const kept = item.holds.filter((folder) => folder.place);
      const parts = [
        ...(loose.length ? [`${listed(loose.map((folder) => folder.name))} ${loose.length === 1 ? "moves" : "move"} inside it`] : []),
        ...(kept.length ? [`${listed(kept.map((folder) => folder.name))} ${kept.length === 1 ? `stays in ${kept[0]!.place}` : "stay where you put them"}`] : []),
      ];
      lines.push({
        key: `around:${item.externalId}`, kind: "around",
        text: `${quoted(item.name)} holds ${item.holds.length === 1 ? "a folder" : `${item.holds.length} folders`} you already have: ${parts.join(", and ")}.`,
        more: "The rest comes in around what's here. Nothing comes in twice.",
      });
    }
  }
  return lines;
}
