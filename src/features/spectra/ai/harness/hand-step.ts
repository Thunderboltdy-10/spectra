import { settingOf, type HandStep } from "../../app-map/hand-places";
import { COMMAND_CATALOG, type CatalogCommand } from "../../commands/ai-reach";

/*
 * What a tool call is, for Spectra's cursor: the catalog command it runs and
 * what it acts on. It goes with the step as it starts, so the cursor is at the
 * control while the change is made, not after it.
 */

const BY_TOOL = new Map<string, CatalogCommand[]>();
for (const command of COMMAND_CATALOG)
  if (command.reach.kind === "tool") BY_TOOL.set(command.reach.tool, [...(BY_TOOL.get(command.reach.tool) ?? []), command]);

/** Tools behind several commands with nothing fixed to tell them apart: the way says which. */
const BY_WAY: Record<string, (args: Record<string, unknown>) => string | undefined> = {
  works: ({ action }) => (action === "list" || action === "read" || action === "open" ? "works.open" : "works.manage"),
  update_memory: ({ remove }) => (remove ? "memory.forget" : "memory.remember"),
  change_settings: () => "settings.change",
};

function commandOf(tool: string, args: Record<string, unknown>): string | undefined {
  const named = BY_WAY[tool]?.(args);
  if (named) return named;
  const matching = (BY_TOOL.get(tool) ?? []).filter(({ reach }) => reach.kind === "tool" && Object.entries(reach.fixed ?? {}).every(([key, value]) => args[key] === value));
  // The one that fixes the most is the one meant ("pin" before "organize").
  const fixed = (command: CatalogCommand) => (command.reach.kind === "tool" ? Object.keys(command.reach.fixed ?? {}).length : 0);
  return matching.sort((left, right) => fixed(right) - fixed(left))[0]?.id;
}

const TARGETS = ["targetId", "itemId", "taskId", "embedId", "grantId", "mountId", "deviceId", "resourceId", "threadId", "invitationId", "recordId", "workId", "artifactId", "agentId", "hostWorkId", "slug"];
const id = (value: unknown) => (typeof value === "string" && value.trim() && value.length <= 200 ? value.trim() : undefined);

function targetOf(args: Record<string, unknown>) {
  for (const key of TARGETS) {
    const found = id(args[key]);
    if (found) return found;
  }
  for (const key of ["targetIds", "ids", "classIds"]) {
    const list = args[key];
    const found = Array.isArray(list) ? id(list[0]) : undefined;
    if (found) return found;
  }
  return undefined;
}

const said = (value: unknown, max = 200) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);

/** What a step makes: its name and kind, so the cursor picks and types them where a person would. */
function made(command: string, args: Record<string, unknown>): Pick<HandStep, "name" | "kind" | "at" | "until"> {
  const name = said(args.title) ?? said(args.name);
  if (!name) return {};
  if (command === "work.create") return { name, ...(said(args.type) ? { kind: said(args.type) } : {}) };
  if (command === "library.organize") return args.action === "create_folder" ? { name, kind: "folder" } : args.action === "create_workspace" ? { name, kind: "workspace" } : { name };
  if (!command.startsWith("calendar.")) return {};
  const [at, until] = [said(args.start, 40), said(args.end, 40)];
  return { name, ...(at ? { at } : {}), ...(until ? { until } : {}) };
}

export function handStep(tool: string, args: Record<string, unknown> | undefined): HandStep | undefined {
  if (!args) return undefined;
  // run_command carries the command itself and the arguments of the tool behind it.
  const ran = tool === "run_command" ? (args.command as CatalogCommand | undefined) : undefined;
  const given = ran ? ((args.args as Record<string, unknown> | undefined) ?? {}) : args;
  const command = ran?.id ?? commandOf(tool, given);
  if (!command) return undefined;
  if (command === "settings.change" || command === "conversation.continuation") {
    const setting = settingOf(given.patch);
    return { command, ...(setting ?? {}) };
  }
  if (command === "settings.models") {
    const part = given.model === undefined && given.atLimit !== undefined ? "atLimit" : given.for === "helpers" || given.for === "simple" ? given.for : "main";
    return { command, ...(settingOf({ ai: { models: { [part]: true } } }) ?? {}) };
  }
  const target = command.startsWith("work.embed") || command === "work.manage_embed" ? id(given.embedId) : targetOf(given);
  const to = id(given.destinationId) ?? id(given.placeId);
  const way = command === "sharing.change" ? id(given.resourceType) : id(given.action);
  return { command, ...(target ? { target } : {}), ...(to ? { to } : {}), ...(way ? { way } : {}), ...made(command, given) };
}
