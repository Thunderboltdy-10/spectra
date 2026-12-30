import type { SpectraRunTab } from "../data/api";
import type { PrismStatus } from "../life/prism";
import { deriveLiveDockTab, type LiveDockTruthState } from "../runs/live-dock";
import type { Arrangement } from "./arrange";
import { runTabSource } from "./run-tabs";

/*
 * What the island shows, as plain data (ISLAND.md, "The hover structure"):
 * threads in play sit left of the divider, newest nearest it; seen, finished
 * threads sit to its right, newest nearest it. One status says the whole
 * island's state on the prism's dot.
 */

export type IslandSide = "play" | "done";

export type IslandTab = {
  runId: string;
  threadId: string;
  /** The work whose one chat this is; a thread of its own has none. */
  workId?: string;
  title: string;
  state: LiveDockTruthState;
  /** The live caption: what it is doing now, or what it did. */
  caption: string;
  status: PrismStatus | null;
  side: IslandSide;
  /** Where the island would put it on its own; the user may have moved it. */
  automaticSide: IslandSide;
  seen: boolean;
  updatedAt: number;
  source: SpectraRunTab;
};

const MOVING: ReadonlySet<LiveDockTruthState> = new Set(["working", "waiting", "completing", "reconnecting"]);
const FINISHED: ReadonlySet<LiveDockTruthState> = new Set(["completed", "completed_limited"]);
const FAILED: ReadonlySet<LiveDockTruthState> = new Set(["paused", "failed_terminal"]);

export const MAX_DONE = 8;
export const MAX_PLAY = 10;

export function tabStatus(state: LiveDockTruthState, seen: boolean): PrismStatus | null {
  if (state === "needs_input") return "needs";
  if (MOVING.has(state)) return "working";
  if (FAILED.has(state)) return seen ? null : "problem";
  if (FINISHED.has(state)) return seen ? null : "done";
  return null;
}

export function sideFor(state: LiveDockTruthState, seen: boolean): IslandSide {
  if (state === "needs_input" || MOVING.has(state)) return "play";
  if (state === "cancelled") return "done";
  return seen ? "done" : "play";
}

/** The side the user chose for a thread, while it still applies. */
function chosenSide(arrangement: Arrangement | undefined, tab: SpectraRunTab, state: LiveDockTruthState): IslandSide | null {
  const choice = arrangement?.sides[tab.threadId];
  // A choice belongs to the run it was made on.
  if (!choice || choice.runId !== tab.runId) return null;
  // Put away or not, a question for the user always comes forward.
  if (choice.side === "done" && state === "needs_input") return null;
  return choice.side;
}

/**
 * Nearest the divider first: a thread waiting on the person (a question, an
 * OK) ahead of everything, even where the person placed it; then threads the
 * person never placed, most recently active first; then the person's order.
 */
function orderSide(tabs: IslandTab[], saved: readonly string[] | undefined) {
  const newestFirst = (a: IslandTab, b: IslandTab) => b.updatedAt - a.updatedAt;
  const rank = new Map((saved ?? []).map((threadId, index) => [threadId, index]));
  const asking = tabs.filter((tab) => tab.state === "needs_input").sort(newestFirst);
  const rest = tabs.filter((tab) => tab.state !== "needs_input");
  const placed = rest.filter((tab) => rank.has(tab.threadId)).sort((a, b) => rank.get(a.threadId)! - rank.get(b.threadId)!);
  const unplaced = rest.filter((tab) => !rank.has(tab.threadId)).sort(newestFirst);
  return [...asking, ...unplaced, ...placed];
}

/** The island's tabs, in display order on each side (left to right). */
/** The tab a sent message shows until the server lists its run. */
export function pendingRunTab(live: { id: string; runId?: string; threadId?: string | null; prompt: string; startedAt: number }): SpectraRunTab {
  const key = `pending:${live.id}`;
  const title = live.prompt.split("\n")[0].slice(0, 80);
  return {
    _id: key,
    runId: live.runId ?? key,
    threadId: live.threadId ?? key,
    surface: "chat",
    createdAt: live.startedAt,
    updatedAt: live.startedAt,
    run: { _id: key, status: "running", createdAt: live.startedAt, updatedAt: live.startedAt },
    thread: { _id: live.threadId ?? key, title },
  } as unknown as SpectraRunTab;
}

export const isPendingTab = (runId: string) => runId.startsWith("pending:");

export function arrangeTabs(
  tabs: readonly SpectraRunTab[],
  {
    seen,
    held,
    arrangement,
  }: {
    seen: ReadonlySet<string>;
    /** Sides frozen while the user is looking: a tab never moves under the pointer. */
    held?: ReadonlyMap<string, IslandSide>;
    /** How the user arranged the tabs. */
    arrangement?: Arrangement;
  },
) {
  const all: IslandTab[] = [];
  const byThread = new Map<string, SpectraRunTab>();
  // One tab per thread: its latest run.
  for (const tab of tabs) {
    if (tab.hiddenAt) continue;
    const existing = byThread.get(tab.threadId);
    if (!existing || existing.run.updatedAt < tab.run.updatedAt) byThread.set(tab.threadId, tab);
  }
  // With every tab put away, the most recent thread still stands on the rail,
  // so the island is never an empty bar with nothing to go back to.
  if (byThread.size === 0) {
    const latest = tabs.reduce<SpectraRunTab | undefined>((best, tab) => (!best || best.run.updatedAt < tab.run.updatedAt ? tab : best), undefined);
    if (latest) byThread.set(latest.threadId, latest);
  }
  for (const tab of byThread.values()) {
    const model = deriveLiveDockTab(runTabSource(tab));
    const isSeen = seen.has(tab.runId);
    const automaticSide = sideFor(model.state, isSeen);
    all.push({
      runId: tab.runId,
      threadId: tab.threadId,
      ...(tab.workUnitId ? { workId: tab.workUnitId } : {}),
      title: model.title,
      state: model.state,
      caption: model.state === "needs_input" ? model.inputRequest?.kind === "approval" ? "Needs your OK" : "Has a question" : model.semanticStep,
      status: tabStatus(model.state, isSeen),
      side: held?.get(tab.runId) ?? chosenSide(arrangement, tab, model.state) ?? automaticSide,
      automaticSide,
      seen: isSeen,
      updatedAt: tab.run.updatedAt,
      source: tab,
    });
  }
  // In play reads toward the divider, so its nearest tab is the rightmost.
  const play = orderSide(all.filter((tab) => tab.side === "play"), arrangement?.order.play).slice(0, MAX_PLAY).reverse();
  // Done reads away from the divider.
  const done = orderSide(all.filter((tab) => tab.side === "done"), arrangement?.order.done).slice(0, MAX_DONE);
  return { play, done };
}

/** The two sides with one tab moved: to `side`, at `index` in display order (left to right). */
export function previewTabs(play: readonly IslandTab[], done: readonly IslandTab[], runId: string, side: IslandSide, index: number) {
  const moving = play.find((tab) => tab.runId === runId) ?? done.find((tab) => tab.runId === runId);
  if (!moving) return { play: [...play], done: [...done] };
  const next = { play: play.filter((tab) => tab.runId !== runId), done: done.filter((tab) => tab.runId !== runId) };
  const row = next[side];
  row.splice(Math.max(0, Math.min(row.length, index)), 0, { ...moving, side });
  return next;
}

/** Where a dropped tab lands: its side, and that side's threads nearest the divider first, as the store keeps them. */
export function dropTab(play: readonly IslandTab[], done: readonly IslandTab[], runId: string, side: IslandSide, index: number) {
  const next = previewTabs(play, done, runId, side, index);
  const nearestFirst = side === "play" ? [...next.play].reverse() : next.done;
  return { side, order: nearestFirst.map((tab) => tab.threadId) };
}

/**
 * One keyboard step (Alt + arrow): the tab swaps with its neighbour, and the
 * last step before the divider carries it across. Null when it is already at an end.
 */
export function stepTab(play: readonly IslandTab[], done: readonly IslandTab[], runId: string, delta: -1 | 1): { side: IslandSide; index: number } | null {
  const playIndex = play.findIndex((tab) => tab.runId === runId);
  if (playIndex >= 0) {
    if (delta === 1 && playIndex === play.length - 1) return { side: "done", index: 0 };
    const index = playIndex + delta;
    return index < 0 ? null : { side: "play", index };
  }
  const doneIndex = done.findIndex((tab) => tab.runId === runId);
  if (doneIndex < 0) return null;
  // Across the divider, it becomes the nearest tab in play: the rightmost.
  if (delta === -1 && doneIndex === 0) return { side: "play", index: play.length };
  const index = doneIndex + delta;
  return index >= done.length ? null : { side: "done", index };
}

const STATUS_RANK: Record<PrismStatus, number> = { needs: 6, problem: 5, warning: 4, working: 3, done: 2, info: 1, offline: 0 };

/** The one status the prism's dot shows for all of them. */
export function islandStatus(tabs: readonly IslandTab[], { offline = false }: { offline?: boolean } = {}): PrismStatus | null {
  let best: PrismStatus | null = offline ? "offline" : null;
  for (const tab of tabs) {
    if (tab.status && (!best || STATUS_RANK[tab.status] > STATUS_RANK[best])) best = tab.status;
  }
  return best;
}

/** What stands over the island: a menu of its, Threads, a thread's card, a question (or what it was just answered with), or "It's finished". */
export type IslandFront = "menu" | "threads" | "thread" | "question" | "finished";

/**
 * One thing stands over the island at a time (ISLAND.md, "One at a time").
 * What the person opened comes first, then a question, then what only came by:
 * a card shown by pointing at a tab, and what finished. The others wait out of
 * sight, whole, and come back when it is gone. A thread's own card gives way to
 * the question it asks, and what finished waits for a question on the page too.
 */
export function islandFront(up: { menu: boolean; threads: boolean; thread: { threadId: string; pinned: boolean } | null; question: { threadId?: string | null } | null; answered: boolean; finished: boolean; /** The thread on the page asks something there, under the island. */ pageAsks?: boolean }): IslandFront | null {
  if (up.menu) return "menu";
  if (up.threads) return "threads";
  const asks = up.answered || Boolean(up.question);
  if (up.thread && (!asks || (up.thread.pinned && !up.answered && up.question?.threadId !== up.thread.threadId))) return "thread";
  if (asks) return "question";
  return up.finished && !up.pageAsks ? "finished" : null;
}

/** A message sent from here starts work with its own light (it travels into the prism); later starts are someone else's. */
export const SENT_START_MS = 3000;

/**
 * The light the prism lets out when its status changes, if any: a question
 * for you (warm), or work that starts without a message from here, such as an
 * agent or a schedule (spectrum). Endings answer per run, with the notice.
 * `before` is undefined on the first status, which is simply how things are.
 */
export function statusLight(before: PrismStatus | null | undefined, status: PrismStatus | null, sinceSend: number): "needs" | "spectrum" | null {
  if (before === undefined || before === status) return null;
  if (status === "needs") return "needs";
  if (status === "working" && !before && sinceSend > SENT_START_MS) return "spectrum";
  return null;
}

