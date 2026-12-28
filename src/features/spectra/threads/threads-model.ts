import type { SpectraThread } from "../data/api";
import type { ListedWork } from "./work-list";
import { plainTextFromStored } from "../rich-content/adapters";

/*
 * The threads view's groups (SHELL.md, "The threads view"): what is moving,
 * what the user pinned, what is recent by day, and the artifacts several
 * conversations touched. Plain data, so the view only renders.
 */

export type ThreadGroup = { key: string; title: string; threads: SpectraThread[] };

const DAY = 86_400_000;
export const RECENT_LIMIT = 40;
const ARTIFACT_GROUPS = 4;

const lastTouched = (thread: SpectraThread) => thread.lastMessageAt ?? thread.updatedAt;

function startOfDay(at: number) {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** "Today", "Yesterday", "This week" or "Earlier", by the user's calendar days. */
export function dayGroup(at: number, now: number) {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "This week";
  return "Earlier";
}

export function groupThreads(
  threads: readonly SpectraThread[],
  { activeIds = new Set<string>(), now = Date.now(), artifacts = true }: { activeIds?: ReadonlySet<string>; now?: number; /** By work already, what several threads touched is said by the work. */ artifacts?: boolean } = {},
): ThreadGroup[] {
  const live = threads.filter((thread) => thread.status === "active").sort((a, b) => lastTouched(b) - lastTouched(a));
  const active = live.filter((thread) => activeIds.has(thread._id));
  const pinned = live.filter((thread) => thread.pinned && !activeIds.has(thread._id));
  const rest = live.filter((thread) => !thread.pinned && !activeIds.has(thread._id)).slice(0, RECENT_LIMIT);

  const groups: ThreadGroup[] = [];
  if (active.length) groups.push({ key: "active", title: "Active", threads: active });
  if (pinned.length) groups.push({ key: "pinned", title: "Pinned", threads: pinned });
  const byDay = new Map<string, SpectraThread[]>();
  for (const thread of rest) {
    const day = dayGroup(lastTouched(thread), now);
    byDay.set(day, [...(byDay.get(day) ?? []), thread]);
  }
  for (const day of ["Today", "Yesterday", "This week", "Earlier"]) {
    const rows = byDay.get(day);
    if (rows?.length) groups.push({ key: `day:${day}`, title: day, threads: rows });
  }

  if (!artifacts) return groups;
  // Artifacts that more than one conversation worked on, busiest first.
  const byArtifact = new Map<string, { title: string; threads: SpectraThread[] }>();
  for (const thread of live) {
    for (const artifact of thread.contexts?.artifacts ?? []) {
      const entry = byArtifact.get(artifact.id) ?? { title: artifact.title, threads: [] };
      entry.threads.push(thread);
      byArtifact.set(artifact.id, entry);
    }
  }
  const shared = [...byArtifact.entries()]
    .filter(([, entry]) => entry.threads.length > 1)
    .sort((a, b) => b[1].threads.length - a[1].threads.length || lastTouched(b[1].threads[0]) - lastTouched(a[1].threads[0]))
    .slice(0, ARTIFACT_GROUPS);
  for (const [id, entry] of shared) groups.push({ key: `artifact:${id}`, title: entry.title, threads: entry.threads });
  return groups;
}

/** A work in a list of threads: one row, whatever was said about it in however many conversations. */
export type WorkRow = { id: string; title: string; done: boolean; at: number; threadId?: string; thread?: SpectraThread; earlier: SpectraThread[] };

/**
 * Threads by work: every work once, last worked on first, holding its one chat
 * and the conversations from before; then the threads that belong to none. A
 * work's own are never among those, also while the work itself isn't read yet.
 */
export function groupByWork(threads: readonly SpectraThread[], works: readonly ListedWork[]): { works: WorkRow[]; loose: SpectraThread[] } {
  const live = threads.filter((thread) => thread.status === "active" && thread.workRole !== "helper").sort((a, b) => lastTouched(b) - lastTouched(a));
  const rows = new Map<string, WorkRow>(works.map((work) => [work.id, { id: work.id, title: work.title, done: work.done, at: work.workedAt, threadId: work.threadId, earlier: [] }]));
  const loose: SpectraThread[] = [];
  for (const thread of live) {
    const row = thread.workUnitId ? rows.get(thread.workUnitId) : undefined;
    if (!row) {
      if (!thread.workUnitId) loose.push(thread);
    }
    else if (thread.workRole === "main") {
      row.thread = thread;
      row.threadId = thread._id;
      row.at = Math.max(row.at, lastTouched(thread));
    } else row.earlier.push(thread);
  }
  return { works: [...rows.values()].sort((a, b) => b.at - a.at), loose };
}

/** Words-only matching for when the semantic layer has nothing (offline, or too short a query). */
export function matchThreads(threads: readonly SpectraThread[], query: string) {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return threads.filter((thread) => {
    const text = [thread.title, thread.summaryShort, thread.previewText, ...(thread.contexts?.artifacts ?? []).map((artifact) => artifact.title)]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

// A thread still wearing the name it was born with says nothing about itself.
const PLACEHOLDER_TITLE = /^(new (conversation|thread|chat)|untitled)\b/i;
const HEADING_LENGTH = 72;

/**
 * What a row shows: the thread's own title, or, while it still has the name
 * it was born with, the start of what it is about, so a list of new threads
 * does not read as one name over and over.
 */
export function threadHeading(title: string, summary: string): { title: string; summary: string | null } {
  if (!PLACEHOLDER_TITLE.test(title.trim()) || !summary) return { title, summary: summary || null };
  const sentence = summary.split(/(?<=[.!?])\s/)[0]!.trim();
  const heading = sentence.length > HEADING_LENGTH ? `${sentence.slice(0, HEADING_LENGTH).replace(/\s+\S*$/, "")}…` : sentence;
  const rest = summary.slice(sentence.length).trim();
  return { title: heading, summary: rest || null };
}

/** A thread's name where it is named alone (a header, the rail, Home): the one its row shows. */
export function threadName(thread: Pick<SpectraThread, "title" | "summaryShort" | "previewText">) {
  return threadHeading(thread.title, plainTextFromStored(thread.summaryShort || thread.previewText || "")).title;
}

/** The first class workspace a thread worked in, by the name Spectra gave it. */
export function threadClass<Identity>(thread: SpectraThread, named: (name: string) => Identity | null): Identity | null {
  for (const workspace of thread.contexts?.workspaces ?? []) {
    const identity = named(workspace.title);
    if (identity) return identity;
  }
  return null;
}
