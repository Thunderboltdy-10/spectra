import type { FamilyList, Maker, PlanMaker } from "../../../../shared/model-families";
import { MAKER_NAME, newestOffered, onPlan, versionOf, type KnownModel, type Offers } from "../../../../shared/models";
import { knownLevel, reachedLevel, USUAL_LEVELS } from "./thinking-levels";

/*
 * Finding a model by whatever a person knows of it (ISLAND.md, "The menu"): its
 * name, its version, who makes it, what it is good for, and how hard it should
 * think. "opus", "5.5", "anthropic", "openai cheap" and "sonnet high" all find.
 */

export type FoundModel = {
  maker: Maker;
  /** None for Spectra AI. */
  id?: string;
  name: string;
  /** An older version: choosing it keeps that one. */
  older?: true;
  /** The level that was asked for with it, as near as the model has it. */
  level?: string;
  /** Its maker's plan isn't connected here: it is a way to connect it. */
  connect?: true;
};

const MAKER_WORDS: Record<Maker, string[]> = { spectra: ["spectra", "ai", "included"], claude: ["claude", "anthropic", "code"], codex: ["chatgpt", "chat", "openai", "gpt", "codex"] };
const STRONG = ["strongest", "best", "smartest", "powerful"];
const CHEAP = ["cheapest", "cheap", "fastest", "quickest", "small", "light"];

const wordsOf = (text: string) => text.toLowerCase().replace(/([a-z])-?(?=\d)/g, "$1 ").replace(/[^a-z0-9.]+/g, " ").split(" ").filter(Boolean);

/** One letter wrong, missing, too many, or two the wrong way round. */
export function nearly(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1 || a.length < 4) return false;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  const [restA, restB] = [a.slice(at), b.slice(at)];
  return restA.slice(1) === restB.slice(1) || restA.slice(1) === restB || restA === restB.slice(1) || (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2));
}

type Known = FoundModel & { words: string[]; levels?: readonly string[] };

function everyModel(input: { offers: Offers; families: FamilyList; ready: (maker: Maker) => boolean; modelOf: (maker: PlanMaker, id: string) => KnownModel | null }): Known[] {
  const { offers, families, ready, modelOf } = input;
  const all: Known[] = [{ maker: "spectra", name: MAKER_NAME.spectra, words: MAKER_WORDS.spectra }];
  for (const maker of ["claude", "codex"] as const) {
    const list = families.makers[maker];
    const said = (family: string | undefined, name: string, id: string) => [
      ...MAKER_WORDS[maker],
      ...wordsOf(name),
      ...wordsOf(id),
      ...(family ? wordsOf(family) : []),
      ...(family === list.families[0]?.id ? STRONG : family === list.cheap ? CHEAP : []),
    ];
    if (!ready(maker)) {
      all.push(...list.families.map((family) => ({ maker, name: MAKER_NAME[maker], connect: true as const, words: said(family.id, family.newest.name, family.newest.id) })));
      continue;
    }
    const newest = newestOffered(maker, offers[maker] ?? [], families);
    all.push(...newest.map((model) => ({ maker, id: model.id, name: model.name, levels: model.levels, words: said(model.family, model.name, model.id) })));
    for (const { id } of offers[maker] ?? []) {
      if (newest.some((model) => model.id === id)) continue;
      const model = modelOf(maker, id);
      // The same one under its other name is not a second model.
      if (!model || newest.some((each) => each.family === model.family && (each.name === model.name || String(versionOf(each.id)) === String(versionOf(id))))) continue;
      all.push({ maker, id, name: model.name, older: true, levels: model.levels, words: said(model.family, model.name, id).filter((word) => !STRONG.includes(word) && !CHEAP.includes(word)) });
    }
  }
  return all;
}

/** Everything that fits all of the words, the newest first. `now`: the maker that answers comes before the others. */
export function searchModels(query: string, input: Parameters<typeof everyModel>[0] & { code?: boolean; now?: Maker }): FoundModel[] {
  const said = wordsOf(query);
  if (!said.length) return [];
  const all = everyModel(input);
  const starts = (model: Known, word: string) => model.words.some((known) => known.startsWith(word) || (/^\d+$/.test(word) && known.replace(".", "").startsWith(word)));
  const near = (model: Known, word: string) => starts(model, word) || model.words.some((known) => nearly(word, known));
  // A word no model answers to can be how hard it should think: "sonnet high", "opus extra high".
  const level = knownLevel(said.filter((word) => !all.some((model) => starts(model, word))).join(" "));
  const words = level ? said.filter((word) => all.some((model) => starts(model, word))) : said;
  const fitting = (fits: typeof starts) => all.filter((model) => words.every((word) => fits(model, word)));
  const exact = fitting(starts);
  const found = exact.length ? exact : fitting(near);
  const rank = (model: Known) => (model.connect ? 4 : model.older ? 2 : 0) + (model.maker === input.now ? 0 : 1);
  const listed: FoundModel[] = [];
  for (const { maker, id, name, older, connect, levels } of [...found].sort((a, b) => rank(a) - rank(b))) {
    if (connect && listed.some((each) => each.maker === maker)) continue;
    listed.push({
      maker,
      name,
      ...(id && onPlan(maker) ? { id } : {}),
      ...(older ? { older } : {}),
      ...(connect ? { connect } : level ? { level: reachedLevel(level, levels?.length ? levels : USUAL_LEVELS, input.code) } : {}),
    });
  }
  return listed;
}
