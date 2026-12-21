import "server-only";
import { convexQuery } from "@/lib/convex-server";
import type { WorkUnitRead } from "../../../../convex/workUnits";
import type { ViewPayload, WorkBrief, WorkCard } from "./contract";
import { matchWork, type Candidate } from "./match";
import { documentRegions } from "./regions";

/*
 * What an outside assistant may reach during this experiment: the person's
 * synthetic work units and the documents those link, nothing else of theirs.
 * Every function runs as that person, so their own access is checked too.
 */

export async function reachableWork() {
  const units = await convexQuery<object, WorkUnitRead[]>("workUnits:list", {});
  return units.filter((unit) => unit.fixture);
}

export async function reachableArtifact(artifactId: string) {
  const units = await reachableWork();
  const unit = units.find((each) => each.links.some((link) => link.artifactId === artifactId));
  if (!unit) throw new Error("ASSISTANT_NOT_AVAILABLE: Nothing you can open here has that id. Find it with resume_work.");
  return { unit, link: unit.links.find((each) => each.artifactId === artifactId)! };
}

export type ArtifactRecord = { _id: string; blueprintKey: string; title: string; storageHome?: "device"; content?: unknown; [key: string]: unknown };

export const readRecord = (artifactId: string) => convexQuery<object, ArtifactRecord>("spectraArtifacts:get", { artifactId });

export function cardOf(unit: WorkUnitRead): WorkCard {
  return {
    workUnitId: unit.workUnitId,
    title: unit.title,
    message: unit.cardMessage,
    status: unit.status,
    canOpen: unit.links.length > 0,
    ...(unit.dueDay ? { dueDay: unit.dueDay } : {}),
    ...(unit.next ? { next: unit.next.text } : {}),
  };
}

export function briefOf(unit: WorkUnitRead): WorkBrief {
  return {
    ...cardOf(unit),
    revision: unit.revision,
    goal: unit.goal,
    ...(unit.why ? { why: unit.why } : {}),
    criteria: unit.criteria,
    decisions: unit.decisions,
    openQuestions: unit.openQuestions,
    items: unit.links.map(({ artifactId, title, type, role, canEdit }) => ({ artifactId, title, type, role, canEdit })),
  };
}

/** Where a unit opens: the place asked for, else its next step, else its draft. */
export function openingOf(unit: WorkUnitRead, asked?: { artifactId: string; region?: string }): ViewPayload {
  const artifactId = asked?.artifactId ?? unit.next?.artifactId ?? (unit.links.find((link) => link.role === "draft") ?? unit.links[0])?.artifactId;
  const link = unit.links.find((each) => each.artifactId === artifactId);
  if (!link) return { view: "none", cards: [cardOf(unit)] };
  const anchor = asked ? asked.region : unit.next?.anchor;
  return {
    view: "document",
    work: briefOf(unit),
    document: { artifactId: link.artifactId, title: link.title, canEdit: link.canEdit },
    ...(anchor ? { anchor } : {}),
  };
}

const active = (units: WorkUnitRead[]) => units.filter((unit) => unit.status === "active").map(cardOf);

export async function homeView(): Promise<ViewPayload> {
  return { view: "home", cards: active(await reachableWork()) };
}

async function candidateOf(unit: WorkUnitRead): Promise<Candidate> {
  const documents = await Promise.all(
    unit.links
      .filter((link) => link.type === "document")
      .slice(0, 4)
      .map(async ({ artifactId }) => {
        const record = await readRecord(artifactId).catch(() => null);
        return { artifactId, regions: record?.content ? documentRegions(record.content) : [] };
      }),
  );
  return {
    id: unit.workUnitId,
    active: unit.status === "active",
    title: unit.title,
    about: [unit.goal, unit.cardMessage, unit.why, unit.next?.text, ...unit.decisions.map(({ choice }) => choice), ...unit.links.map(({ title }) => title)]
      .filter(Boolean)
      .join(". "),
    documents,
  };
}

export async function findWork(input: { query?: string; reference?: string }): Promise<{ payload: ViewPayload; unit?: WorkUnitRead }> {
  const units = await reachableWork();
  if (input.reference) {
    const unit = units.find((each) => each.workUnitId === input.reference);
    if (unit) return { payload: openingOf(unit), unit };
    const holding = units.find((each) => each.links.some((link) => link.artifactId === input.reference));
    if (holding) return { payload: openingOf(holding, { artifactId: input.reference }), unit: holding };
  }
  const match = matchWork(input.query ?? "", await Promise.all(units.map(candidateOf)));
  if (match.state === "one") {
    const unit = units.find((each) => each.workUnitId === match.id)!;
    return { payload: openingOf(unit, match.place), unit };
  }
  if (match.state === "several")
    return { payload: { view: "choose", cards: match.ids.map((id) => cardOf(units.find((each) => each.workUnitId === id)!)) } };
  return { payload: { view: "none", cards: active(units) } };
}
