import type { ActorIdentity, InteractionState } from "@/features/spectra/collaboration/interaction-model";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { fn, type ShowcaseWorld } from "@/features/spectra/showcase/showcase-provider";
import { TODAY } from "../../world/story";
import { StoryWorld } from "../../world/world";
import { SUBJECTS, type Subject, type SubjectId } from "../film/subjects";
import type { Edit } from "./reel";

/*
 * The student's draft in the format Spectra keeps documents in, so it opens in
 * the app's own editor, and what the student and Spectra write in it.
 */

const YOU: ActorIdentity = { clientId: "story-you", kind: "human", name: "You", accountId: "you-8" };
const SPECTRA: ActorIdentity = { clientId: "story-spectra", kind: "ai", name: "Spectra", accountId: "spectra" };

export type Take = Edit & { on: "typed" | "found"; during: [from: number, to: number] };
export type DraftStory = { work: SpectraArtifact; takes: Take[] };

type Words = { opening?: string; point: string; own?: string };
const block = (id: string, type: string, text: string, attrs?: Record<string, unknown>) => ({ id, type, text, ...(attrs ? { attrs } : {}) });

export const draftId = (id: SubjectId) => `${id}-draft`;
/** The opening once Spectra has made it clearer. */
export const clearer = ({ draft }: Subject) => draft.opening.replace(draft.clearer[0], draft.clearer[1]);

function storyOf(subject: Subject): DraftStory {
  const { draft } = subject;
  const page = ({ opening = draft.opening, point, own = "" }: Words) => ({
    blocks: [block("title", "heading", draft.heading, { level: 1 }), block("opening", "paragraph", opening), block("point", "paragraph", point), block("own", "paragraph", own)],
    // A sheet small enough to read in a window.
    pageSetup: { size: "a5", orientation: "portrait", margins: "narrow" },
  });
  const had = draft.before;
  const typed = had + draft.typed;
  const found = typed + draft.found;
  const start = page({ point: had });
  const mine = page({ point: typed });
  const take = (actor: ActorIdentity, on: Take["on"], seed: string, from: unknown, to: unknown, during: Take["during"]): Take => ({ actor, on, seed: `${subject.id}-${seed}`, from, to, during });
  return {
    work: {
      _id: draftId(subject.id),
      blueprintKey: "document",
      title: subject.work,
      content: start,
      tags: [],
      status: "active",
      createdAt: TODAY - 86_400_000,
      updatedAt: TODAY,
      placements: [],
      placementStatus: "inbox",
      ownership: "owned",
      accessLevel: "modify",
      capabilities: ["read", "modify", "share", "delete", "use", "comment"],
    } as unknown as SpectraArtifact,
    takes: [
      take(YOU, "typed", "typed", start, mine, [0, 1]),
      take(SPECTRA, "found", "found", mine, page({ point: found }), [0, 0.46]),
      take(YOU, "found", "own", mine, page({ point: typed, own: draft.own }), [0.34, 0.8]),
      take(SPECTRA, "found", "opening", page({ point: found }), page({ opening: clearer(subject), point: found }), [0.5, 1]),
    ],
  };
}

/** The agent that checks the draft, as somebody in the document; its account gives it the orange of its card. */
export const agentOf = ({ id, agents }: Subject): ActorIdentity => ({ clientId: `${id}-reader`, kind: "ai", name: agents.reader.name, accountId: "reader-3" });

/** It has the words its first or second comment is about. */
export function agentAt(subject: Subject, content: unknown, which: number): InteractionState | null {
  const note = subject.agents.reader.notes[which - 1];
  const block = note && (content as { blocks: { id: string; text: string }[] }).blocks.find(({ text }) => text.includes(note.on));
  if (!block) return null;
  const from = block.text.indexOf(note.on);
  return {
    v: 2,
    actor: agentOf(subject),
    act: { kind: "select", span: { anchor: { offset: from }, head: { offset: from + note.on.length } } },
    lifecycle: "active",
    target: { artifactId: draftId(subject.id), path: `/blocks/id:${block.id}/text`, primitive: "richtext" },
    note: "Reading",
    at: 0,
  } as InteractionState;
}

/** The stand-in student's Spectra, with the draft of each subject in it. */
export class Desk {
  readonly world = new StoryWorld();
  readonly drafts = Object.fromEntries(SUBJECTS.map((subject) => [subject.id, storyOf(subject)])) as Record<SubjectId, DraftStory>;

  constructor() {
    for (const { work } of Object.values(this.drafts)) this.world.file(work);
  }

  showcase(): ShowcaseWorld {
    const base = this.world.showcase();
    const session = {
      account: { accountId: "you", email: "you@school.example", emailVerified: true, name: "You", status: "active", platformOperator: false },
      memberships: [],
      catalog: { accountId: "you", schoolId: "school", membershipId: "membership-you" },
      bridgePaired: false,
    };
    return {
      ...base,
      queries: { ...base.queries, [fn("identity", "session")]: () => session },
      mutations: { ...base.mutations, [fn("semantic", "related")]: () => ({ results: [], mode: "keyword", cached: true, tookMs: 0 }) },
    };
  }
}
