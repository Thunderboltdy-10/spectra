import type { Region } from "./regions";

/*
 * Which work someone means, from a few words. Words only, on purpose: the
 * assistant calling has already understood the sentence, so when words don't
 * settle it, it is handed the short list to choose from instead of a guess.
 */

const STOP = new Set(
  "a an and are at be but by can carry continue continuing did do does edit finish finishing fix fixing for from get got had has have help i im in is it its keep last left lets let like me my need new now of off old on one open our out over pick please resume so some spectra start that the them then there these they thing this those to up us want was we were what when where which who with work working would write you your"
    .split(" "),
);

export function words(text: string) {
  const plain = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f']/g, "");
  const found = plain.match(/[a-z0-9]+/g) ?? [];
  return [...new Set(found.filter((word) => word.length > 1 && !STOP.has(word)).map(stem))];
}

const stem = (word: string) => (word.length > 4 ? word.replace(/(ies)$/, "y").replace(/(ing|ed|es|s)$/, "") : word.replace(/s$/, ""));

/** Short forms people use for the longer word on the page. */
const matches = (asked: string, present: string) =>
  asked === present || (Math.min(asked.length, present.length) >= 4 && (asked.startsWith(present) || present.startsWith(asked)));

const hits = (asked: readonly string[], text: string) => {
  const present = words(text);
  return asked.filter((word) => present.some((other) => matches(word, other)));
};

export type Candidate = {
  id: string;
  active: boolean;
  title: string;
  /** Its goal, message, decisions, next step and the names of its documents. */
  about: string;
  documents: Array<{ artifactId: string; regions: Region[] }>;
};

export type Match =
  | { state: "one"; id: string; place?: { artifactId: string; region: string } }
  | { state: "several"; ids: string[] }
  | { state: "none" };

/** The passage a few words describe, when one clearly fits best. */
function placeFor(asked: readonly string[], candidate: Candidate) {
  const places = candidate.documents
    .flatMap(({ artifactId, regions }) => regions.map((region) => ({ artifactId, region: region.region, score: hits(asked, region.text).length })))
    .sort((left, right) => right.score - left.score);
  const best = places[0];
  if (!best || best.score < 2 || places[1]?.score === best.score) return best && best.score >= 2 ? { ...best, clear: false } : undefined;
  return { ...best, clear: true };
}

export function matchWork(query: string, candidates: readonly Candidate[]): Match {
  const asked = words(query);
  if (!asked.length) {
    const active = candidates.filter((candidate) => candidate.active);
    return active.length === 1 ? { state: "one", id: active[0]!.id } : active.length ? { state: "several", ids: active.map(({ id }) => id) } : { state: "none" };
  }
  const scored = candidates
    .map((candidate) => {
      const place = placeFor(asked, candidate);
      const score = 3 * hits(asked, candidate.title).length + 2 * hits(asked, candidate.about).length + (place?.score ?? 0) * 1.5;
      return { candidate, place, score };
    })
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score || Number(right.candidate.active) - Number(left.candidate.active));
  const [best, second] = scored;
  if (!best) return { state: "none" };
  const covered = new Set(hits(asked, [best.candidate.title, best.candidate.about, ...best.candidate.documents.flatMap(({ regions }) => regions.map(({ text }) => text))].join(" ")));
  // One stray word in common is not a match worth opening.
  if (covered.size * 2 < asked.length) return { state: "several", ids: scored.slice(0, 4).map(({ candidate }) => candidate.id) };
  if (second && second.score > best.score * 0.7) return { state: "several", ids: scored.filter(({ score }) => score > best.score * 0.7).slice(0, 4).map(({ candidate }) => candidate.id) };
  // Words that only name the work say nothing about a place in it.
  const beyondTitle = asked.filter((word) => !hits([word], best.candidate.title).length);
  const place = best.place && beyondTitle.length ? placeFor(beyondTitle, best.candidate) : undefined;
  return { state: "one", id: best.candidate.id, ...(place?.clear ? { place: { artifactId: place.artifactId, region: place.region } } : {}) };
}
