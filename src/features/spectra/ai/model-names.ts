import type { FamilyList } from "../../../../shared/model-families";
import { MAKER_NAME, onPlan, type Choice, type KnownModel, type Maker } from "../../../../shared/models";

/** A choice in words: what was chosen, and small beside it which model that is today. */
export type ChoiceWords = { maker: Maker; name: string; now?: string };

const capital = (word: string) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
export const familyName = (maker: Maker, family: string, list: FamilyList) => (onPlan(maker) ? list.makers[maker].families.find((each) => each.id === family)?.name : undefined) ?? capital(family);

/** "Opus" of "Opus 5.6" leaves "5.6"; "Sol" of "GPT-6.2 Sol" leaves "GPT-6.2". */
function versionIn(name: string, family: string) {
  const left = name.split(" ").filter((word) => word.toLowerCase() !== family.toLowerCase());
  return left.length < name.split(" ").length ? left.join(" ") : name;
}

/** For Settings, where a family is chosen. In a chat a model is said by its whole name. */
export function choiceWords(choice: Choice, model: KnownModel | null, list: FamilyList): ChoiceWords {
  const { maker } = choice;
  if (choice.model) return { maker, name: model?.name ?? choice.model, now: "only this version" };
  if (choice.family) {
    const name = familyName(maker, choice.family, list);
    return { maker, name, now: model ? `now ${versionIn(model.name, name)}` : "not in your plan" };
  }
  return { maker, name: MAKER_NAME[maker], ...(onPlan(maker) && model ? { now: `now ${model.name}` } : {}) };
}
