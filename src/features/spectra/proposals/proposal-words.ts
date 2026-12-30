import type { IconName } from "@/components/icons";
import type { ProposalRead } from "../../../../convex/proposals";
import type { Answered } from "./use-proposals";

const listed = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

const count = (many: number) => (many === 1 ? "1 item" : `${many} items`);

export const itemsWords = count;

/** What a kind of place is called to people: the code's workspace is their space. */
export const placeWord = (kind: string) => (kind === "workspace" ? "space" : kind);

/** One that is folded to a line: what it would do, and why or on what it builds. */
export function proposalLine({ places, works, renames, needs, why, title, setUp }: ProposalRead): { icon: IconName; does: string; about: string } {
  if (setUp) return { icon: "agent", does: setUp.assistantName === "Spectra" ? "Ready from what you brought in" : `Set up from ${setUp.assistantName}`, about: addedWords({ subjects: setUp.subjects.length, works: setUp.works.length, dates: setUp.dates.length, facts: setUp.facts.length }) };
  const about = needs.length ? `Builds on ${needs[0]!.title}` : (why ?? "");
  if (works.length > 1) return { icon: "work", does: `What you're working on: ${works.length} things`, about };
  const made = places.find((place) => place.isNew);
  if (made) return { icon: made.kind === "workspace" ? "layers" : "folder", does: `New ${placeWord(made.kind)}: ${made.name}`, about };
  if (works[0]) return { icon: "work", does: `New work: ${works[0].title}`, about };
  const moving = places.flatMap((place) => place.items);
  // Several places at once: what it does is sort them.
  if (places.filter((place) => place.items.length).length > 1) return { icon: "folderTree", does: `Sort ${count(moving.length)} in your Library`, about };
  if (moving.length) return { icon: "folder", does: `Move ${moving.length === 1 ? moving[0]!.title : count(moving.length)} to ${title}`, about };
  const [first] = renames;
  return { icon: "edit", does: renames.length === 1 ? `Rename ${first!.from} to ${first!.name}` : `Rename ${count(renames.length)}`, about };
}

/** The same on a card: its name, why it is suggested, and what would come next. */
export function suggestionLine(proposal: ProposalRead): { title: string; line: string; next?: string } {
  const { places, works, needs, why, setUp } = proposal;
  const { does, about } = proposalLine(proposal);
  if (setUp) return { title: does, line: `${about}. Nothing is added before you say so.`.replace(/^./, (first) => first.toUpperCase()) };
  if (works.length > 1) return { title: "What you're working on", line: `${listed([...works.slice(0, 3).map(({ title }) => title), ...(works.length > 3 ? [`${works.length - 3} more`] : [])])}.` };
  if (works[0]) return { title: works[0].title, line: about || "These look like one piece of work.", ...(works[0].next ? { next: works[0].next } : {}) };
  const made = places.find((place) => place.isNew);
  const moving = places.flatMap((place) => place.items);
  if (made) return { title: made.name, line: `A new ${placeWord(made.kind)}${made.intoName ? ` in ${made.intoName}` : ""}${moving.length ? ` for ${count(moving.length)}` : ""}. ${needs.length ? `${about}.` : (why ?? "")}`.trim() };
  if (moving.length) return { title: does, line: why ?? `Into ${listed(places.filter((place) => place.items.length).map(({ name }) => name))}.` };
  return { title: does, line: why ?? "A clearer name would help." };
}

const some = (many: number, one: string, more: string) => (many ? [`${many} ${many === 1 ? one : more}`] : []);
/** What a first setup holds, or added. */
export const addedWords = ({ subjects, works, dates, facts }: { subjects: number; works: number; dates: number; facts: number }) =>
  listed([...some(subjects, "subject", "subjects"), ...some(works, "work", "works"), ...some(dates, "date", "dates"), ...some(facts, "thing to remember", "things to remember")]);

/** A card of several works, once it is in: how many are ready, and what was put away beside them. */
const firstWords = ({ works = 0, moved }: NonNullable<ProposalRead["done"]>) =>
  `${listed([...(works ? [`${works === 1 ? "One thing" : `${works} things`} ready to carry on with`] : []), ...(moved ? [`${count(moved)} put where ${moved === 1 ? "it belongs" : "they belong"}`] : [])]) || "Done"}.`.replace(/^./, (first) => first.toUpperCase());

/** What came of an answer, in one line. */
export function answeredWords({ title, accepted, also, done, setUp }: Answered) {
  if (setUp && !accepted) return "Nothing was added. Ask for it whenever you like.";
  if (done?.added) return `Added ${addedWords(done.added)}.`;
  if (!accepted) return "Left as it is. Spectra won't suggest it again.";
  if (done?.works !== undefined) return firstWords(done);
  const names = listed([...also.map((base) => base.title), title]);
  if (done?.nodeId) return `${names} ${also.length ? "are" : "is"} in your Library.`;
  if (done?.workUnitId) return `${title} is in progress.`;
  if (done?.moved) return `Moved ${count(done.moved)} to ${title}.`;
  if (done?.renamed) return done.renamed === 1 ? `Renamed to ${title}.` : `Changed ${done.renamed} names.`;
  return "Done.";
}

/** Why an answer didn't go through, in the person's words. */
export function failureWords(error: unknown) {
  const said = error instanceof Error ? error.message : String(error);
  if (said.includes("PROPOSAL_NOT_FOUND")) return "This one isn't waiting any more.";
  if (said.includes("PROPOSAL_EMPTY")) return "Nothing is left of this one: it was moved or renamed since. Decline it to clear it.";
  return "That didn't go through. Try again.";
}
