import {
  answerOrder,
  cheapest,
  choiceFor,
  choiceNamed,
  MAKER_NAME,
  modelFor,
  newestOffered,
  offersOf,
  onPlan,
  PLAN_MAKERS,
  readChoice,
  sameModel,
  spentUntil,
  writeChoice,
  type Choice,
  type KnownModel,
  type Maker,
  type PlanMaker,
  type StoredModels,
} from "../../../../../../shared/models";
import { whenAgain } from "../../../../../../shared/model-switch";
import { DEFAULT_LEVEL, thinkingLabel, thinkingLevel, USUAL_LEVELS } from "../../thinking-levels";
import type { ModelsRead } from "../backend";
import { ToolInputError, type HarnessTool, type ToolContext, type ToolOutcome } from "../types";
import { commandTool } from "./app";
import { optionalString, type HarnessSession } from "./shared";

/*
 * Which AI answers here and which its helpers use, seen and changed by the AI
 * itself (docs/workspace/07-ai.md, "Models"). What is said here comes from the
 * same functions a run and the page go by (shared/models.ts), so what the AI
 * is told is what will happen. Spectra AI is one thing: no model of it is named.
 */

const ROLES = ["chat", "helpers", "simple"] as const;
type Role = (typeof ROLES)[number];
const KEY = { chat: "main", helpers: "helpers", simple: "simple" } as const satisfies Record<Role, keyof StoredModels>;
const WHOSE: Record<Role, string> = { chat: "this chat", helpers: "helpers here", simple: "simple helpers here" };
const DEFAULT_OF: Record<Role, string> = { chat: "main model", helpers: "model for helpers", simple: "model for simple helpers" };

/** Chosen this often lately, it may be a habit. */
const HABIT = 3;

/* ---------------------------------------------------------- What is meant */

const modelOf = (choice: Choice, read: ModelsRead) => modelFor(choice, offersOf(read.standings), read.families);
const levelsOf = (model: KnownModel) => (model.levels?.length ? model.levels : USUAL_LEVELS);
export const named = (choice: Choice, read: ModelsRead) => {
  const model = modelOf(choice, read);
  const level = choice.level ?? (model ? thinkingLevel(read.thinking, model.maker, model.id, model.levels) : DEFAULT_LEVEL);
  return `${model?.name ?? MAKER_NAME[choice.maker]}, thinking ${thinkingLabel(level)}`;
};

/** What a plan has: as its program said, or the newest there are while it hasn't. */
const newestOf = (maker: PlanMaker, read: ModelsRead) => {
  const offered = newestOffered(maker, offersOf(read.standings)[maker] ?? [], read.families);
  return offered.length ? offered : read.families.makers[maker].families.map((family): KnownModel => ({ maker, id: family.newest.id, family: family.id, name: family.newest.name }));
};

/** Every model they can name, for an answer that has to list them. */
function listed(read: ModelsRead) {
  return [...PLAN_MAKERS.filter((maker) => heardOf(maker, read)).flatMap((maker) => newestOf(maker, read).map((model) => model.name)), MAKER_NAME.spectra].join(", ");
}

/** The choice a few words mean. Anything that can't be asked for is said back with what can. */
export function choiceMeant(words: string | undefined, level: string | undefined, before: Choice, read: ModelsRead): Choice {
  const choice = words ? choiceNamed(words, offersOf(read.standings), read.families) : before;
  if (!choice) throw new ToolInputError(`"${words}" is none of their models. They have: ${listed(read)}.`);
  const model = modelOf(choice, read);
  if (!model) throw new ToolInputError(`Their plan doesn't have "${words}". They have: ${listed(read)}.`);
  if (!level) return choice;
  const levels = levelsOf(model);
  const wanted = level.toLowerCase().trim();
  const found = levels.find((each) => each === wanted || thinkingLabel(each).toLowerCase() === wanted);
  if (!found) throw new ToolInputError(`${model.name} thinks at ${levels.map(thinkingLabel).join(", ")}.`);
  return { ...choice, level: found };
}

const until = (choice: Choice, read: ModelsRead, now: number) => {
  const model = modelOf(choice, read);
  return model ? spentUntil(model, read.standings, now) : null;
};

/** A program that has never said anything here isn't connected, as far as anybody knows. */
const heardOf = (maker: Maker, read: ModelsRead) => !onPlan(maker) || (read.chat.main ?? read.settings.main).maker === maker || Boolean(read.standings[maker]?.models?.length || read.standings[maker]?.windows?.length);

/** What stands in the way of a choice now, for whoever just made it. */
export function inTheWay(choice: Choice, read: ModelsRead, now: number, timeZone: string) {
  const spent = until(choice, read, now);
  const name = modelOf(choice, read)?.name ?? MAKER_NAME[choice.maker];
  return [
    spent ? `${name} is used up until ${whenAgain(spent, now, timeZone)}: until then the next in their order answers, and then it does by itself.` : "",
    heardOf(choice.maker, read) ? "" : `${MAKER_NAME[choice.maker]} hasn't been seen on their computer yet; it is connected in Settings, Connections, and the next in their order answers until it is.`,
  ].filter(Boolean).join(" ");
}

/** The person's own request names this maker or a model of it. */
export function namesMaker(words: string, maker: Maker, read: ModelsRead) {
  const names = maker === "spectra" ? ["spectra ai"] : [...(maker === "claude" ? ["claude"] : ["chat ?gpt", "gpt", "codex"]), ...read.families.makers[maker].families.map((family) => family.name.toLowerCase())];
  return new RegExp(`(^|[^a-z])(${names.join("|")})([^a-z]|$)`).test(words.toLowerCase());
}

/**
 * What a helper is asked with: a model that was named, the one for simple jobs,
 * or the one helpers here use. `asked`: the person's words that named it, which
 * another maker's AI needs unless they set it so themselves.
 */
export function helperChoice(job: { model?: string; thinking?: string; simple?: boolean; asked?: string; files?: boolean }, read: ModelsRead, project: boolean): Choice {
  const offers = offersOf(read.standings);
  const main = choiceFor("main", read.settings, read.chat);
  const usual = choiceFor(job.simple ? "simple" : "helper", read.settings, read.chat, null, offers, read.families);
  // Nobody without tools for the project's files is sent to look in them, unless they were named.
  const own = project && onPlan(main.maker) && !onPlan(usual.maker) ? (job.simple ? cheapest(main.maker, offers, read.families) : main) : usual;
  const choice = choiceMeant(job.model, job.thinking, own, read);
  if (job.model && choice.maker !== main.maker && choice.maker !== usual.maker && !job.asked)
    throw new ToolInputError(`Not started: this chat is on ${MAKER_NAME[main.maker]}, and a helper is on ${MAKER_NAME[choice.maker]} only when the person asked for that. If they did, ask again with the same model and their words in asked. If they didn't, leave model out.`);
  if (project && job.files && !onPlan(choice.maker)) throw new ToolInputError(`${MAKER_NAME[choice.maker]} has no tools for a project's files. Leave model out, or name one of ${MAKER_NAME.claude} or ${MAKER_NAME.codex}.`);
  return choice;
}

/* --------------------------------------------------------------- Told */

const SPAN = { session: "this session", week: "this week", month: "this month" } as const;

export function modelsTold(read: ModelsRead, now: number, timeZone: string, project: boolean): string {
  const { settings, chat, standings, families } = read;
  const offers = offersOf(standings);
  const again = (at: number) => whenAgain(at, now, timeZone);
  const main = choiceFor("main", settings, chat);
  const { order } = answerOrder({ choice: main, settings, standings, now, projects: project, list: families });
  const helpers = chat.helpers ?? settings.helpers;
  const simple = chat.simple ?? settings.simple;
  const then = order.filter((each) => !sameModel(each.choice, main)).map((each) => each.model.name);
  const maker = (of: (typeof PLAN_MAKERS)[number]) => {
    const newest = newestOf(of, read);
    if (!heardOf(of, read)) return `${MAKER_NAME[of]}: not seen on their computer yet, so perhaps not connected (Settings, Connections). Its models: ${newest.map((model) => model.name).join(", ")}.`;
    const cheap = cheapest(of, offers, families).family;
    const each = newest.map((model, at) => {
      const spent = spentUntil(model, standings, now);
      const about = [at === 0 && newest.length > 1 ? "strongest" : "", model.family === cheap ? "cheapest" : "", spent ? `used up until ${again(spent)}` : ""].filter(Boolean);
      return `${model.name}${about.length ? ` (${about.join(", ")})` : ""}`;
    });
    const windows = (standings[of]?.windows ?? []).filter((window) => !window.resetsAt || window.resetsAt > now);
    const left = windows.map((window) => {
      const family = window.family && (families.makers[of].families.find((known) => known.id === window.family)?.name ?? window.family);
      return `${Math.max(0, Math.round(100 - window.usedPercent))}% left ${SPAN[window.span]}${family ? ` for ${family}` : ""}${window.resetsAt ? `, new at ${again(window.resetsAt)}` : ""}`;
    });
    const levels = newest.find((model) => model.levels?.length)?.levels ?? USUAL_LEVELS;
    return `${MAKER_NAME[of]}, on their own plan: ${each.join(", ")}. ${left.length ? left.join("; ") : "How much is left isn't known yet: Settings, AI models shows it"}. Thinking: ${levels.map(thinkingLabel).join(", ")}.`;
  };
  const spectra = standings.spectra?.spent?.find((each) => each.until > now)?.until;
  return [
    `This chat: ${named(main, read)}${chat.main ? "" : " (as in Settings)"}.${order[0] && !sameModel(order[0].choice, main) ? ` It can't answer now, so ${order[0].model.name} does.` : ""}`,
    `Helpers: ${helpers === "same" ? "the same as the chat" : named(helpers, read)}. Simple helpers: ${simple === "cheapest" ? `the cheapest, now ${named(cheapest(main.maker, offers, families), read)}` : named(simple, read)}.`,
    `At a limit: ${then.length ? then.join(", then ") : "it stops until the limit is over"}.`,
    `Settings: main model ${named(settings.main, read)}.`,
    "What they have, strongest first:",
    ...PLAN_MAKERS.map(maker),
    `${MAKER_NAME.spectra}: one AI, always there${spectra ? `, used up until ${again(spectra)}` : ""}${project ? ", without tools for a project's files" : ""}. Thinking: ${USUAL_LEVELS.map(thinkingLabel).join(", ")}.`,
  ].join("\n");
}

/** What they keep choosing although it isn't their default. */
export function habitOf(choice: Choice, read: ModelsRead, picks: ReadonlyArray<{ title: string; main: string }>): string {
  if (sameModel(choice, read.settings.main)) return "";
  const like = picks.filter((pick) => {
    const own = readChoice(pick.main);
    return own && sameModel(own, choice);
  });
  if (like.length < HABIT) return "";
  return `Lately they chose ${modelOf(choice, read)?.name ?? MAKER_NAME[choice.maker]} in ${like.length} other chats: ${like.slice(0, 8).map((pick) => `"${pick.title}"`).join(", ")}. If that looks like a habit, you may end your reply with one line offering to make it their default (what they use it for, in their words). Offer it once, and change nothing before they say yes.`;
}

/* ---------------------------------------------------------------- The tool */

const ACTIONS = ["look", "use", "default"] as const;
type ModelsArgs = { action: (typeof ACTIONS)[number]; for: Role; model?: string; thinking?: string; now?: boolean; asked?: string; atLimit?: string[] };
const BACK = /^(settings|default|as in settings)$/i;

export function modelsTool(session: HarnessSession): HarnessTool<ModelsArgs> {
  const port = session.backend.models!;
  const { timeZone } = session.backend;
  const project = session.backend.code?.own === true;
  const special = (role: Role, words: string | undefined) =>
    role === "helpers" && /^same\b/i.test(words ?? "") ? ("same" as const) : role === "simple" && /^cheap(est)?\b/i.test(words ?? "") ? ("cheapest" as const) : null;
  const shown = (value: "same" | "cheapest" | Choice, read: ModelsRead) => (value === "same" ? "the same as the chat" : value === "cheapest" ? "the cheapest" : named(value, read));

  /** A change of Settings goes the same way as every other one: checked, kept to be undone, shown. */
  const asSettings = commandTool<{ patch: Record<string, unknown> }>(session, {
    name: "models",
    description: "",
    parameters: { type: "object", properties: {} },
    effect: "settings",
    label: () => "",
    doneLabel: () => "Changed your models",
    parse: (raw) => raw as { patch: Record<string, unknown> },
    command: ({ patch }) => ({ command: "change_spectra_settings", args: { patch } }),
  });
  const patchFor = async (args: ModelsArgs) => {
    const read = await port.read();
    const { settings } = read;
    const word = special(args.for, args.model);
    const own = args.for === "chat" ? settings.main : args.for === "helpers" ? settings.helpers : settings.simple;
    const before = typeof own === "string" ? settings.main : own;
    const chosen = word ?? (args.model || args.thinking ? choiceMeant(args.model, args.thinking, before, read) : null);
    const order = args.atLimit?.map((words) => choiceMeant(words, undefined, settings.main, read));
    const models: StoredModels = {
      ...(chosen ? { [KEY[args.for]]: typeof chosen === "string" ? chosen : writeChoice(chosen) } : {}),
      // The main one's own maker stays in it, last, for a chat that is on another.
      ...(order ? { atLimit: [...order, ...(order.length ? settings.atLimit.filter((each) => each.maker === settings.main.maker && !order.some((other) => sameModel(other, each))) : [])].map(writeChoice) } : {}),
    };
    return { patch: { ai: { models, ...(models.main ? { runtimeChosen: true } : {}) } }, said: [chosen ? `${DEFAULT_OF[args.for]}: ${shown(chosen, read)}` : "", order ? `at a limit: ${order.map((each) => modelOf(each, read)!.name).join(", then ") || "stop"}` : ""].filter(Boolean).join("; "), chosen, read };
  };

  const changeHere = async (args: ModelsArgs): Promise<ToolOutcome> => {
    const read = await port.read();
    const key = KEY[args.for];
    if (args.model && BACK.test(args.model)) {
      await port.set({ [key]: null }, args.now === true);
      return { ok: true, doneLabel: "Back to the model in your settings", content: `${WHOSE[args.for]} follows Settings again.` };
    }
    const offers = offersOf(read.standings);
    const word = special(args.for, args.model);
    const before = choiceFor(args.for === "chat" ? "main" : args.for === "helpers" ? "helper" : "simple", read.settings, read.chat, null, offers, read.families);
    const choice = word ?? choiceMeant(args.model, args.thinking, before, read);
    await port.set({ [key]: typeof choice === "string" ? choice : writeChoice(choice) }, args.now === true);
    if (typeof choice === "string") return { ok: true, doneLabel: "Changed the helpers' model", content: `From now on ${WHOSE[args.for]} use ${shown(choice, read)}.` };
    const habit = args.for === "chat" ? habitOf(choice, read, await port.picks().catch(() => [])) : "";
    const name = modelOf(choice, read)?.name ?? MAKER_NAME[choice.maker];
    return {
      ok: true,
      doneLabel: args.for === "chat" ? `*${name}* answers here now` : `*${name}* for ${args.for === "helpers" ? "helpers" : "simple helpers"} here`,
      content: [
        args.for !== "chat"
          ? `New helpers here use ${named(choice, read)}${args.for === "simple" ? " for simple jobs" : ""}. One already at work keeps its own.`
          : args.now
            ? `${named(choice, read)} goes on from here: this reply is handed over as it stands, with everything said and done.`
            : `${named(choice, read)} answers this chat from the next message on. You finish this one.`,
        inTheWay(choice, read, session.now(), timeZone),
        project && args.for === "chat" && !onPlan(choice.maker) ? `${MAKER_NAME[choice.maker]} has no tools for the project's files: it can talk about it, not work in it. Say so.` : "",
        habit,
      ].filter(Boolean).join(" "),
    };
  };

  return {
    name: "models",
    description:
      "Which AI model answers in this chat and which its helpers use. look: what this chat, its helpers and simple helpers use now, every model they have with the strongest and the cheapest, how much of their plan is left and when it is new again. use {for, model?, thinking?, now?}: changes it here only. for is chat (default), helpers or simple (helpers for plain gathering and sorting). model is a name as people say it (Opus, Sonnet 5.6, ChatGPT, Spectra AI), \"same\" for helpers, \"cheapest\" for simple, or \"settings\" to follow Settings again; a name without a number is always the newest. thinking is how hard it thinks. It counts from the next message; now: true only when they want this very reply to go on with it. Change this chat's model only when they ask for it. default {for, model?, thinking?, atLimit?, asked}: changes Settings for every new chat, only when they asked for that in words, which go in asked; atLimit is who goes on when a limit is reached, in order. Say what you changed; they can undo it. When they ask which model to use, or how much is left, look first and answer from it. When they keep choosing another model for one kind of work, you may offer once to make it the default, never do it by yourself.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...ACTIONS] },
        for: { type: "string", enum: [...ROLES], description: "use, default: whose model. Left out: the chat's." },
        model: { type: "string" },
        thinking: { type: "string", description: "use, default: a level as look lists them." },
        now: { type: "boolean", description: "use: also for the reply being written." },
        atLimit: { type: "array", items: { type: "string" }, description: "default: who goes on at a limit, first to last. Empty: stop there." },
        asked: { type: "string", description: "default: the person's own words that asked for it." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    effect: (args) => (args.action === "look" ? "read" : "settings"),
    category: (args) => (args.action === "default" ? asSettings.category?.({ patch: { ai: { models: {} } } }) : undefined),
    label: (args) => (args.action === "look" ? "Looking at your models" : args.action === "default" ? "Changing your default model" : `Changing the model ${args.for === "helpers" || args.for === "simple" ? "of helpers here" : "of this chat"}`),
    question: (args) => (args.action === "default" ? `Change your settings: ${[args.model || args.thinking ? `${DEFAULT_OF[args.for]}: ${[args.model, args.thinking].filter(Boolean).join(", ")}` : "", args.atLimit ? `at a limit: ${args.atLimit.join(", then ") || "stop"}` : ""].filter(Boolean).join("; ")}?` : `Use ${[args.model, args.thinking].filter(Boolean).join(", ")} for ${WHOSE[args.for]}?`),
    parse: (raw): ModelsArgs => {
      const action = ACTIONS.find((each) => each === raw.action);
      if (!action) throw new ToolInputError(`action is one of ${ACTIONS.join(", ")}.`);
      const role = raw.for === undefined || raw.for === null ? "chat" : ROLES.find((each) => each === raw.for);
      if (!role) throw new ToolInputError(`for is one of ${ROLES.join(", ")}.`);
      if (action === "look") return { action, for: role };
      const model = optionalString(raw, "model", 80)?.trim();
      const thinking = optionalString(raw, "thinking", 20)?.trim();
      const asked = optionalString(raw, "asked", 400)?.trim();
      const atLimit = action === "default" && Array.isArray(raw.atLimit) ? raw.atLimit.filter((each): each is string => typeof each === "string" && Boolean(each.trim())).slice(0, 6) : undefined;
      if (!model && !thinking && !atLimit) throw new ToolInputError(`${action} needs model or thinking${action === "default" ? ", or atLimit" : ""}.`);
      if (action === "default" && !asked) throw new ToolInputError("A default is changed only when the person asked for it. Give their words in asked. If they didn't, use {model} changes this chat alone.");
      return { action, for: role, ...(model ? { model } : {}), ...(thinking ? { thinking } : {}), ...(action === "use" && raw.now === true ? { now: true } : {}), ...(atLimit ? { atLimit } : {}), ...(asked ? { asked } : {}) };
    },
    stage: async (args, ctx: ToolContext) => {
      if (args.action === "default") await asSettings.stage?.({ patch: (await patchFor(args)).patch }, ctx);
    },
    execute: async (args, ctx) => {
      if (args.action === "look") return { ok: true, content: modelsTold(await port.read(), session.now(), timeZone, project), doneLabel: "Looked at your models" };
      if (args.action === "use") return changeHere(args);
      const { patch, said, chosen, read } = await patchFor(args);
      const done = await asSettings.execute({ patch }, ctx);
      if (!done.ok || done.pause) return done;
      return { ...done, content: [`Settings now say ${said}. New chats follow it; this one keeps its own. Tell them, and that it can be undone.`, chosen && typeof chosen !== "string" ? inTheWay(chosen, read, session.now(), timeZone) : ""].filter(Boolean).join(" ") };
    },
  };
}
