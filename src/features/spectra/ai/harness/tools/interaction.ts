import { ToolInputError, type HarnessTool, type InputOption, type TodoItem } from "../types";
import { ARTIFACT_TYPE_KEYS } from "../../../artifacts/types";
import { WIDGET_LIMITS, WidgetLimitError, checkWidgetHtml } from "../../../widgets/widget-document";
import { requireString, type HarnessSession } from "./shared";
import { agentBlock } from "../prompt";
import { SPECTRA_AGENT_ID } from "../../../../../../shared/agents/builtin";

/*
 * Talking with the user during a run: a question that pauses the run until
 * they answer, a visible to-do list for longer work, and an inline widget.
 */

type AskArgs = { question: string; options: InputOption[]; allowText: boolean };

/** What an option can be, beyond words: any type of work, a thread or a folder. */
const ITEM_TYPES = new Set<string>([...ARTIFACT_TYPE_KEYS, "thread", "folder"]);

export function askUserTool(): HarnessTool<AskArgs> {
  return {
    name: "ask_user",
    description:
      "Ask a question the user explicitly requests, or one needed to proceed (which of two similar items, a missing choice that changes the result). Almost always offer 2-4 options: concrete, likely answers written from what you know of the user and the task (each a short label, with a description when the difference is not obvious), so the user can answer with one press. The user can always add a note or write their own answer, so never add an \"Other\" option. Leave options out only for a truly open answer (a name, a title, a topic to write about). The run waits for the reply. Otherwise do not ask for anything you can find out or sensibly assume. When the choice is between things in Spectra (which board, document, task, thread or folder), give each option its item ({ type, id }) and its name as the label: it shows as that thing, with its icon.",
    parameters: {
      type: "object",
      properties: {
        question: { type: "string", description: "One plain question." },
        options: {
          type: "array",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              description: { type: "string" },
              item: {
                type: "object",
                description: `The Spectra item this option is. type: ${[...ITEM_TYPES].join(", ")}.`,
                properties: { type: { type: "string" }, id: { type: "string" } },
                required: ["type", "id"],
              },
            },
            required: ["label"],
          },
        },
        allowText: { type: "boolean", description: "Accept a typed answer. Default true." },
      },
      required: ["question"],
      additionalProperties: false,
    },
    effect: "read",
    label: () => "Asking you a question",
    parse: (raw) => {
      const options = Array.isArray(raw.options) ? raw.options : [];
      if (options.length > 6) throw new ToolInputError("Offer at most 6 options.");
      return {
        question: requireString(raw, "question", 600),
        options: options.map((option, index) => {
          const value = option && typeof option === "object" ? (option as Record<string, unknown>) : {};
          const label = typeof value.label === "string" ? value.label.trim() : typeof option === "string" ? option.trim() : "";
          if (!label) throw new ToolInputError(`options[${index}].label is required.`);
          const item = value.item && typeof value.item === "object" ? (value.item as Record<string, unknown>) : undefined;
          const itemType = typeof item?.type === "string" ? item.type.trim() : "";
          const itemId = typeof item?.id === "string" ? item.id.trim() : "";
          if (item && (!ITEM_TYPES.has(itemType) || !itemId || itemId.length > 200))
            throw new ToolInputError(`options[${index}].item needs a type (${[...ITEM_TYPES].join(", ")}) and an id.`);
          return {
            key: `option-${index + 1}`,
            label: label.slice(0, 160),
            ...(typeof value.description === "string" && value.description.trim()
              ? { description: value.description.trim().slice(0, 300) }
              : {}),
            ...(item ? { item: { type: itemType, id: itemId } } : {}),
          };
        }),
        allowText: raw.allowText !== false || !options.length,
      };
    },
    execute: async (args) => ({
      ok: true,
      content: "",
      pause: {
        kind: "question",
        question: args.question,
        ...(args.options.length ? { options: args.options } : {}),
        allowText: args.allowText,
      },
    }),
    answer: (args, answer) => {
      if (answer.kind !== "question") return { ok: false, content: "The user did not answer the question." };
      const option = answer.choiceKey ? args.options.find((candidate) => candidate.key === answer.choiceKey) : undefined;
      const chosen = option ? `${option.label}${option.item ? ` (${option.item.type} ${option.item.id})` : ""}` : undefined;
      const picked = chosen || answer.choiceLabel;
      const note = answer.text?.trim();
      const content =
        picked && note
          ? `The user chose: ${picked}
Their note: ${note}`
          : picked || note
            ? `The user answered: ${picked || note}`
            : "The user skipped the question. Use your best judgement and say what you assumed.";
      return {
        ok: true,
        content,
        doneLabel: "Got your answer",
      };
    },
  };
}

type TodoArgs = { todos: TodoItem[] };

export function updateTodosTool(session: HarnessSession): HarnessTool<TodoArgs> {
  return {
    name: "update_todos",
    description:
      "Keep a short visible to-do list for work with three or more steps. Send the whole list each time; mark one item in_progress while you work on it and completed as soon as it is done. Skip it for quick requests.",
    parameters: {
      type: "object",
      properties: {
        todos: {
          type: "array",
          items: {
            type: "object",
            properties: {
              content: { type: "string" },
              status: { type: "string", enum: ["pending", "in_progress", "completed"] },
            },
            required: ["content", "status"],
          },
        },
      },
      required: ["todos"],
      additionalProperties: false,
    },
    effect: "read",
    label: () => "Planning the steps",
    parse: (raw) => {
      if (!Array.isArray(raw.todos)) throw new ToolInputError("todos must be a list.");
      if (raw.todos.length > 20) throw new ToolInputError("Keep the list to 20 items or fewer.");
      return {
        todos: raw.todos.map((item, index) => {
          const value = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
          const content = typeof value.content === "string" ? value.content.trim() : "";
          if (!content) throw new ToolInputError(`todos[${index}].content is required.`);
          const status = value.status;
          if (status !== "pending" && status !== "in_progress" && status !== "completed")
            throw new ToolInputError(`todos[${index}].status must be pending, in_progress or completed.`);
          return { content: content.slice(0, 200), status };
        }),
      };
    },
    execute: async (args) => {
      session.todos = args.todos;
      const done = args.todos.filter((todo) => todo.status === "completed").length;
      return { ok: true, content: `To-do list updated (${done} of ${args.todos.length} done).`, todos: args.todos, doneLabel: "Updated the plan" };
    },
  };
}

type WidgetArgs = { title: string; html: string };

export function showWidgetTool(): HarnessTool<WidgetArgs> {
  return {
    name: "show_widget",
    description: `Show an interactive HTML or SVG visual inline in the conversation: a slider demo, a small simulation, a calculator, a chart, a labelled diagram. Write a fragment (no <html> or <head>) with inline <style> and <script>. It runs sandboxed with no network: no external scripts, styles, fonts, images or fetch. Colour it with the theme variables (var(--paper-0), var(--ink-1), var(--blue), var(--blue-tint), var(--font-ui) and the rest in the frontend-design skill); they follow light and dark mode. It sits directly on the conversation's page with the app's typefaces, so don't paint a page background or wrap it in a card: draw on the page, with var(--paper-1) only for a panel that needs one. Numbers and readouts are in var(--font-ui) with font-variant-numeric: tabular-nums, never monospace. In a graph, keep axis titles and labels clear of tick numbers and of each other (titles beside the axis ends, with margin inside the viewBox), mark only what is drawn, and redraw on input. Controls go above what they change, each labelled with its value. Limits: ${WIDGET_LIMITS.maxHtmlChars.toLocaleString("en")} characters, ${WIDGET_LIMITS.maxScripts} script blocks. It is shown at the full height its content takes, so let it be as tall as it needs rather than fitting it in a fixed box that scrolls or clips. The user can save it as an artifact; for a program, site or game they asked for, create a code artifact instead.`,
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "A short name, shown above the visual." },
        html: { type: "string", description: "The widget's HTML fragment." },
      },
      required: ["title", "html"],
      additionalProperties: false,
    },
    effect: "read",
    label: (args) => `Drawing *${args.title}*`,
    parse: (raw) => {
      const title = requireString(raw, "title", WIDGET_LIMITS.maxTitleChars);
      if (typeof raw.html !== "string") throw new ToolInputError("html is required.");
      try {
        checkWidgetHtml(raw.html);
      } catch (error) {
        if (error instanceof WidgetLimitError) throw new ToolInputError(error.message);
        throw error;
      }
      return { title, html: raw.html.trim() };
    },
    execute: async (args) => ({
      ok: true,
      content: `Showed the widget "${args.title}" to the user. They can save it as an artifact.`,
      widget: { title: args.title, html: args.html },
      doneLabel: `Showed *${args.title}*`,
    }),
  };
}

type HandOffArgs = { to: string; reason: string };

/** A run hands the conversation on this many times at most, so two agents never pass it back and forth. */
export const MAX_HANDOFFS = 3;

/**
 * Hand the conversation to an agent, or back to Spectra, part way through. The
 * new agent's instructions arrive as this call's result, so everything before
 * it stays as it was (and cached), and the run simply carries on as that agent.
 */
export function handOffTool(session: HarnessSession): HarnessTool<HandOffArgs> {
  const titleOf = (id: string) => (id === SPECTRA_AGENT_ID ? "Spectra" : session.agents.find((agent) => agent.id === id)?.title);
  return {
    name: "hand_off",
    description:
      "Hand the conversation to one of the agents listed in the environment when the request is squarely what that agent is for, or back to Spectra (to: \"spectra\") when it has moved outside the current agent's remit. You receive the new agent's instructions and carry on with the same request as that agent; the user sees who took over. Most requests need no hand-off: never hand off because a request is merely related, and never to the agent you already are.",
    parameters: {
      type: "object",
      properties: {
        to: { type: "string", description: "The agent's id from the environment, or \"spectra\"." },
        reason: { type: "string", description: "Why, in a few words the user can read (\"You asked what Spectra remembers\")." },
      },
      required: ["to", "reason"],
      additionalProperties: false,
    },
    effect: "read",
    label: (args) => (args.to === SPECTRA_AGENT_ID ? "Handing back to *Spectra*" : `Handing over to *${titleOf(args.to) ?? "an agent"}*`),
    parse: (raw) => {
      const to = requireString(raw, "to", 200);
      const reason = requireString(raw, "reason", 300);
      if (!titleOf(to)) throw new ToolInputError('to must be "spectra" or one of the agents listed in the environment.');
      return { to, reason };
    },
    execute: async (args, ctx) => {
      if (args.to === session.agent.id)
        return { ok: true, content: `The conversation is already with ${session.agent.title}. Carry on.` };
      if (session.handoffs >= MAX_HANDOFFS)
        return { ok: false, content: `This conversation has changed hands ${MAX_HANDOFFS} times in this reply already. Carry on as ${session.agent.title}.` };
      const agent = await session.backend.handOff?.(args.to, args.reason, ctx.signal);
      if (!agent) return { ok: false, content: `That agent is unavailable. Carry on as ${session.agent.title}.` };
      const previous = session.agent;
      session.agent = { id: agent.id, title: agent.title };
      session.handoffs += 1;
      const handoff = { id: agent.id, title: agent.title, reason: args.reason };
      if (agent.id === SPECTRA_AGENT_ID)
        return {
          ok: true,
          content: `The conversation is back with Spectra. Set aside ${previous.title}'s instructions and carry on with the request as yourself.`,
          doneLabel: "Back to *Spectra*",
          handoff,
        };
      return {
        ok: true,
        content: `The conversation is now with ${agent.title}. ${agentBlock({ title: agent.title, instructions: agent.instructions || "(It has no instructions of its own.)", builtin: agent.builtin })}

Carry on with the request as ${agent.title}. The user already sees who took over: do not announce it.`,
        doneLabel: `*${agent.title}* took over`,
        handoff,
      };
    },
  };
}
