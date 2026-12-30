import { ToolInputError, type HarnessTool } from "../types";
import type { HelperRead, ModelsRead } from "../backend";
import { choiceNamed, offersOf, writeChoice } from "../../../../../../shared/models";
import { stringList } from "./app";
import { helperChoice, inTheWay, named, namesMaker } from "./models";
import { optionalString, requireString, type HarnessSession } from "./shared";

/*
 * Giving a separate job away (docs/ai/HARNESS.md, "Helpers"), the same in a
 * thread, a work and a code project. The chat does the work; a helper is for
 * the rare job beside it. How many work at once is kept where they are
 * started (convex/helpers.ts), not here.
 */

const ACTIONS = ["ask", "answer", "read", "stop"] as const;
type HelpersArgs = { action: (typeof ACTIONS)[number]; name: string; task?: string; about?: string; edits?: string[]; files?: boolean; then?: string; last?: number; find?: string; model?: string; thinking?: string; simple?: boolean; asked?: string; answer?: string };

export const HELPER_SAYS: Record<HelperRead["state"], string> = { working: "still working", waiting: "waiting for a place", asking: "waiting for an answer", done: "back", stopped: "stopped before finishing" };

/** Which AI does it. */
const WITH_MODELS = " It works with the AI they set for helpers, usually the one of this chat. When the person says which AI a helper is to be (\"let Haiku look for sources\", \"a helper on Spectra AI\"), always give that name in model. Otherwise leave model out, unless the job clearly needs a stronger or weaker one of the same maker; another maker's AI is only ever the person's wish, with their words in asked. simple: true when the job is plain gathering, copying or sorting, for the cheap model; anything to weigh, write or decide is not simple. The result says which AI took the job.";

/** One that changes a project's files has its own copy of them. */
const IN_A_PROJECT = " files: true when the job changes the project's files: the helper then works in a separate copy of the project as it is now, and once it is back you put its work in with code_project bring_in, look at the whole and run it. Give two helpers different files.";

export function helpersTool(session: HarnessSession): HarnessTool<HelpersArgs> {
  const project = session.backend.code?.own === true;
  return {
    name: "helpers",
    description:
      "Give one separate job to a helper that works beside you while you carry on. You do the work yourself: most requests need no helper, and steps that follow from each other never do. Use one only when a job stands on its own and would hold the person up or fill this chat with reading: going through many sources, making a deck or quiz from finished material while the essay goes on. ask {name, task, about}: name is one or two words for what it does (Sources, Flashcards), and a name there has been here already is the same helper again, with what it knows, so prefer that when the job is of the same kind. Jobs that have nothing to do with each other are separate helpers, asked in the same step, never one with two jobs. One more than there is room for waits its turn and starts by itself. It doesn't see this chat, so task says everything: what to do, from which artifacts (ids), and what to come back with. What it can't find it asks you, and you answer or ask the person, so never tell it not to ask, to assume something or to leave a gap. Where the person's own words matter, hand them over instead of retelling them: last gives it the newest messages of this chat, find those that hold certain words. about is what the person reads of it, a few words in their language that start with what it is doing (Finding two studies above 40 °C). What you gave away is its job alone: never do, start or double-check any part of it meanwhile. edits lists the artifacts it may change; it can always make new ones, and you leave those alone until it is back. then says what you will go on with once it is back, when something must follow. Its report comes to you by itself: don't wait, ask again or tell the person about helpers beyond a clause such as \"the flashcards are being made meanwhile\". A helper that lacks something stops and asks you: answer {name, answer} gives it what it needs, from this chat, the record or a look at the source, and it goes on where it was. What only the person can know you ask them first; never make an answer up. read {name} gives its last report or question again. stop {name} ends it." +
      (session.backend.models ? WITH_MODELS : "") +
      (project ? IN_A_PROJECT : ""),
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...ACTIONS] },
        name: { type: "string" },
        task: { type: "string", description: "ask: the whole job, on its own." },
        about: { type: "string", description: "ask: the job in a few words, for the person." },
        edits: { type: "array", items: { type: "string" }, description: "ask: ids of existing artifacts it may change." },
        ...(project ? { files: { type: "boolean", description: "ask: it changes the project's files, in a copy of its own." } } : {}),
        last: { type: "number", description: "ask: how many of this chat's newest messages it gets word for word, up to 20." },
        find: { type: "string", description: "ask: it also gets earlier messages of this chat that hold these words." },
        ...(session.backend.models
          ? {
              simple: { type: "boolean", description: "ask: plain gathering or sorting." },
              model: { type: "string", description: "ask: the model by name, when it isn't the usual one." },
              thinking: { type: "string", description: "ask: how hard it thinks (Low, Medium, High)." },
              asked: { type: "string", description: "ask: the person's words that named another maker's AI." },
            }
          : {}),
        then: { type: "string", description: "ask: what you do with it once it is back." },
        answer: { type: "string", description: "answer: everything it asked for." },
      },
      required: ["action", "name"],
      additionalProperties: false,
    },
    effect: "read",
    label: (args) =>
      args.action === "ask" ? `Starting on *${args.name}* beside this` : args.action === "answer" ? `Answering *${args.name}*` : args.action === "read" ? `Reading what *${args.name}* found` : `Stopping *${args.name}*`,
    parse: (raw) => {
      const action = ACTIONS.find((each) => each === raw.action);
      if (!action) throw new ToolInputError(`action is one of ${ACTIONS.join(", ")}.`);
      const name = requireString(raw, "name", 40);
      if (action === "answer") return { action, name, answer: requireString(raw, "answer", 6_000) };
      if (action !== "ask") return { action, name };
      const then = optionalString(raw, "then", 600)?.trim();
      const about = optionalString(raw, "about", 120)?.trim();
      const find = optionalString(raw, "find", 200)?.trim();
      const model = optionalString(raw, "model", 80)?.trim();
      const thinking = optionalString(raw, "thinking", 20)?.trim();
      const asked = optionalString(raw, "asked", 400)?.trim();
      const last = typeof raw.last === "number" && raw.last >= 1 ? Math.min(20, Math.round(raw.last)) : 0;
      return {
        action,
        name,
        task: requireString(raw, "task", 6_000),
        ...(about ? { about } : {}),
        ...(Array.isArray(raw.edits) && raw.edits.length ? { edits: stringList(raw, "edits", 6) } : {}),
        ...(project && raw.files === true ? { files: true } : {}),
        ...(last ? { last } : {}),
        ...(find ? { find } : {}),
        ...(then ? { then } : {}),
        ...(raw.simple === true ? { simple: true } : {}),
        ...(model ? { model } : {}),
        ...(thinking ? { thinking } : {}),
        ...(asked ? { asked } : {}),
      };
    },
    execute: async ({ action, name, answer, task, model, thinking, asked: theirWords, ...rest }) => {
      const port = session.backend.helpers;
      if (!port) return { ok: false, content: "Helpers aren't available here. Do it yourself." };
      const missing = { ok: false, content: `There is no helper called ${name} here.` };
      if (action === "ask") {
        const models = await session.backend.models?.read();
        const nameTheyGave = (words: string | undefined, read: ModelsRead) => {
          const maker = words && choiceNamed(words, offersOf(read.standings), read.families)?.maker;
          return Boolean(maker && namesMaker(session.prompt, maker, read));
        };
        const choice = models && helperChoice({ ...rest, model, thinking, asked: theirWords ?? (nameTheyGave(model, models) ? session.prompt : undefined) }, models, project);
        const asked = await port.ask({ name, task: task!, ...rest, ...(choice ? { model: writeChoice(choice) } : {}) });
        const who = models && choice && asked.came !== "joined" ? ` It works with ${named(choice, models)}.${[inTheWay(choice, models, session.now(), session.backend.timeZone)].filter(Boolean).map((words) => ` ${words}`)}` : "";
        const meanwhile = "That job is its own now, so do none of it yourself, not even to check it. Carry on with your own part; if nothing is left, finish your reply. Its report comes to you by itself, now or after this reply.";
        return {
          ok: true,
          doneLabel: asked.came === "waits" ? `*${asked.name}* starts when there is a place` : `*${asked.name}* is being done beside this`,
          content:
            asked.came === "joined"
              ? `${asked.name} was at it still and takes this into what it is doing.`
              : asked.came === "waits"
                ? `${asked.name} waits for a place, or for an artifact another helper is changing, and starts by itself.${who} ${meanwhile}`
                : `${asked.name} has started.${who} ${meanwhile}`,
        };
      }
      if (action === "answer") {
        const heard = await port.answer({ name, text: answer! });
        if (heard === "missing") return missing;
        if (heard === "theirs") return { ok: false, content: `${name} asked for leave to do something, and only the person gives that. It shows them at the foot of this chat; you can't answer it.` };
        return heard === "given" ? { ok: true, doneLabel: `Answered *${name}*`, content: `${name} goes on with that.` } : { ok: false, content: `${name} isn't waiting for an answer any more.` };
      }
      if (action === "stop") {
        const ended = await port.stop(name);
        return ended === "missing" ? missing : { ok: true, doneLabel: `Stopped *${name}*`, content: ended === "stopped" ? `${name} has stopped.` : `${name} wasn't working.` };
      }
      const helper = (await port.read()).find((each) => each.name.toLocaleLowerCase() === name.toLocaleLowerCase());
      if (!helper) return missing;
      return { ok: true, doneLabel: `Read what *${helper.name}* found`, content: `${helper.name} is ${HELPER_SAYS[helper.state]}. Its job: ${helper.task}${helper.asks ? `\n\nIt asks:\n${helper.asks.question}` : ""}${helper.report ? `\n\nIts report:\n${helper.report}` : ""}` };
    },
  };
}

/** A helper's own way to ask: it stops here, takes no place meanwhile, and goes on with all it has once it is answered. */
export function askChatTool(): HarnessTool<{ question: string }> {
  return {
    name: "ask_chat",
    description:
      "Ask the chat that gave you this job when you lack something you can't find: a fact, a file, a choice that changes the result. First look where it would be (the job, the record, their things, the project's files). Then ask at once and never guess, make it up or work around it. Say what you looked for, what you need and why, and ask everything you need together. You stop here and go on from this point, with all you have, once you are answered.",
    parameters: { type: "object", properties: { question: { type: "string" } }, required: ["question"], additionalProperties: false },
    effect: "read",
    label: () => "Asking the chat",
    parse: (raw) => ({ question: requireString(raw, "question", 4_000) }),
    execute: async ({ question }) => ({ ok: true, content: "", pause: { kind: "question", question, allowText: true } }),
    answer: (_, answer) => {
      const said = answer.kind === "question" ? answer.text?.trim() || answer.choiceLabel : undefined;
      return said ? { ok: true, content: `The answer: ${said}`, doneLabel: "Got the answer" } : { ok: false, content: "There was no answer. Do what you can without it and say in your report what is missing." };
    },
  };
}
