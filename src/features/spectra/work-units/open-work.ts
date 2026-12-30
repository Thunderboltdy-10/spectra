"use client";

import { create } from "zustand";
import { openWorkInSide } from "../components/side-open";
import { isPracticeId } from "../data/practice";
import type { SetWork } from "../panes/library-sets";

/*
 * The work someone has open, asked to open, or is starting. A work opens as a
 * tab of the Library's; from any other page it is asked for here, and the
 * Library answers once it is there (docs/product/WORK.md).
 */

export type OpenWork = { id: string; title: string };
/** On its own page with its chat beside it, or with what comes next, or alone; or with one of its artifacts beside it, or full size in it. */
export type OpenHow = "chat" | "continue" | "overview" | { beside: string } | { full: string };

type State = {
  /** The work in front, which Spectra is told about. */
  front: OpenWork | null;
  asked: { id: string; how: OpenHow } | null;
  /** The work each artifact beside the page was opened from: full size, it goes into that work. */
  from: Readonly<Record<string, string>>;
  /** Works showing their own page rather than what is open in them. */
  overview: Readonly<Record<string, boolean>>;
  /** What was side by side before one of its artifacts was looked at alone. */
  aside: Readonly<Record<string, { open: SetWork[]; layout: string }>>;
  /** The one whose name is being typed: it was just made, or Rename was pressed. */
  naming: string | null;
  /** The New work window, and what it starts from. */
  starting: { title?: string; artifacts: SetWork[] } | null;
};

export const useOpenWork = create<State>()(() => ({ front: null, asked: null, from: {}, overview: {}, aside: {}, naming: null, starting: null }));

/** A work practised with in Setup has no page. */
export const continueWork = (id: string, how: OpenHow = "continue") => {
  if (!isPracticeId(id)) useOpenWork.setState({ asked: { id, how } });
};
/**
 * Opens one of a work's artifacts in the same panel as any other artifact, and
 * nothing about the work changes. Full size, from there, it gets its tab in the work.
 */
export function openFromWork(workId: string, artifactId: string) {
  useOpenWork.setState((state) => ({ from: { ...state.from, [artifactId]: workId } }));
  if (!openWorkInSide(artifactId)) continueWork(workId, { full: artifactId });
}
/** Full size was pressed on it: into the work it came from, when there is one. */
export function fullInWork(artifactId: string) {
  const workId = useOpenWork.getState().from[artifactId];
  if (workId) continueWork(workId, { full: artifactId });
  return Boolean(workId);
}
export const workOpened = () => useOpenWork.setState({ asked: null });
export const startWork = (from: { title?: string; artifacts?: SetWork[] } = {}) => useOpenWork.setState({ starting: { title: from.title, artifacts: from.artifacts ?? [] } });
export const nameWork = (id: string | null) => useOpenWork.setState({ naming: id });

export const showOverview = (id: string, shown: boolean) =>
  useOpenWork.setState((state) => (Boolean(state.overview[id]) === shown ? state : { overview: { ...state.overview, [id]: shown } }));

export function setAside(id: string, held: { open: SetWork[]; layout: string } | null) {
  useOpenWork.setState((state) => {
    const { [id]: _gone, ...aside } = state.aside;
    return { aside: held ? { ...aside, [id]: held } : aside };
  });
}

export function workInFront(front: OpenWork | null) {
  const now = useOpenWork.getState().front;
  if (now?.id !== front?.id || now?.title !== front?.title) useOpenWork.setState({ front });
}
