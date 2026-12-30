import type { JsonSchemaType } from "@modelcontextprotocol/server";
import { COMMAND_CATALOG, catalogCommand, type CatalogCommand } from "../commands/ai-reach";
import { rankCommands } from "../ai/harness/tools/commands";
import type { AnyHarnessTool } from "../ai/harness/types";
import { spoken } from "../ai/harness/tools/shared";
import { reachOf, TOOLS, type Direct, type StepClass } from "./reach";

/*
 * How a tool of Spectra's AI is shown to an outside assistant, and how the
 * commands behind look, change and risky are found and sorted. Which of them
 * are there, and how, is decided in reach.ts.
 */

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Asks a host to say so when the very same thing is wanted twice, since a repeat is otherwise a lost answer sent again. */
const AGAIN = { type: "integer", minimum: 2, description: "2 when the user wants exactly the same done a second time." };

/** A tool's own arguments, in words that make sense without the rest of Spectra's instructions. */
export function directSchema(direct: Direct & { name: string }, tool: AnyHarnessTool, canWrite = true): JsonSchemaType {
  const schema = copy(tool.parameters) as { properties: Record<string, Record<string, unknown>>; required?: string[] };
  for (const name of direct.without ?? []) delete schema.properties[name];
  for (const [name, words] of Object.entries(direct.says ?? {})) if (schema.properties[name]) schema.properties[name].description = words;
  if (!canWrite)
    for (const [name, choices] of Object.entries(direct.reading ?? {})) schema.properties[name]!.enum = (schema.properties[name]!.enum as string[]).filter((choice) => !choices.includes(choice));
  if (direct.name === "read_memory") delete schema.required;
  if (direct.name === "calendar" || direct.name === "works") {
    const action = schema.properties.action as { enum: string[] };
    action.enum = action.enum.filter((name) => !DELETING.test(name) && name !== "open" && name !== "take_chat");
  }
  // There is nothing open to point at in the chat itself.
  if (direct.name === "ask_user") {
    withoutPointing(schema);
    // The questions of a form have the same fields. Their words are read once.
    const { items } = schema.properties.fields as { items: { properties: Record<string, Record<string, unknown>> } };
    items.properties = withoutWords(items.properties) as typeof items.properties;
  }
  if (canWrite && direct.allows.includes("change")) schema.properties.again = AGAIN;
  return schema as unknown as JsonSchemaType;
}

function withoutWords(properties: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(properties).map(([name, value]) => {
      const { description: _said, ...part } = value as { description?: string; properties?: Record<string, unknown>; items?: { properties?: Record<string, unknown> } };
      if (part.properties) part.properties = withoutWords(part.properties);
      if (part.items?.properties) part.items = { ...part.items, properties: withoutWords(part.items.properties) };
      return [name, part];
    }),
  );
}

function withoutPointing(schema: { properties?: Record<string, unknown> }) {
  for (const part of Object.values(schema.properties ?? {}) as Array<{ enum?: string[]; description?: string; items?: { properties?: Record<string, unknown> } }>) {
    if (part.enum?.includes("point")) {
      part.enum = part.enum.filter((kind) => kind !== "point");
      part.description = part.description?.replace(/ point: [^.]*\./, "");
    }
    if (part.items?.properties) withoutPointing(part.items);
  }
}

export const DELETING = /^(?:delete|remove)/;

/** Anything that takes something away goes through risky, so the host can say so too. Spectra's own permissions still decide whether it asks. */
export const takesAway = (tool: string, args: Record<string, unknown>) => tool === "move_to_trash" || (typeof args.action === "string" && DELETING.test(args.action));

/** The command that does what a direct tool was asked to, when it has to go through risky. */
export function commandFor(tool: string, args: Record<string, unknown>) {
  const entries = COMMAND_CATALOG.filter((entry) => entry.reach.kind === "tool" && entry.reach.tool === tool);
  const fits = (entry: CatalogCommand) => entry.reach.kind === "tool" && entry.reach.fixed && Object.entries(entry.reach.fixed).every(([key, value]) => args[key] === value);
  return entries.find(fits)?.id ?? entries.find((entry) => entry.reach.kind === "tool" && !entry.reach.fixed)?.id;
}

function argumentsOf(tool: AnyHarnessTool, fixed: Record<string, unknown> = {}) {
  const schema = tool.parameters as { properties?: Record<string, { type?: string; enum?: string[] }>; required?: string[] };
  const required = new Set(schema.required ?? []);
  const fields = Object.entries(schema.properties ?? {}).filter(([key]) => !(key in fixed));
  return `{${fields.map(([key, value]) => `${key}${required.has(key) ? "" : "?"}: ${value.enum ? value.enum.join("|") : (value.type ?? "any")}`).join(", ")}}`;
}

/** What Spectra can do for some words, and what does it: a tool of its own, or one of the three doors. */
/** A description names other tools by the names Spectra's own AI has. Here some are only commands, so they go by the id `look` finds them under. */
const asCommands = (text: string) =>
  text.replace(/\b[a-z]+(?:_[a-z]+)+\b/g, (name) => {
    if (TOOLS[name]?.how !== "commands") return name;
    const command = COMMAND_CATALOG.find(({ reach }) => reach.kind === "tool" && reach.tool === name);
    return command ? command.id : name;
  });

export function describeCommands(find: string, tools: Map<string, AnyHarnessTool>, classed: (tool: AnyHarnessTool, args: Record<string, unknown>) => StepClass) {
  const found = rankCommands(find, { limit: 12 }).filter((command) => command.reach.kind === "user" || !["none", undefined].includes(reachOf(command)?.how)).slice(0, 6);
  const lines = found.flatMap((command) => {
    const head = `- ${command.id}: ${command.title}. ${command.description}`;
    if (command.reach.kind === "user") return [`${head}\n  Only the user can do this, in Spectra: ${command.reach.reason}`];
    const { tool: name, fixed = {}, example = {} } = command.reach;
    const tool = tools.get(name);
    if (!tool) return [];
    const actions = "action" in fixed ? [] : ((tool.parameters as { properties?: { action?: { enum?: string[] } } }).properties?.action?.enum ?? []);
    const doors = new Map<StepClass, string[]>();
    for (const action of actions.length ? actions : [""]) {
      const door = classed(tool, { ...example, ...fixed, ...(action ? { action } : {}) });
      doors.set(door, [...(doors.get(door) ?? []), action]);
    }
    const reach = reachOf(command)!;
    // What has a tool of its own is done with that. Only what takes something away goes through risky.
    if (reach.how !== "commands" && !doors.has("risky")) {
      const named = Object.entries(fixed).map(([key, value]) => `${key} ${JSON.stringify(typeof value === "string" ? spoken(value) : value)}`).join(", ");
      return [`${head}\n  Use ${reach.how === "own" ? reach.tool : name}${named && reach.how === "tool" ? ` with ${named}` : ""}.`];
    }
    const through = [...doors].map(([door, names]) => `${door === "read" ? "look" : door}${doors.size > 1 ? ` for ${names.join(", ")}` : ""}`).join("; ");
    const guide = tool.description.length < 700 ? `\n  ${asCommands(tool.description)}` : "";
    return [`${head}${guide}\n  Run with ${through}: {"id": "${command.id}", "args": ${argumentsOf(tool, fixed)}}`];
  });
  return lines.length ? lines.join("\n") : `Nothing in Spectra matches "${find}". Try other words, such as share, sync, settings, trash, versions or email.`;
}

/** The command by its id, or why it can't be run from a chat. */
export function commandIn(id: string) {
  const command = catalogCommand(id);
  if (!command) return { refused: `There is no command "${id}". Find it with look and a few words in find.` };
  if (command.reach.kind === "user") return { refused: `Only the user can do "${command.title}", in Spectra: ${command.reach.reason}` };
  const reach = reachOf(command);
  if (reach?.how === "none") return { refused: `"${command.title}" isn't there in this chat. ${reach.why}` };
  if (reach?.how === "own" && reach.cardOnly) return { refused: `Use the ${reach.tool} tool for that.` };
  return { command };
}
