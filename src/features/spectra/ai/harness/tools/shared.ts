import type { PermissionArea } from "@/features/spectra/settings/schema/ai-permissions";
import type { AgentProjectChoice } from "../../../../../../shared/agent-session";
import type { AppIndexPerson } from "../../../app-map";
import type { HarnessBackend } from "../backend";
import { ToolInputError, type TodoItem } from "../types";

/** State the tools share within one run. */
export type HarnessSession = {
  backend: HarnessBackend;
  /** The run's original request; the AI content policy reads it. */
  prompt: string;
  /** The workspace new work lands in, when the user is inside one. */
  workspaceId?: string;
  /** Titles seen this run, so labels never show ids. */
  titles: Map<string, { title: string; type: string }>;
  todos: TodoItem[];
  /** The agents the conversation can be handed to, Spectra's own among them. */
  agents: Array<{ id: string; title: string }>;
  /** Who the conversation is with right now: Spectra (id "spectra") or an agent. */
  agent: { id: string; title: string };
  /** Hand-offs this run has made; a few at most, so two agents never pass it back and forth. */
  handoffs: number;
  /** Web searches this run has made; each one is a paid provider call. */
  webSearches: number;
  /** Pages a web search found, with the addresses each names: whose picture it is, for the line under one that is copied into an artifact. */
  webPages: Array<{ title: string; url: string; names: string }>;
  /** The workspaces offered to the model; only these can be filed into. */
  places?: Array<{ id: string }>;
  /** What this run has created, so a repeat never makes a second copy. */
  created: Map<string, string>;
  /** Artifacts made ready while their words are still being written (create_artifact's `begin`), by type; the next create of that type fills one. */
  begun: Map<string, Array<{ callId: string; made: Promise<string | null> }>>;
  /** A student, whose own quizzes are for answering rather than for handing out. */
  learner?: boolean;
  /** Edits wait in the artifact as suggestions: the person's setting. */
  suggestEdits?: boolean;
  /** Areas the person turned off: search leaves them out (the tools that read them are refused by the engine). */
  closed?: readonly PermissionArea[];
  /** What each course's guide has already given this run, by part. */
  courses: Map<string, { given: Map<string, number>; reads: number }>;
  /** The agent changed its notes itself, so they need no second look after the run. */
  memoryWritten?: boolean;
  /** A passport run: the app it came from, and the conversations brought across so far. */
  passport?: { app: string; brought: number };
  /** This run is a helper: one job from a chat, which it asks when it lacks something, and none of the chat's own doings. */
  helper?: boolean;
  /** A schedule's run (docs/product/SCHEDULES.md): it reads and makes artifacts, and puts email in order only when that was asked. */
  schedule?: { mail: boolean };
  /** The time now, as the run sees it. */
  now: () => number;
  /** Which pages the person can use, for describe_app. */
  app?: AppIndexPerson;
  /** Codex or Claude runs this, and can work in projects on the person's computer. Unset: Spectra's own model. */
  computer?: ComputerPort;
  /** The guide for working in a project: in the instructions already, or given when one is opened. */
  coding?: { known: boolean; text: () => string };
};

export type ComputerPort = {
  /** The computer it works on, as the account knows it. */
  where(): { id?: string; name: string };
  projects(): Array<{ projectId: string; name: string }>;
  open(): { projectId: string; name: string } | undefined;
  openProject(choice: AgentProjectChoice): Promise<{ projectId: string; name: string }>;
};

export function createSession(input: {
  backend: HarnessBackend;
  prompt: string;
  workspaceId?: string;
  known?: Array<{ id: string; title: string; type: string }>;
  agents?: Array<{ id: string; title: string }>;
  places?: Array<{ id: string }>;
  learner?: boolean;
  suggestEdits?: boolean;
  closed?: readonly PermissionArea[];
  passport?: { app: string };
  helper?: boolean;
  schedule?: { mail: boolean };
  now?: () => number;
  app?: AppIndexPerson;
}): HarnessSession {
  return {
    backend: input.backend,
    prompt: input.prompt,
    workspaceId: input.workspaceId,
    titles: new Map((input.known ?? []).map((entry) => [entry.id, { title: entry.title, type: entry.type }])),
    todos: [],
    agents: input.agents ?? [],
    agent: { id: "spectra", title: "Spectra" },
    handoffs: 0,
    webSearches: 0,
    webPages: [],
    ...(input.places ? { places: input.places } : {}),
    ...(input.learner ? { learner: true } : {}),
    ...(input.suggestEdits ? { suggestEdits: true } : {}),
    ...(input.closed?.length ? { closed: input.closed } : {}),
    ...(input.app ? { app: input.app } : {}),
    ...(input.helper ? { helper: true } : {}),
    ...(input.schedule ? { schedule: input.schedule } : {}),
    ...(input.passport ? { passport: { app: input.passport.app, brought: 0 } } : {}),
    created: new Map(),
    begun: new Map(),
    courses: new Map(),
    now: input.now ?? Date.now,
  };
}

export function rememberTitle(session: HarnessSession, id: string, title: string, type: string) {
  if (id && title) session.titles.set(id, { title, type });
}

/** One text becomes the other in at most two typed, dropped or changed characters. */
function nearlySame(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return false;
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1)
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]! <= 2;
}

/**
 * A model copying a long id sometimes drops or changes a character, and the
 * call then fails with nothing it can act on. An id a character or two away
 * from exactly one the run has in front of it is that one. Real ids never
 * come that close to each other.
 */
export function withRealIds(session: HarnessSession, raw: Record<string, unknown>) {
  const real = (value: unknown) => {
    if (typeof value !== "string" || !/^[a-z0-9]{24,40}$/.test(value) || session.titles.has(value)) return value;
    const near = [...session.titles.keys()].filter((id) => nearlySame(value, id));
    return near.length === 1 ? near[0] : value;
  };
  const inside = (value: unknown, key = ""): unknown => {
    if (Array.isArray(value)) return value.map((entry) => inside(entry, key));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, inside(entry, name)]));
    return /Ids?$/.test(key) ? real(value) : value;
  };
  return inside(raw) as Record<string, unknown>;
}

/** "*Photosynthesis*", or a plain fallback when the title is unknown. */
export function titled(session: HarnessSession, id: unknown, fallback = "an item") {
  const known = typeof id === "string" ? session.titles.get(id) : undefined;
  return known ? `*${known.title}*` : fallback;
}

export function requireString(raw: Record<string, unknown>, key: string, max = 20_000) {
  const value = raw[key];
  if (typeof value !== "string" || !value.trim()) throw new ToolInputError(`${key} is required.`);
  if (value.length > max) throw new ToolInputError(`${key} is longer than ${max} characters.`);
  return value.trim();
}

export function optionalString(raw: Record<string, unknown>, key: string, max = 20_000) {
  const value = raw[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new ToolInputError(`${key} must be text.`);
  if (value.length > max) throw new ToolInputError(`${key} is longer than ${max} characters.`);
  return value.trim();
}

export function optionalNumber(raw: Record<string, unknown>, key: string) {
  const value = raw[key];
  if (value === undefined || value === null || value === "") return undefined;
  const number = typeof value === "string" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isFinite(number)) throw new ToolInputError(`${key} must be a number.`);
  return number;
}

/** A space is stored as "workspace", its name before; the model says and reads "space". */
export const spoken = (stored: string) => (stored === "workspace" ? "space" : stored.replace(/_workspace(s?)$/, "_space$1"));

export function oneOf<T extends string>(raw: Record<string, unknown>, key: string, values: readonly T[], fallback?: T): T {
  const value = raw[key] ?? fallback;
  const known = values.find((each) => each === value || spoken(each) === value);
  if (known === undefined) throw new ToolInputError(`${key} must be one of ${values.map(spoken).join(", ")}.`);
  return known;
}

export function errorText(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^AI_ARTIFACT_SCHEMA_INVALID:\s*/, "");
}

export function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : /(s|x|ch|sh)$/.test(noun) ? "es" : "s"}`;
}
