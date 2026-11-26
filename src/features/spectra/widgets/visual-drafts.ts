/*
 * What Spectra is writing right now, kept apart from the conversation so each
 * new piece redraws the visual alone and not the thread around it.
 */

import { useSyncExternalStore } from "react";

export type VisualDraftView = {
  id: string;
  runId: string;
  kind: "widget" | "code";
  title: string;
  workId?: string;
  files: Readonly<Record<string, string>>;
  /** The file being written now. */
  path: string;
  done?: boolean;
};

export type VisualDraftEvent = {
  runId: string;
  id: string;
  withdrawn?: true;
  kind?: "widget" | "code";
  title?: string;
  workId?: string;
  path?: string;
  from?: number;
  text?: string;
};

/** A rewritten artifact's own content arrives a moment after its draft ends. */
const LINGER_MS = 2_500;

let drafts: readonly VisualDraftView[] = [];
const listeners = new Set<() => void>();
/** The height a draft was last drawn at, so the finished visual starts there. */
const heights = new Map<string, number>();

function set(next: readonly VisualDraftView[]) {
  drafts = next;
  listeners.forEach((listener) => listener());
}

export function noteVisualDraft(event: VisualDraftEvent) {
  if (event.withdrawn) return set(drafts.filter((draft) => draft.id !== event.id));
  const { path, text = "", from = 0 } = event;
  if (!path) return;
  const known = drafts.find((draft) => draft.id === event.id);
  const before = known?.files[path] ?? "";
  // A page that joined late has no beginning to add this to.
  if (from > before.length) return;
  const next: VisualDraftView = {
    id: event.id,
    runId: event.runId,
    kind: event.kind ?? known?.kind ?? "code",
    title: event.title ?? known?.title ?? "",
    workId: event.workId ?? known?.workId,
    files: { ...known?.files, [path]: before.slice(0, from) + text },
    path,
  };
  set(known ? drafts.map((draft) => (draft.id === event.id ? next : draft)) : [...drafts, next]);
}

/** The call that was being written has run: the real thing takes its place. */
export function endVisualDraft(id: string) {
  const draft = drafts.find((entry) => entry.id === id);
  if (!draft || draft.done) return;
  if (!draft.workId) return set(drafts.filter((entry) => entry.id !== id));
  set(drafts.map((entry) => (entry.id === id ? { ...entry, done: true } : entry)));
  setTimeout(() => set(drafts.filter((entry) => entry.id !== id)), LINGER_MS);
}

export function endRunVisualDrafts(runId: string) {
  if (drafts.some((draft) => draft.runId === runId)) set(drafts.filter((draft) => draft.runId !== runId));
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => drafts;
const NONE: readonly VisualDraftView[] = [];
const none = () => NONE;

export function useVisualDrafts() {
  return useSyncExternalStore(subscribe, snapshot, none);
}

/** The draft of an artifact Spectra is rewriting, if it is. */
export function useWorkVisualDraft(workId: string | null | undefined) {
  return useSyncExternalStore(
    subscribe,
    () => (workId ? (drafts.find((draft) => draft.workId === workId) ?? null) : null),
    () => null,
  );
}

export const draftHeight = (id: string) => heights.get(id);

export function rememberDraftHeight(id: string, height: number) {
  heights.set(id, height);
  if (heights.size > 40) heights.delete(heights.keys().next().value!);
}

const PAGE = /\.(html?|svg)$/i;
const STYLES = /\.css$/i;

/** The page a draft shows so far, with its stylesheets, or null when nothing in it draws by itself. */
export function draftPage(files: Readonly<Record<string, string>>) {
  const pages = Object.entries(files).filter(([path]) => PAGE.test(path));
  const page = pages.find(([path]) => /(^|\/)index\.html?$/i.test(path)) ?? pages[0];
  if (!page) return null;
  const css = Object.entries(files)
    .filter(([path]) => STYLES.test(path))
    .map(([, text]) => text)
    .join("\n");
  return css ? `<style>${css}</style>${page[1]}` : page[1];
}

/** The code being written, when it is code the reader would not otherwise see happen. */
export function draftCode(draft: Pick<VisualDraftView, "files" | "path">) {
  const text = draft.files[draft.path] ?? "";
  if (STYLES.test(draft.path)) return "";
  if (!PAGE.test(draft.path)) return text;
  const open = text.lastIndexOf("<script");
  if (open < 0 || text.lastIndexOf("</script") > open) return "";
  const start = text.indexOf(">", open);
  return start < 0 ? "" : text.slice(start + 1).replace(/^\s*\n/, "");
}
