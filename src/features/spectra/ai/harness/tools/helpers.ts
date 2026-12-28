import { ToolInputError, type HarnessTool } from "../types";
import type { HelperRead } from "../backend";
import { stringList } from "./app";
import { optionalString, requireString, type HarnessSession } from "./shared";

/*
 * Giving a separate job away, from a work's own chat (docs/ai/HARNESS.md,
 * "Helpers"). The chat does the work; a helper is for the rare job beside it.
 * Its limits are kept where helpers are started, not here.
 */

const ACTIONS = ["ask", "read", "stop"] as const;
type HelpersArgs = { action: (typeof ACTIONS)[number]; name: string; task?: string; about?: string; edits?: string[]; then?: string };

const SAYS: Record<HelperRead["state"], string> = { working: "still working", done: "back", stopped: "stopped before finishing" };

export function helpersTool(session: HarnessSession): HarnessTool<HelpersArgs> {
  return {
    name: "helpers",
    description:
      "Give one separate job to a helper that works beside you while you carry on. You do the work yourself: most requests need no helper, and steps that follow from each other never do. Use one only when a job stands on its own and would hold the person up or fill this chat with reading: going through many sources, making a deck or quiz from finished material while the essay goes on. ask {name, task, about}: name is one or two words for what it does (Sources, Flashcards), and a name this work already has is the same helper again, with what it knows, so prefer that when the job is of the same kind. Two jobs that have nothing to do with each other are two helpers, both asked in the same step, never one with two jobs. It sees the work's record but not this chat, so task says everything: what to do, from which artifacts (ids), and what to come back with. about is what the person reads of it, a few words in their language that start with what it is doing (Finding two studies above 40 °C). What you gave away is its job alone: never do, start or double-check any part of it meanwhile. edits lists the artifacts it may change; it can always make new ones, and you leave those alone until it is back. then says what you will go on with once it is back, when something must follow. Its report comes to you by itself: don't wait, ask again or tell the person about helpers beyond a clause such as \"the flashcards are being made meanwhile\". read {name} gives its last report again. stop {name} ends it. Two can work at once.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...ACTIONS] },
        name: { type: "string" },
        task: { type: "string", description: "ask: the whole job, on its own." },
        about: { type: "string", description: "ask: the job in a few words, for the person." },
        edits: { type: "array", items: { type: "string" }, description: "ask: ids of existing artifacts it may change." },
        then: { type: "string", description: "ask: what you do with it once it is back." },
      },
      required: ["action", "name"],
      additionalProperties: false,
    },
    effect: "read",
    label: (args) => (args.action === "ask" ? `Starting on *${args.name}* beside this` : args.action === "read" ? `Reading what *${args.name}* found` : `Stopping *${args.name}*`),
    parse: (raw) => {
      const action = ACTIONS.find((each) => each === raw.action);
      if (!action) throw new ToolInputError(`action is one of ${ACTIONS.join(", ")}.`);
      const name = requireString(raw, "name", 40);
      if (action !== "ask") return { action, name };
      const then = optionalString(raw, "then", 600)?.trim();
      const about = optionalString(raw, "about", 120)?.trim();
      return {
        action,
        name,
        task: requireString(raw, "task", 6_000),
        ...(about ? { about } : {}),
        ...(Array.isArray(raw.edits) && raw.edits.length ? { edits: stringList(raw, "edits", 6) } : {}),
        ...(then ? { then } : {}),
      };
    },
    execute: async (args, ctx) => {
      const port = session.backend.helpers;
      if (!port) return { ok: false, content: "Helpers aren't available here. Do it yourself." };
      if (args.action === "ask") {
        const { name, joined } = await port.ask({ name: args.name, task: args.task!, ...(args.about ? { about: args.about } : {}), ...(args.edits ? { edits: args.edits } : {}), ...(args.then ? { then: args.then } : {}), toolCallId: ctx.toolCallId });
        return { ok: true, doneLabel: `*${name}* is being done beside this`, content: joined ? `${name} was still working and takes this into what it is doing.` : `${name} has started. That job is its own now, so do none of it yourself, not even to check it. Carry on with your own part; if nothing is left, finish your reply. Its report comes to you by itself, now or after this reply.` };
      }
      if (args.action === "stop") {
        const ended = await port.stop(args.name);
        return ended === "missing" ? { ok: false, content: `This work has no helper called ${args.name}.` } : { ok: true, doneLabel: `Stopped *${args.name}*`, content: ended === "stopped" ? `${args.name} has stopped.` : `${args.name} wasn't working.` };
      }
      const helper = (await port.read()).find((each) => each.name.toLocaleLowerCase() === args.name.toLocaleLowerCase());
      if (!helper) return { ok: false, content: `This work has no helper called ${args.name}.` };
      return { ok: true, doneLabel: `Read what *${helper.name}* found`, content: `${helper.name} is ${SAYS[helper.state]}. Its job: ${helper.task}${helper.report ? `\n\nIts report:\n${helper.report}` : ""}` };
    },
  };
}
