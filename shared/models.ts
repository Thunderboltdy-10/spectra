import { modelTitle } from "./code-usage";
import { PLAN_MAKERS, SHIPPED_FAMILIES, type FamilyList, type Maker, type PlanMaker } from "./model-families";

/*
 * Which model answers (docs/workspace/07-ai.md, "Models"): what a person can
 * choose, how it is stored, and which model that is right now. Plain data and
 * plain functions, the same for the page, Convex, the app server and the AI's
 * own tools.
 *
 * A choice is one short text, so that it is always whole:
 *
 *   "spectra"                    Spectra AI
 *   "claude"                     Claude, whichever model its maker suggests
 *   "claude:opus"                Opus, always the newest
 *   "claude/claude-opus-5-5"     Opus 5.5 and no other, because the person named it
 *   "codex:sol@high"             with a thinking level of its own
 *
 * Spectra AI is one thing. What answers as it is decided behind
 * harness/spectra-caller.ts and is never named here.
 */

export type { FamilyList, Maker, PlanMaker } from "./model-families";
export { PLAN_MAKERS } from "./model-families";

export const MAKER_NAME: Record<Maker, string> = { spectra: "Spectra AI", claude: "Claude", codex: "ChatGPT" };
export const isMaker = (value: unknown): value is Maker => value === "spectra" || value === "claude" || value === "codex";
export const onPlan = (maker: Maker): maker is PlanMaker => maker !== "spectra";

/** A choice as it is stored. */
export type ModelChoice = string;
/** The same, taken apart. Never both a family and a model. */
export type Choice = { maker: Maker; family?: string; model?: string; level?: string };

export const CHOICE_CHARS = 140;
const CHOICE = /^(spectra|claude|codex)(?::([a-z][a-z0-9-]{0,39})|\/([a-z0-9][a-z0-9._-]{0,99}))?(?:@([a-z]{1,16}))?$/;

export function readChoice(value: unknown): Choice | null {
  const found = typeof value === "string" ? CHOICE.exec(value) : null;
  if (!found) return null;
  const maker = found[1] as Maker;
  return {
    maker,
    ...(found[2] && onPlan(maker) ? { family: found[2] } : {}),
    ...(found[3] && onPlan(maker) ? { model: found[3] } : {}),
    ...(found[4] ? { level: found[4] } : {}),
  };
}
export const writeChoice = ({ maker, family, model, level }: Choice): ModelChoice => `${maker}${onPlan(maker) ? (model ? `/${model}` : family ? `:${family}` : "") : ""}${level ? `@${level}` : ""}`;
/** The same model, whatever the thinking level. */
export const sameModel = (a: Choice, b: Choice) => writeChoice({ ...a, level: undefined }) === writeChoice({ ...b, level: undefined });

/* ------------------------------------------------------------- One model */

const digits = (text: string) => (text.match(/\d+/g) ?? []).map(Number);

/** "claude-opus-5-6" and "opus" are of the family "opus"; "gpt-6.2-sol" of "sol", "gpt-5.5" of "gpt". */
export function familyOf(maker: PlanMaker, id: string): string {
  const plain = id.toLowerCase().replace(/\[[^\]]*\]$/, "");
  if (maker === "claude") return /^(?:claude-)?([a-z]+(?:-[a-z]+)*)/.exec(plain)?.[1] ?? plain;
  return plain.replace(/^gpt-?/, "").replace(/\d+(?:\.\d+)*/g, "").split("-").filter(Boolean).join("-") || "gpt";
}

/** Its version, highest number first. A date at the end isn't one. */
export const versionOf = (id: string): number[] => digits(id.replace(/[-@]\d{8}.*$/, "").replace(/\[[^\]]*\]$/, ""));

export function newerVersion(a: readonly number[], b: readonly number[]) {
  for (let at = 0; at < Math.max(a.length, b.length); at += 1) {
    const ahead = (a[at] ?? 0) - (b[at] ?? 0);
    if (ahead) return ahead > 0;
  }
  return false;
}

/** A model an account may use, as its program says it. */
export type OfferedModel = { id: string; label: string; levels?: string[]; /** The one its maker suggests. */ recommended?: boolean };
/** One model, ready to be asked for and to be shown: always with its version. */
export type KnownModel = {
  maker: Maker;
  /** What the program is asked for. None for Spectra AI. */
  id?: string;
  family?: string;
  /** "Opus 5.6", "GPT-6.2 Sol", "Spectra AI". */
  name: string;
  levels?: string[];
  /** Only this version, as the person asked. */
  pinned?: true;
};

export const SPECTRA_AI: KnownModel = { maker: "spectra", name: MAKER_NAME.spectra };

const versioned = (maker: PlanMaker, model: OfferedModel) => {
  const own = versionOf(model.id);
  // Claude Code offers its newest by the family's name alone; the version is only in what it calls it.
  return { ...model, family: familyOf(maker, model.id), version: own.length ? own : digits(model.label) };
};

function nameOf(maker: PlanMaker, model: Pick<OfferedModel, "id"> & { label?: string }, list: FamilyList): string {
  if (model.label && /\d/.test(model.label)) return model.label;
  const titled = modelTitle(model.id);
  if (/\d/.test(titled)) return titled;
  return list.makers[maker].families.find((family) => family.id === familyOf(maker, model.id))?.newest.name ?? model.label ?? titled;
}

/** The newest of each family, strongest first; families the list doesn't know come last, as the program had them. */
export function newestOffered(maker: PlanMaker, offered: readonly OfferedModel[], list: FamilyList = SHIPPED_FAMILIES): Array<KnownModel & { id: string; family: string; recommended?: true }> {
  const newest = new Map<string, ReturnType<typeof versioned>>();
  for (const model of offered.map((each) => versioned(maker, each))) {
    const known = newest.get(model.family);
    // Of two that are the same version, the one asked for by the family's name goes on following it.
    if (!known || newerVersion(model.version, known.version) || (!newerVersion(known.version, model.version) && model.id === model.family)) newest.set(model.family, model);
  }
  const order = list.makers[maker].families.map((family) => family.id);
  const place = (family: string) => (order.includes(family) ? order.indexOf(family) : order.length);
  return [...newest.values()]
    .sort((a, b) => place(a.family) - place(b.family))
    .map((model) => ({ maker, id: model.id, family: model.family, name: nameOf(maker, model, list), ...(model.levels?.length ? { levels: model.levels } : {}), ...(model.recommended ? { recommended: true as const } : {}) }));
}

/** What each plan's program offers. A maker that is missing hasn't been asked yet. */
export type Offers = Partial<Record<PlanMaker, readonly OfferedModel[]>>;

/** The model a choice means right now. Null: this account doesn't have it. */
export function modelFor(choice: Choice, offers: Offers = {}, list: FamilyList = SHIPPED_FAMILIES): KnownModel | null {
  const { maker } = choice;
  if (!onPlan(maker)) return SPECTRA_AI;
  const offered = offers[maker] ?? [];
  if (choice.model) {
    const family = familyOf(maker, choice.model);
    const version = versionOf(choice.model);
    const same = offered.map((each) => versioned(maker, each)).find((each) => each.id === choice.model || (each.family === family && version.length > 0 && String(each.version) === String(version)));
    // A program may take an older version it no longer lists: it is asked for by the name the person gave.
    return { maker, id: choice.model, family, name: nameOf(maker, { id: choice.model, ...(same ? { label: same.label } : {}) }, list), ...(same?.levels?.length ? { levels: same.levels } : {}), pinned: true };
  }
  const { families, usual } = list.makers[maker];
  const newest = newestOffered(maker, offered, list);
  if (choice.family) {
    const found = newest.find((each) => each.family === choice.family);
    if (found) return { ...found };
    const known = families.find((each) => each.id === choice.family);
    return known && !offered.length ? { maker, id: known.newest.id, family: known.id, name: known.newest.name } : null;
  }
  const found = newest.find((each) => each.recommended) ?? newest.find((each) => each.family === usual) ?? newest.find((each) => families.some((family) => family.id === each.family));
  if (found) return { ...found };
  const known = families.find((each) => each.id === usual)!;
  return offered.length ? null : { maker, id: known.newest.id, family: known.id, name: known.newest.name };
}

/** What picking one from a list means: the newest of a family goes on following it, an older one is that one. */
export function choiceOf(maker: Maker, id: string | undefined, offers: Offers = {}, list: FamilyList = SHIPPED_FAMILIES): Choice {
  if (!onPlan(maker) || !id) return { maker };
  const family = familyOf(maker, id);
  const newest = newestOffered(maker, offers[maker] ?? [], list).find((each) => each.family === family)?.id ?? list.makers[maker].families.find((each) => each.id === family)?.newest.id;
  return id === family || !newest || id === newest ? { maker, family } : { maker, model: id };
}

/** The cheap one of a maker: the listed one, else the weakest the account has. Spectra AI is only itself. */
export function cheapest(maker: Maker, offers: Offers = {}, list: FamilyList = SHIPPED_FAMILIES): Choice {
  if (!onPlan(maker)) return { maker };
  const { families, cheap } = list.makers[maker];
  const offered = new Set(newestOffered(maker, offers[maker] ?? [], list).map((each) => each.family));
  if (!offered.size || offered.has(cheap)) return { maker, family: cheap };
  const weakest = families.findLast((family) => offered.has(family.id));
  return weakest ? { maker, family: weakest.id } : { maker };
}

/* ---------------------------------------------------- What a person chose */

/** "same": the chat's own model. "cheapest": the cheap one of the chat's maker. */
export type HelperChoice = "same" | ModelChoice;
export type SimpleChoice = "cheapest" | ModelChoice;

/** Settings, Models: `ai.models` in the preferences. A field that isn't there was never chosen. */
export type StoredModels = { main?: ModelChoice; helpers?: HelperChoice; simple?: SimpleChoice; atLimit?: ModelChoice[] };
/** "In this chat", on the thread. For a work or a project it is its main chat's. A field that isn't there is as in Settings. */
export type ChatModels = { main?: ModelChoice; helpers?: HelperChoice; simple?: SimpleChoice };

export type ModelSettings = {
  main: Choice;
  helpers: "same" | Choice;
  simple: "cheapest" | Choice;
  /** What goes on when all of the chat's own maker is used up, first to last. Empty: it stops there. */
  atLimit: Choice[];
};

/** A chosen model of the time before families: it was always the newest of one. */
function olderChoice(maker: unknown, model: unknown): Choice | null {
  if (!isMaker(maker)) return null;
  if (!onPlan(maker) || typeof model !== "string" || !model.trim()) return { maker };
  return { maker, family: familyOf(maker, model.trim()) };
}
const kept = <Word extends string>(value: unknown, word: Word): Word | Choice | null => (value === word ? word : readChoice(value));

/** The person's choice, from the `ai` preferences in any shape they were ever saved in. */
export function readModelSettings(ai: unknown): ModelSettings {
  const stored = (ai && typeof ai === "object" && !Array.isArray(ai) ? ai : {}) as Record<string, unknown>;
  const models = (stored.models && typeof stored.models === "object" && !Array.isArray(stored.models) ? stored.models : {}) as Record<string, unknown>;
  const modelOf = (maker: unknown) => (maker === "codex" ? stored.codexModel : maker === "claude" ? stored.claudeModel : undefined);
  const older = (Array.isArray(stored.runtimeThen) ? stored.runtimeThen : ["spectra"]).flatMap((maker: unknown) => olderChoice(maker, modelOf(maker)) ?? []);
  const atLimit = Array.isArray(models.atLimit) ? models.atLimit.flatMap((value) => readChoice(value) ?? []) : older;
  return {
    main: readChoice(models.main) ?? olderChoice(stored.runtime, modelOf(stored.runtime)) ?? { maker: "spectra" },
    helpers: kept(models.helpers, "same") ?? "same",
    simple: kept(models.simple, "cheapest") ?? "cheapest",
    atLimit: atLimit.filter((choice, at) => atLimit.findIndex((other) => sameModel(other, choice)) === at),
  };
}

/** What a chat keeps for itself, from its row in any shape: `models`, or the older `runtime`. */
export function readChatModels(thread: { models?: unknown; runtime?: unknown } | null | undefined): { main?: Choice; helpers?: "same" | Choice; simple?: "cheapest" | Choice } {
  const models = (thread?.models && typeof thread.models === "object" ? thread.models : {}) as Record<string, unknown>;
  const runtime = (thread?.runtime && typeof thread.runtime === "object" ? thread.runtime : {}) as { provider?: unknown; model?: unknown };
  const main = readChoice(models.main) ?? olderChoice(runtime.provider, runtime.model);
  const helpers = kept(models.helpers, "same");
  const simple = kept(models.simple, "cheapest");
  return { ...(main ? { main } : {}), ...(helpers ? { helpers } : {}), ...(simple ? { simple } : {}) };
}

/** The model a person usually has of a maker: from their own settings, else whichever it suggests. */
export function usualOf(maker: Maker, settings: ModelSettings): Choice {
  return [settings.main, ...settings.atLimit].find((choice) => choice.maker === maker) ?? { maker };
}

export type ModelRole = "main" | "helper" | "simple";

/** The model of a chat, or of a helper of it: what was asked for now, else as here, else as in Settings. */
export function choiceFor(role: ModelRole, settings: ModelSettings, chat: ReturnType<typeof readChatModels> = {}, asked: Choice | null = null, offers: Offers = {}, list: FamilyList = SHIPPED_FAMILIES): Choice {
  const main = chat.main ?? settings.main;
  if (asked) return asked;
  if (role === "main") return main;
  if (role === "simple") {
    const simple = chat.simple ?? settings.simple;
    return simple === "cheapest" ? cheapest(main.maker, offers, list) : simple;
  }
  const helpers = chat.helpers ?? settings.helpers;
  return helpers === "same" ? main : helpers;
}

/* -------------------------------------------------- What is left of a plan */

/** One window of a plan's use. `family` when it counts only that family's. */
export type UsedWindow = { span: "session" | "week" | "month"; family?: string; usedPercent: number; resetsAt?: number };
/** What is kept of one maker for one account, from the last time its program said anything (convex/aiModels.ts). */
export type Standing = { models?: OfferedModel[]; modelsAt?: number; windows?: UsedWindow[]; windowsAt?: number; /** Refused for its limit, until then. */ spent?: Array<{ family?: string; until: number }> };
export type Standings = Partial<Record<PlanMaker, Standing>> & {
  /** Spectra AI has no windows of its own: only the month's use, once it is all used. */
  spectra?: Pick<Standing, "spent">;
};

export const offersOf = (standings: Standings): Offers => Object.fromEntries(PLAN_MAKERS.flatMap((maker) => (standings[maker]?.models?.length ? [[maker, standings[maker]!.models!]] : [])));

/** Until when this model can't answer. Null when nothing says so. A window with no end in it is no reason to wait. */
export function spentUntil(model: Pick<KnownModel, "maker" | "family">, standings: Standings, now: number): number | null {
  const standing: Standing | undefined = standings[model.maker];
  const ends = [
    ...(standing?.windows ?? []).flatMap((window) => (window.usedPercent >= 100 && window.resetsAt && (!window.family || window.family === model.family) ? [window.resetsAt] : [])),
    ...(standing?.spent ?? []).flatMap((each) => (!each.family || each.family === model.family ? [each.until] : [])),
  ].filter((until) => until > now);
  return ends.length ? Math.max(...ends) : null;
}

/** The fullest window that counts for a model, for "what is left". */
export function mostUsed(model: Pick<KnownModel, "maker" | "family">, standings: Standings, now: number): UsedWindow | null {
  if (!onPlan(model.maker)) return null;
  const own = (standings[model.maker]?.windows ?? []).filter((window) => (!window.family || window.family === model.family) && (!window.resetsAt || window.resetsAt > now));
  return own.reduce<UsedWindow | null>((most, window) => (!most || window.usedPercent > most.usedPercent ? window : most), null);
}

/* ---------------------------------------------------------- Who goes on */

export type Candidate = { model: KnownModel; choice: Choice };
/**
 * Who may answer, first to last: what was chosen, the next ones down of the
 * same maker (they go on in the same conversation, so nothing is lost), then
 * the person's own order. `projects`: only an AI with tools for a project's
 * files. Whoever is known to be used up is left out and told of in `skipped`.
 */
export function answerOrder(input: { choice: Choice; settings: Pick<ModelSettings, "atLimit">; standings?: Standings; now: number; projects?: boolean; list?: FamilyList }): { order: Candidate[]; skipped: Array<Candidate & { until: number }>; /** What was chosen isn't there for this account at all. */ missing?: true } {
  const { choice, settings, now, projects, list = SHIPPED_FAMILIES } = input;
  const standings = input.standings ?? {};
  const offers = offersOf(standings);
  const wanted = modelFor(choice, offers, list);
  const all: Candidate[] = [];
  const add = (each: Choice) => {
    const model = modelFor(each, offers, list);
    if (model && !(projects && !onPlan(model.maker)) && !all.some((known) => known.model.maker === model.maker && known.model.id === model.id)) all.push({ model, choice: each });
  };
  const down = (from: Choice) => {
    const { maker } = from;
    if (!onPlan(maker)) return;
    const { families } = list.makers[maker];
    const own = modelFor(from, offers, list)?.family ?? from.family;
    const at = families.findIndex((family) => family.id === own);
    // One the list doesn't know goes on with what its maker's usual one is, then down from there.
    const below = at >= 0 ? families.slice(at + 1) : families.slice(families.findIndex((family) => family.id === list.makers[maker].usual));
    for (const family of below) add({ maker, family: family.id });
  };
  add(choice);
  down(choice);
  for (const each of settings.atLimit) {
    if (each.maker === choice.maker) continue;
    add(each);
    down(each);
  }
  const skipped: Array<Candidate & { until: number }> = [];
  const order = all.filter((each) => {
    const until = spentUntil(each.model, standings, now);
    if (until !== null) skipped.push({ ...each, until });
    return until === null;
  });
  return { order, skipped, ...(wanted ? {} : { missing: true as const }) };
}

/* ------------------------------------------------------ Asked for in words */

/**
 * The model someone means by a few words: "opus", "Opus 5.5", "gpt 6.2 sol",
 * "chatgpt", "spectra". A version named is a version pinned. Null: none of theirs.
 */
export function choiceNamed(words: string, offers: Offers = {}, list: FamilyList = SHIPPED_FAMILIES): Choice | null {
  const exact = readChoice(words.trim());
  if (exact) return exact;
  const said = words.toLowerCase().replace(/[^a-z0-9. -]+/g, " ").trim();
  if (!said) return null;
  if (/^spectra( ai)?$/.test(said)) return { maker: "spectra" };
  if (/^claude( code)?$/.test(said)) return { maker: "claude" };
  if (/^(codex|chat ?gpt|gpt|openai)$/.test(said)) return { maker: "codex" };
  const version = /\d+(?:[.-]\d+)?/.exec(said)?.[0].replace("-", ".");
  for (const maker of PLAN_MAKERS) {
    const families = [...list.makers[maker].families.map((family) => family.id), ...newestOffered(maker, offers[maker] ?? [], list).map((model) => model.family)];
    const family = families.find((id) => new RegExp(`(^|[^a-z])${id}([^a-z]|$)`).test(said));
    if (!family || (maker === "claude" && family === "claude")) continue;
    if (!version) return { maker, family };
    const listed = (offers[maker] ?? []).map((each) => versioned(maker, each)).find((each) => each.family === family && each.version.join(".") === version);
    // The newest, asked for by its number, is still that number and no other.
    const id = listed && listed.id !== family ? listed.id : maker === "claude" ? `claude-${family}-${version.replace(".", "-")}` : family === "gpt" ? `gpt-${version}` : `gpt-${version}-${family}`;
    return { maker, model: id };
  }
  return null;
}
