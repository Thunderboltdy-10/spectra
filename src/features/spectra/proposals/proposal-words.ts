import type { IconName } from "@/components/icons";
import type { ProposalRead } from "../../../../convex/proposals";
import type { Answered } from "./use-proposals";

const listed = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

const count = (many: number) => (many === 1 ? "1 item" : `${many} items`);

/** One that is folded to a line: what it would do, and why or on what it builds. */
export function proposalLine({ places, work, renames, needs, why, title, setUp }: ProposalRead): { icon: IconName; does: string; about: string } {
  if (setUp) return { icon: "agent", does: `Set up from ${setUp.assistantName}`, about: addedWords({ subjects: setUp.subjects.length, works: setUp.works.length, dates: setUp.dates.length, facts: setUp.facts.length }) };
  const about = needs.length ? `Builds on ${needs[0]!.title}` : (why ?? "");
  const made = places.find((place) => place.isNew);
  if (made) return { icon: made.kind === "workspace" ? "layers" : "folder", does: `New ${made.kind}: ${made.name}`, about };
  if (work) return { icon: "work", does: `New work: ${work.title}`, about };
  const moving = places.flatMap((place) => place.items);
  // Several places at once: what it does is sort them.
  if (places.filter((place) => place.items.length).length > 1) return { icon: "folderTree", does: `Sort ${count(moving.length)} in your Library`, about };
  if (moving.length) return { icon: "folder", does: `Move ${moving.length === 1 ? moving[0]!.title : count(moving.length)} to ${title}`, about };
  const [first] = renames;
  return { icon: "edit", does: renames.length === 1 ? `Rename ${first!.from} to ${first!.name}` : `Rename ${count(renames.length)}`, about };
}

const some = (many: number, one: string, more: string) => (many ? [`${many} ${many === 1 ? one : more}`] : []);
/** What a first setup holds, or added. */
export const addedWords = ({ subjects, works, dates, facts }: { subjects: number; works: number; dates: number; facts: number }) =>
  listed([...some(subjects, "subject", "subjects"), ...some(works, "work", "works"), ...some(dates, "date", "dates"), ...some(facts, "thing to remember", "things to remember")]);

/** What came of an answer, in one line. */
export function answeredWords({ title, accepted, also, done, setUp }: Answered) {
  if (setUp && !accepted) return "Nothing was added. Ask for it whenever you like.";
  if (done?.added) return `Added ${addedWords(done.added)}.`;
  if (!accepted) return "Left as it is. Spectra won't suggest it again.";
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
