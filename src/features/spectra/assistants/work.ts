import "server-only";
import { ConvexHarnessBackend } from "@/app/api/spectra/run/harness/convex-backend";
import { convexQuery } from "@/lib/convex-server";
import { artifactTypeLabel } from "../../../../shared/semantic-chunks";
import type { WorkUnitRead } from "../../../../convex/workUnits";
import type { ViewPayload, WorkBrief, WorkCard } from "./contract";
import { inProgress } from "../work-units/work-unit-model";
import { clearlyNamed, holdsAll, matchWork, type Candidate } from "./match";
import { documentRegions } from "./regions";

/*
 * What an outside assistant reaches of the person's: their works, and any
 * artifact they can open themselves. Every function runs as that person, so
 * their own access is what decides.
 */

export const reachableWork = () => convexQuery<object, WorkUnitRead[]>("workUnits:list", {});

export type Opened = { artifactId: string; title: string; type: string; canEdit: boolean };

/** An id as a mention writes it, or as it is. */
const idIn = (given: string) => given.replace(/^spectra:\/\/(?:artifact|work)\//, "");

export async function reachableArtifact(given: string): Promise<{ link: Opened; record: ArtifactRecord }> {
  const artifactId = idIn(given);
  const record = await readRecord(artifactId).catch(() => null);
  if (!record) throw new Error("ASSISTANT_NOT_AVAILABLE: Nothing the user can open has that id. Find it with search or list_library.");
  return { link: { artifactId, title: record.title, type: record.blueprintKey, canEdit: Boolean(record.capabilities?.includes("modify")) }, record };
}

/** Opens an artifact, with the work it belongs to when there is one. */
export async function openingAt(artifactId: string, region?: string): Promise<ViewPayload> {
  const [{ link }, units] = await Promise.all([reachableArtifact(artifactId), reachableWork()]);
  const unit = units.find((each) => each.status === "active" && each.links.some((other) => other.artifactId === link.artifactId));
  return { view: "document", ...(unit ? { work: briefOf(unit) } : {}), document: link, ...(region ? { anchor: region } : {}) };
}

export type ArtifactRecord = { _id: string; blueprintKey: string; title: string; storageHome?: "device"; content?: unknown; capabilities?: string[]; [key: string]: unknown };

export const readRecord = (artifactId: string) => convexQuery<object, ArtifactRecord>("spectraArtifacts:get", { artifactId });

export function cardOf(unit: WorkUnitRead): WorkCard {
  return {
    workUnitId: unit.workUnitId,
    title: unit.title,
    message: unit.cardMessage,
    status: unit.status,
    canOpen: unit.links.length > 0,
    ...(unit.dueDay ? { dueDay: unit.dueDay, ...(unit.dueTime ? { dueTime: unit.dueTime } : {}) } : {}),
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
    options: unit.options.map(({ text }) => text),
    items: unit.links.map(({ artifactId, title, type, role, canEdit }) => ({ artifactId, title, type, role, canEdit })),
  };
}

/** Where a unit opens: the place asked for, else its next step, else its draft. */
export function openingOf(unit: WorkUnitRead, asked?: { artifactId: string; region?: string }): ViewPayload {
  const artifactId = asked?.artifactId ?? unit.next?.artifactId ?? (unit.links.find((link) => link.role === "draft") ?? unit.links[0])?.artifactId;
  const link = unit.links.find((each) => each.artifactId === artifactId);
  // Nothing in it yet: its own page is what there is to open.
  if (!link) return { view: "page", title: unit.title, at: "/library", workUnitId: unit.workUnitId };
  const anchor = asked ? asked.region : unit.next?.anchor;
  return {
    view: "document",
    work: briefOf(unit),
    document: { artifactId: link.artifactId, title: link.title, type: link.type, canEdit: link.canEdit },
    ...(anchor ? { anchor } : {}),
  };
}

const MOST_READ = 12;

const active = (units: WorkUnitRead[]) => inProgress(units).map(cardOf);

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

type Person = { clerkId: string; assistantName: string; timeZone: string };

const libraryOf = (caller: Person) => new ConvexHarnessBackend({ actorClerkId: caller.clerkId, runId: "", executionId: "", prompt: "", timeZone: caller.timeZone, assistantName: caller.assistantName });

export async function findWork(input: { query?: string; reference?: string }, caller: Person): Promise<{ payload: ViewPayload; unit?: WorkUnitRead }> {
  const units = await reachableWork();
  if (input.reference) {
    const reference = idIn(input.reference);
    const unit = units.find((each) => each.workUnitId === reference);
    if (unit) return { payload: openingOf(unit), unit };
    const holding = units.find((each) => each.links.some((link) => link.artifactId === reference));
    if (holding) return { payload: openingOf(holding, { artifactId: reference }), unit: holding };
    const opened = await openingAt(reference).catch(() => null);
    if (opened) return { payload: opened };
  }
  // Reading every document of every work would keep the chat waiting. The ones in progress come first, newest first.
  const near = [...units].sort((left, right) => Number(right.status === "active") - Number(left.status === "active")).slice(0, MOST_READ);
  const match = matchWork(input.query ?? "", await Promise.all(near.map(candidateOf)));
  if (match.state === "one") {
    const unit = units.find((each) => each.workUnitId === match.id)!;
    return { payload: openingOf(unit, match.place), unit };
  }
  const several = match.state === "several" ? match.ids.map((id) => units.find((each) => each.workUnitId === id)!) : [];
  // Most of what they have is in no work. Its name is enough to open it, also before works that only share a word or two with it.
  if (input.query && !several.some((unit) => holdsAll(input.query!, unit.title))) {
    const items = await libraryOf(caller).listLibrary({ query: input.query, limit: 12 }).catch(() => []);
    const named = clearlyNamed(input.query, items.filter((item) => item.kind === "work" && item.artifactId));
    const opened = named && (!several.length || holdsAll(input.query, named.title)) && (await openingAt(named.artifactId!).catch(() => null));
    if (opened) return { payload: opened };
  }
  if (several.length) return { payload: { view: "choose", cards: several.map(cardOf) } };
  return { payload: { view: "none", cards: active(units) } };
}

const MOST_MENTIONS = 12;

/** What someone may mean while typing @: works first, then artifacts by their words. Nothing typed gives the newest. */
export async function findMentions(typed: string, caller: Person) {
  const query = typed.trim();
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const [units, items] = await Promise.all([reachableWork(), libraryOf(caller).listLibrary({ query, limit: MOST_MENTIONS })]);
  const works = units
    .filter((unit) => unit.status === "active" && words.every((word) => `${unit.title} ${unit.goal}`.toLocaleLowerCase().includes(word)))
    .slice(0, 4)
    .map((unit) => ({ uri: `spectra://work/${unit.workUnitId}`, name: unit.title, about: "Work" }));
  const artifacts = items
    .filter((item) => item.kind === "work" && item.artifactId)
    .map((item) => ({ uri: `spectra://artifact/${item.artifactId}`, name: item.title, about: [!item.type || item.type === "resource" ? "File" : artifactTypeLabel(item.type), item.location].filter(Boolean).join(" in ") }));
  return [...works, ...artifacts].slice(0, MOST_MENTIONS);
}
