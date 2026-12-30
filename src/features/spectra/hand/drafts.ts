"use client";

import { useSyncExternalStore } from "react";
import { parsePartialJson } from "../ai/harness/visual-draft";
import type { AuthoredType } from "../ai/harness/authoring";

/*
 * New artifacts while Spectra writes them. The call that makes one arrives as
 * the words of its arguments; the page reads them the way the server will, with
 * the same ids, so what is written here is what is saved a moment later.
 *
 * A draft ends once all of it has been shown where someone was looking, or as
 * its run ends without having been saved.
 */

export type WorkDraft = {
  /** The call that makes it. */
  id: string;
  runId: string;
  type: AuthoredType;
  title: string;
  /** The artifact it fills, once there is one to open. */
  workId?: string;
  args: string;
  /** All of its words are here. */
  whole: boolean;
  /** The server has it. */
  saved: boolean;
  at: number;
};

export type WorkDraftEvent = {
  runId: string;
  id: string;
  withdrawn?: true;
  kind?: string;
  workType?: string;
  title?: string;
  workId?: string;
  from?: number;
  text?: string;
  whole?: true;
};

const KEEP_MS = 180_000;
let drafts: readonly WorkDraft[] = [];
const listeners = new Set<() => void>();

function set(next: readonly WorkDraft[]) {
  if (next === drafts) return;
  drafts = next;
  listeners.forEach((listener) => listener());
}

const change = (id: string, to: Partial<WorkDraft>) => set(drafts.map((draft) => (draft.id === id ? { ...draft, ...to } : draft)));

export function noteWorkDraft(event: WorkDraftEvent) {
  if (event.withdrawn) return set(drafts.some((draft) => draft.id === event.id) ? drafts.filter((draft) => draft.id !== event.id) : drafts);
  const known = drafts.find((draft) => draft.id === event.id);
  const { from = 0, text = "" } = event;
  if (!known) {
    if (!event.workType || from > 0) return;
    // A second try at the same artifact takes the first one's place.
    const others = drafts.filter((draft) => Date.now() - draft.at < KEEP_MS);
    return set([
      ...others,
      { id: event.id, runId: event.runId, type: event.workType as AuthoredType, title: event.title ?? "", args: text, whole: Boolean(event.whole), saved: false, at: Date.now(), ...(event.workId ? { workId: event.workId } : {}) },
    ]);
  }
  // A piece went missing (the page joined late): what is here can't be added to.
  if (from > known.args.length) return;
  const next = {
    ...known,
    ...(event.title ? { title: event.title } : {}),
    ...(event.workId ? { workId: event.workId } : {}),
    ...(event.workType ? { args: known.args.slice(0, from) + text } : {}),
    whole: known.whole || Boolean(event.whole),
  };
  const retried = event.workId && !known.workId;
  set(drafts.flatMap((draft) => (draft.id === event.id ? [next] : retried && draft.workId === event.workId ? [] : [draft])));
}

/** The call has run. One that failed stays as it is: the next try goes on from it. */
export function endWorkDraft(id: string, ok: boolean) {
  const draft = drafts.find((entry) => entry.id === id);
  if (draft && ok) change(id, { saved: true, whole: true, at: Date.now() });
}

/** Its run is over: what was never saved goes; what was can still be shown to its end. */
export function endRunWorkDrafts(runId: string) {
  if (drafts.some((draft) => draft.runId === runId && !draft.saved)) set(drafts.filter((draft) => draft.runId !== runId || draft.saved));
}

/** All of it has been shown here, or the person has gone on with it themselves. */
export function finishWorkDraft(workId: string) {
  if (drafts.some((draft) => draft.workId === workId)) set(drafts.filter((draft) => draft.workId !== workId));
}

const draftOf = (workId: string | undefined) => (workId ? drafts.findLast((draft) => draft.workId === workId) : undefined);
/** Whether there is still something of this artifact to write on screen. */
export const isWriting = (workId: string) => Boolean(draftOf(workId));
export const draftOfCall = (id: string) => drafts.find((draft) => draft.id === id);

/** Whether the call that is making this artifact still has to save it: a change of that run now is the making itself. */
export const isBeingMade = (workId: string, runId: string) => drafts.some((draft) => draft.workId === workId && draft.runId === runId && !draft.saved);

/** Tasks whose words are being written on a page here, and on how many. */
const writers = new Map<string, number>();
/** Says that a task's words are being written on this page, until the returned end of it. */
export function writesHere(runId: string) {
  writers.set(runId, (writers.get(runId) ?? 0) + 1);
  return () => {
    const left = (writers.get(runId) ?? 1) - 1;
    if (left > 0) writers.set(runId, left);
    else writers.delete(runId);
  };
}
export const isWritingHere = (runId: string) => writers.has(runId);

export const subscribeWorkDrafts = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useWorkDraft(workId: string): WorkDraft | undefined {
  return useSyncExternalStore(subscribeWorkDrafts, () => draftOf(workId), () => undefined);
}

const record = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Words that stop anywhere, cut back to where they read as they will in the end: no half table row, no open bold or formula. */
export function settledMarkdown(markdown: string): string {
  const lines = markdown.split("\n");
  // Inside a fence nothing reads as itself until the fence closes.
  let fence = -1;
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~|\$\$)/.test(line) && !/^\s*\$\$.+\$\$\s*$/.test(line)) fence = fence < 0 ? index : -1;
  });
  if (fence >= 0) return lines.slice(0, fence).join("\n");
  const last = lines.pop() ?? "";
  const before = lines.join("\n");
  const kept = (tail: string) => (lines.length ? `${before}\n${tail}` : tail);
  // A table is one once its rule is there; a row, once it is closed.
  if (/^\s*\|/.test(last)) {
    let first = lines.length;
    while (first > 0 && /^\s*\|/.test(lines[first - 1]!)) first -= 1;
    return lines.length - first >= 2 ? before : lines.slice(0, first).join("\n");
  }
  if (/^\s*\|/.test(lines.at(-1) ?? "")) {
    let first = lines.length;
    while (first > 0 && /^\s*\|/.test(lines[first - 1]!)) first -= 1;
    if (lines.length - first < 2) return lines.slice(0, first).join("\n");
  }
  // The mark of a list or heading, with nothing after it yet.
  if (/^\s*(#{1,6}|[-*+]|\d+[.)]?|>|-+|\*+|_+|:+.*|<.*)?\s*$/.test(last)) return before;
  let cut = last.lastIndexOf(" ");
  if (cut <= 0) return before;
  const text = last.slice(0, cut);
  for (const mark of ["**", "`", "$", "~~", "=="]) {
    const open = text.split(mark).length % 2 === 0;
    if (open) cut = Math.min(cut, text.lastIndexOf(mark));
  }
  const single = text.replace(/\*\*/g, "  ");
  if ((single.match(/(?<!\s)\*|\*(?!\s)/g)?.length ?? 0) % 2 === 1) cut = Math.min(cut, single.lastIndexOf("*"));
  const link = text.lastIndexOf("[");
  if (link >= 0 && !/^\[[^\]]*\](\([^)]*\)|\{[^}]*\}|(?=[^({]))/.test(text.slice(link))) cut = Math.min(cut, link);
  return kept(last.slice(0, cut).trimEnd());
}

/** Lists whose last entry is still being written lose it; the rest of the call is as it will be. */
function withoutUnfinished(type: AuthoredType, content: Record<string, unknown>) {
  if (type === "document") return typeof content.markdown === "string" ? { ...content, markdown: settledMarkdown(content.markdown) } : content;
  const keys = Object.keys(content);
  const key = keys.at(-1);
  const list = key ? content[key] : undefined;
  if (!key || !Array.isArray(list) || !list.length) return content;
  if (type !== "sheets") return { ...content, [key]: list.slice(0, -1) };
  // A sheet is long: it is shown row by row.
  const sheet = record(list.at(-1));
  const field = Object.keys(sheet).at(-1);
  const entries = field ? sheet[field] : undefined;
  const settled = field && Array.isArray(entries) ? { ...sheet, [field]: entries.slice(0, -1) } : sheet;
  return { ...content, [key]: [...list.slice(0, -1), ...(typeof settled.name === "string" ? [settled] : [])] };
}

/** Laid out as a whole (a deck's design, a board's arrangement): nothing of these is right until all of it is here. */
const WHOLE_ONLY: ReadonlySet<string> = new Set(["presentation", "whiteboard"]);

export type DraftContent = { content: Record<string, unknown>; whole: boolean; size: number };

/** What a draft reads as now, or null when nothing of it can be shown yet. */
export async function contentOfDraft(draft: Pick<WorkDraft, "id" | "type" | "args" | "whole">): Promise<DraftContent | null> {
  if (!draft.whole && WHOLE_ONLY.has(draft.type)) return null;
  const { authorNew, idsOfCall } = await import("../ai/harness/authoring");
  const args = record(parsePartialJson(draft.args));
  const spec = draft.whole ? record(args.content) : withoutUnfinished(draft.type, record(args.content));
  if (draft.type === "document" && !String(spec.markdown ?? "").trim()) return null;
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const { content } = authorNew(draft.type, spec, { timeZone, ids: idsOfCall(draft.id) });
    return { content, whole: draft.whole, size: draft.args.length };
  } catch {
    return null;
  }
}

/** Tests only. */
export function __resetWorkDrafts() {
  drafts = [];
  listeners.clear();
}
