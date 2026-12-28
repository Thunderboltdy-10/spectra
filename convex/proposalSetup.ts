import type { Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { makeWorkspace } from "./spectraWorkspaces";
import { applyChange, headRow, memoryEnabled } from "./spectraMemory";
import { findPrimaryNode, workspaceIsClass, type OrgNode } from "./orgTreeShared";
import type { vProposalApplied, vProposalStep } from "./proposalSchema";
import { startUnit } from "./workUnits";
import { SETUP_CAPS } from "../shared/proposals";
import { sameWork } from "../shared/context-look";
import { sameWorkspace } from "../shared/same-workspace";

/*
 * The first setup from ChatGPT or Claude (docs/product/PROPOSALS.md): the
 * subjects, works, dates and notes the assistant already knows, on one card.
 * A proposal of its own kind, so it waits, is answered and undone like any.
 */

type Step = Infer<typeof vProposalStep>;
type Applied = Infer<typeof vProposalApplied>;
type Owner = { accountId: Id<"accounts">; schoolId: Id<"schools"> };
export type SetUpWhat = {
  subjects: Array<{ name: string; color?: string }>;
  works: Array<{ title: string; goal?: string; dueDay?: string; /** The first small step. */ next?: string; /** What belongs to it already. */ artifactIds?: string[] }>;
  dates: Array<{ title: string; startAt: number; allDay: boolean; timezone: string; task: boolean }>;
  facts: string[];
};

const INKS = ["blue", "green", "orange", "violet", "red", "yellow"] as const;
const DAY_MS = 24 * 60 * 60 * 1_000;
const tidy = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);
const plain = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Each name once, tidied, and none that is empty. */
function distinct<T>(rows: readonly T[], nameOf: (row: T) => string) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const name = plain(nameOf(row));
    return Boolean(name) && !seen.has(name) && Boolean(seen.add(name));
  });
}

async function workspacesOf(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">) {
  const nodes = await ctx.db
    .query("orgNodes")
    .withIndex("by_account_kind_source", (q) => q.eq("accountId", accountId).eq("kind", "workspace"))
    .take(300);
  return (
    await Promise.all(
      nodes.map(async (node) => {
        const id = node.deletedAt === undefined && node.sourceId ? ctx.db.normalizeId("spectraWorkspaces", node.sourceId) : null;
        const workspace = id ? await ctx.db.get(id) : null;
        return workspace?.status === "active" ? { id: String(node._id), node, title: node.name, isClass: workspaceIsClass(workspace) } : null;
      }),
    )
  ).filter((entry) => entry !== null);
}

const datesNear = async (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, startAt: number) =>
  (
    await ctx.db
      .query("calendarItems")
      .withIndex("by_account_start", (q) => q.eq("ownerAccountId", accountId).gte("startAt", startAt - DAY_MS).lte("startAt", startAt + DAY_MS))
      .take(100)
  ).filter((item) => item.status === "active");

/** What isn't in Spectra yet of what the assistant knows. */
export async function setUpSteps(ctx: MutationCtx, owner: Owner, given: SetUpWhat): Promise<Step[]> {
  const steps: Step[] = [];
  const there = await workspacesOf(ctx, owner.accountId);
  const subjects = distinct(given.subjects, ({ name }) => name).filter(({ name }) => !sameWorkspace(there, name));
  for (const [at, { name, color }] of subjects.slice(0, SETUP_CAPS.subjects).entries()) {
    const ink = INKS.find((each) => each === color?.trim().toLowerCase()) ?? INKS[at % INKS.length]!;
    steps.push({ kind: "workspace", key: `subject${at + 1}`, name: tidy(name, 80), color: `var(--ink-${ink})` });
  }

  const units = (
    await ctx.db
      .query("workUnits")
      .withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", owner.accountId))
      .order("desc")
      .take(60)
  ).filter((unit) => !unit.removedAt);
  const works = distinct(given.works, ({ title }) => title).filter(({ title }) => !units.some((unit) => sameWork(unit.title, title)));
  for (const [at, { title, goal, dueDay, next, artifactIds = [] }] of works.slice(0, SETUP_CAPS.works).entries())
    steps.push({ kind: "work", key: `work${at + 1}`, title: tidy(title, 120), goal: tidy(goal ?? "", 400) || tidy(title, 120), artifactIds: artifactIds.flatMap((id) => ctx.db.normalizeId("spectraArtifacts", id) ?? []).slice(0, 12), ...(/^\d{4}-\d{2}-\d{2}$/.test(dueDay ?? "") ? { dueDay } : {}), ...(next?.trim() ? { next: { text: tidy(next, 160) } } : {}) });

  // A work already says when it is due: the same thing again as a date would only be there twice.
  const due = new Set([...works, ...units].filter((work) => work.dueDay).map((work) => plain(work.title)));
  const dates = distinct(given.dates, ({ title, startAt }) => `${title} ${startAt}`).sort((a, b) => a.startAt - b.startAt);
  let count = 0;
  for (const date of dates) {
    if (count >= SETUP_CAPS.dates) break;
    if (due.has(plain(date.title)) || !Number.isFinite(date.startAt)) continue;
    if ((await datesNear(ctx, owner.accountId, date.startAt)).some((item) => plain(item.title) === plain(date.title))) continue;
    count += 1;
    steps.push({ kind: "date", key: `date${count}`, title: tidy(date.title, 200), startAt: date.startAt, allDay: date.allDay, timezone: date.timezone, task: date.task });
  }

  if (await memoryEnabled(ctx, owner.accountId)) {
    const head = await headRow(ctx, owner.accountId);
    const known = plain(`${head?.about ?? ""} ${head?.preferences ?? ""}`);
    const facts = distinct(given.facts, (text) => text).filter((text) => !known.includes(plain(text)));
    for (const [at, text] of facts.slice(0, SETUP_CAPS.facts).entries()) steps.push({ kind: "fact", key: `fact${at + 1}`, text: tidy(text, 200) });
  }
  return steps;
}

/** The setup as its card draws it. */
export function readSetUp(row: Doc<"proposals">) {
  const of = <Kind extends Step["kind"]>(kind: Kind) => row.steps.filter((step): step is Extract<Step, { kind: Kind }> => step.kind === kind);
  return {
    assistantName: row.assistantName ?? "ChatGPT",
    subjects: of("workspace").map(({ key, name, color }) => ({ key, name, color })),
    works: of("work").map(({ key, title, goal, dueDay }) => ({ key: key ?? "work", title, ...(goal !== title ? { goal } : {}), ...(dueDay ? { dueDay } : {}) })),
    dates: of("date").map(({ key, title, startAt, allDay, timezone, task }) => ({ key, title, startAt, allDay, timezone, task })),
    facts: of("fact").map(({ key, text }) => ({ key, text })),
  };
}
export type SetUpRead = ReturnType<typeof readSetUp>;

/** How much of it was added, for the line the answer leaves. */
export const addedBy = ({ made, setUp }: Applied) => ({
  subjects: made.filter(({ found }) => !found).length,
  works: setUp?.workUnitIds.length ?? 0,
  dates: setUp?.itemIds.length ?? 0,
  facts: setUp?.facts.length ?? 0,
});

/** Adds everything that wasn't left out. What turned up in the meantime is used, never made twice. */
export async function applySetUp(ctx: MutationCtx, owner: Owner, row: Doc<"proposals">, out: ReadonlySet<string>): Promise<Applied> {
  const setUp: NonNullable<Applied["setUp"]> = { workUnitIds: [], itemIds: [], facts: [] };
  const applied: Applied = { made: [], moved: [], renamed: [], setUp };
  const there = await workspacesOf(ctx, owner.accountId);
  const now = Date.now();
  for (const step of row.steps) {
    if ("key" in step && step.key && out.has(step.key)) continue;
    if (step.kind === "workspace") {
      const twin: OrgNode | undefined = sameWorkspace(there, step.name)?.node;
      const node = twin ?? (await findPrimaryNode(ctx, owner.accountId, "workspace", await makeWorkspace(ctx, { title: step.name, ...(step.color ? { color: step.color } : {}) })));
      if (node) applied.made.push({ key: step.key, nodeId: node._id, found: Boolean(twin) });
    } else if (step.kind === "work") {
      const workUnitId = await startUnit(ctx, { title: step.title, goal: step.goal, links: step.artifactIds.map((artifactId) => ({ artifactId })), ...(step.dueDay ? { dueDay: step.dueDay } : {}) }, `proposal:${row._id}:${step.key}`);
      if (step.next) await ctx.db.patch(workUnitId, { next: step.next });
      setUp.workUnitIds.push(workUnitId);
    } else if (step.kind === "date") {
      if ((await datesNear(ctx, owner.accountId, step.startAt)).some((item) => plain(item.title) === plain(step.title))) continue;
      setUp.itemIds.push(
        await ctx.db.insert("calendarItems", {
          ownerAccountId: owner.accountId,
          schoolId: owner.schoolId,
          kind: step.task ? "task" : "personal_event",
          title: step.title,
          startAt: step.startAt,
          ...(step.allDay && !step.task ? { endAt: step.startAt + DAY_MS } : {}),
          allDay: step.allDay,
          timezone: step.timezone,
          timePrecision: "exact",
          status: "active",
          sourceLocked: false,
          linkedArtifactIds: [],
          revision: 1,
          createdBy: "ai",
          createdAt: now,
          updatedAt: now,
        }),
      );
    } else if (step.kind === "fact" && (await memoryEnabled(ctx, owner.accountId))) {
      // A full file refuses the line; the rest of the setup still goes in.
      const before = (await headRow(ctx, owner.accountId))?.about ?? "";
      const kept = await applyChange(ctx, owner, { file: "about", add: step.text });
      if (kept.ok && !before.toLowerCase().includes(step.text.toLowerCase())) setUp.facts.push(step.text);
    }
  }
  return applied;
}

/** Takes back what a setup added beside its workspaces, as far as the person hasn't built on it. */
export async function undoSetUp(ctx: MutationCtx, owner: Owner, { workUnitIds, itemIds, facts }: NonNullable<Applied["setUp"]>) {
  const now = Date.now();
  for (const id of workUnitIds) {
    const unit = await ctx.db.get(id);
    if (unit && !unit.removedAt && unit.revision === 1) await ctx.db.patch(id, { removedAt: now });
  }
  for (const id of itemIds) {
    const item = await ctx.db.get(id);
    if (item?.status === "active" && item.revision === 1) await ctx.db.patch(id, { status: "removed", revision: 2, updatedAt: now });
  }
  // A line they have reworded since is theirs.
  for (const text of facts) await applyChange(ctx, owner, { file: "about", find: text, replace: "" });
}
