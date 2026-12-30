import type { WorkUnitRead } from "../../../../convex/workUnits";
import type { PresentedWorkType } from "../artifacts/presentation";
import { validateWorkbenchTree, type WorkbenchNode } from "../workbench/layout/split-tree";

export type { WorkUnitRead };
export type WorkRole = WorkUnitRead["links"][number]["role"];

/** Its groups, in the order they are read. "Material" is the rest, and needs no name when it is all there is. */
export const ROLES: readonly { role: WorkRole; title: string; one: string }[] = [
  { role: "draft", title: "Draft", one: "The draft" },
  { role: "criteria", title: "Criteria", one: "What it is judged by" },
  { role: "evidence", title: "Evidence", one: "Evidence" },
  { role: "practice", title: "Practice", one: "Practice" },
  { role: "material", title: "Everything else", one: "Just material" },
];

export function groupsOf(links: WorkUnitRead["links"]) {
  const groups = ROLES.map(({ role, title }) => ({ role, title, links: links.filter((link) => link.role === role) })).filter((group) => group.links.length);
  return groups.length === 1 && groups[0]!.role === "material" ? [{ ...groups[0]!, title: "" }] : groups;
}

/** Something in a work as a card draws it. */
export const paperOf = (link: WorkUnitRead["links"][number]) => ({
  _id: String(link.artifactId),
  blueprintKey: link.type as PresentedWorkType,
  updatedAt: link.updatedAt,
  title: link.title,
  nativeFormat: link.nativeFormat,
});

/** Two stand out of a card; the rest are a hover away. */
export const CARD_PAPERS = 2;

/** Those to show on its card: the draft first, then what was touched last. */
export function facesOf(links: WorkUnitRead["links"], shown = CARD_PAPERS) {
  const ordered = [...links].sort((a, b) => Number(b.role === "draft") - Number(a.role === "draft") || b.updatedAt - a.updatedAt);
  return { faces: ordered.slice(0, shown), more: Math.max(0, ordered.length - shown) };
}

function layoutOf(text: string | undefined): WorkbenchNode | null {
  if (!text) return null;
  try {
    const layout = JSON.parse(text) as WorkbenchNode;
    return layout && typeof layout === "object" && !validateWorkbenchTree(layout).length ? layout : null;
  } catch {
    return null;
  }
}

/**
 * Where Continue goes (docs/product/WORK.md, "What Continue does"): the next
 * step when it names a place, else what was open last, else the draft or what
 * was touched last, beside the work's own page.
 */
export function resumeOf(unit: Pick<WorkUnitRead, "links" | "next" | "arrangement">) {
  const { arrangement, next } = unit;
  // Something let go of since it was left does not come back with it.
  const left = (arrangement?.open ?? []).map(String);
  const kept = left.filter((id) => unit.links.some((link) => String(link.artifactId) === id));
  const target = next?.artifactId ? String(next.artifactId) : null;
  const fallback = facesOf(unit.links, 1).faces[0];
  return {
    /** The one to go on in. */
    front: target ?? kept[0] ?? (fallback ? String(fallback.artifactId) : null),
    /** Only what was laid side by side: that took arranging. One alone opens again with a press. */
    open: kept.length > 1 ? kept : [],
    layout: kept.length > 1 && kept.length === left.length ? layoutOf(arrangement?.layout) : null,
    side: arrangement?.side ?? [],
    thread: arrangement?.thread ?? null,
    reveal: target && next?.anchor ? next.anchor : null,
  };
}

const sentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);
/** More than this does not fit the card's three lines. */
const CARD_WORDS = 150;

/** The card's one text: what was done last, then what comes next. When both don't fit, what comes next. */
export function cardLine(unit: Pick<WorkUnitRead, "links" | "next" | "cardMessage" | "told" | "status">) {
  const touched = [...unit.links].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const last = unit.told ? sentence(/^.+?[.!?](?=\s|$)/.exec(unit.cardMessage)?.[0] ?? unit.cardMessage) : touched ? `You last changed ${touched.title}.` : "Nothing in it yet.";
  const next = unit.next && unit.status === "active" ? sentence(unit.next.text) : "";
  return { last: next && last.length + next.length > CARD_WORDS ? "" : last, next };
}

/** One way to go on with a work. The first is what Continue does. */
export type WorkWay = {
  key: string;
  title: string;
  why?: string;
  /** The type it is drawn as, and what the press says. */
  type: string;
  action: "Continue" | "Do this" | "Open" | "Ask";
} & ({ kind: "next" } | { kind: "option"; text: string } | { kind: "open"; artifactId: string } | { kind: "ask"; prompt: string });

const WAYS = 4;

/**
 * The ways to go on (docs/product/WORK.md, "What next"): its next step, the
 * others kept with it, then what the work itself makes worth doing. Only real
 * ones: a work with nothing else to it has just the one.
 *
 * What a press asks is said in the person's name. In a shared work the others
 * write its steps, questions and titles, so there it only points at them:
 * Spectra reads them in the work, as the words of whoever wrote them.
 */
export function waysOn(unit: WorkUnitRead, daysLeft: number | null): WorkWay[] {
  const typeOf = (artifactId: string | undefined) => unit.links.find((link) => link.artifactId === artifactId)?.type ?? "document";
  const by = (role: WorkRole) => unit.links.find((link) => link.role === role);
  const lead = facesOf(unit.links, 1).faces[0];
  const draft = by("draft");
  const criteria = by("criteria");
  const practice = by("practice");
  const ours = !unit.shared;
  const work = ours ? `"${unit.title}"` : "this work";
  const ways: WorkWay[] = [];
  if (unit.next) ways.push({ key: "next", kind: "next", title: unit.next.text, why: unit.next.why, type: typeOf(unit.next.artifactId), action: "Continue" });
  else if (lead) ways.push({ key: "next", kind: "next", title: `Continue ${lead.title}`, type: lead.type, action: "Continue" });
  const ready = unit.links.find((link) => link.suggested);
  if (ready?.suggested)
    ways.push({ key: "suggested", kind: "open", artifactId: String(ready.artifactId), title: `Look at ${ready.suggested.waiting} ${ready.suggested.waiting === 1 ? "suggestion" : "suggestions"} in ${ready.title}`, why: ready.suggested.why ?? (ready.suggested.prepared ? "Spectra read it while you were away." : undefined), type: ready.type, action: "Open" });
  for (const option of unit.options) ways.push({ key: `option:${option.text}`, kind: "option", text: option.text, title: option.text, why: option.why, type: typeOf(option.artifactId), action: "Do this" });
  if (unit.openQuestions[0])
    ways.push({ key: "question", kind: "ask", title: unit.openQuestions[0], why: "Still open. Think it through with Spectra.", type: "thread_reference", action: "Ask", prompt: ours ? `Help me settle this for ${work}: ${unit.openQuestions[0]}` : "Help me settle the first open question of this work." });
  if (draft && (criteria || unit.criteria.length))
    ways.push({ key: "criteria", kind: "ask", title: "Check the draft against what it is judged by", why: criteria?.title ?? unit.criteria.join(", "), type: draft.type, action: "Ask", prompt: `Check ${ours ? draft.title : "the draft of this work"} against ${!ours ? "what it is judged by" : criteria ? criteria.title : `its criteria (${unit.criteria.join("; ")})`} and tell me what is still missing, most important first. Don't change it yet.` });
  if (practice) ways.push({ key: "practice", kind: "open", artifactId: String(practice.artifactId), title: `Practise with ${practice.title}`, type: practice.type, action: "Open" });
  if (!unit.next || (daysLeft !== null && daysLeft > 2 && ways.length < 3))
    ways.push({
      key: "plan",
      kind: "ask",
      title: daysLeft !== null && daysLeft > 2 ? "Plan the days until it is due" : "Work out the next step",
      type: "planner_task",
      action: "Ask",
      prompt: daysLeft !== null && daysLeft > 2 ? `Plan the ${daysLeft} days I have left for ${work}: a short step for each day that has room, looking at my calendar.` : `Look at ${work} and tell me what to do next, and why.`,
    });
  if (ways.length < 2)
    ways.push({ key: "else", kind: "ask", title: "Ask what else would help", type: "thread_reference", action: "Ask", prompt: `Look at everything in ${work} and suggest three different things worth doing next, with a short reason for each.` });
  return ways.slice(0, WAYS);
}

/** What went wrong, in the server's own words when they were written for a person. */
export function workFailure(error: unknown, fallback: string) {
  const said = /(?:WORK|THREAD|HELPER)_[A-Z_]+: ([^\n]+?)(?:\s+at |\n|$)/.exec(error instanceof Error ? error.message : String(error));
  return said?.[1] ?? fallback;
}

/** What was worked on last stands first, the same order wherever works are listed. `also` are finished ones that still have their place among them. */
export function inProgress(units: readonly WorkUnitRead[], also: (id: string) => boolean = () => false) {
  return units.filter((unit) => unit.status === "active" || also(String(unit.workUnitId))).sort((a, b) => b.workedAt - a.workedAt);
}

/** How long a finished work stays under the ones in progress before it goes in with the completed. */
export const STAYS_MS = 3 * 86_400_000;

/**
 * Works as they are listed: the ones in progress, under them what was finished
 * in the last three days, and apart the rest that is completed, latest first.
 * One whose finish has not been seen keeps its place until it has (`waiting`);
 * one seen just now stays in sight however long ago it was finished (`seen`).
 */
export function shelved(units: readonly WorkUnitRead[], { finishedAt = {}, now, waiting = {}, seen = {} }: { finishedAt?: Readonly<Record<string, number>>; now: number; waiting?: Readonly<Record<string, unknown>>; seen?: Readonly<Record<string, unknown>> }) {
  const idOf = (unit: WorkUnitRead) => String(unit.workUnitId);
  const at = (unit: WorkUnitRead) => finishedAt[idOf(unit)] ?? unit.updatedAt;
  const done = units.filter((unit) => unit.status === "completed" && !waiting[idOf(unit)]).sort((a, b) => at(b) - at(a));
  const recent = (unit: WorkUnitRead) => Boolean(seen[idOf(unit)]) || now - at(unit) < STAYS_MS;
  return { going: [...inProgress(units, (id) => Boolean(waiting[id])), ...done.filter(recent)], completed: done.filter((unit) => !recent(unit)) };
}
