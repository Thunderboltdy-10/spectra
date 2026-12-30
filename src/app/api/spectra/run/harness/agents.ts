import { act, mutate, query } from "./io";
import type { PassportKind } from "../../../../../../shared/passport/prompts";
import { readChatModels } from "../../../../../../shared/models";
import type { AgentMode } from "../../../../../../shared/agent-session";
import type { KeptRecord } from "@/features/spectra/ai/harness/session-runtime";
import { isPermissionCategory, type PermissionCategory } from "@/features/spectra/settings/schema/ai-permissions";
import { MARKER_AGENT_ID, SPECTRA_AGENT_ID, builtinAgent, builtinAgentsFor, classMarkerWorkspace, isBuiltinAgentId, isMarkerId, type MarkerClass } from "../../../../../../shared/agents/builtin";

/*
 * The agents a conversation can be with: Spectra's own (Memory, and a Marker
 * for each class plus a general one), which every user has, and the user's
 * custom agents. The model sees them listed and hands
 * the conversation to one with hand_off when a request is squarely its, at any
 * point of a run, and back to Spectra when it moves on. A thread keeps the
 * agent it was last with until it is handed back or the user clears it.
 */

export type AgentIndexEntry = { id: string; title: string; description: string; likely?: boolean };

/** An agent the router weighs: what the model reads, and the texts its meaning is compared with. */
export type AgentCandidate = AgentIndexEntry & { positives: string[]; negatives: string[]; builtin?: boolean; place?: string };

export type AgentRouting = {
  actorClerkId: string;
  runId: string;
  executionId: string;
};


export const AGENT_UNAVAILABLE = "AI_AGENT_UNAVAILABLE";
export const AGENT_UNAVAILABLE_MESSAGE =
  "The agent you chose is no longer available to you. Choose another agent or switch back to Auto.";

/** The agent the user chose cannot run: never a silent fallback to Auto. */
export class AgentUnavailableError extends Error {
  readonly code = AGENT_UNAVAILABLE;
  constructor() {
    super(AGENT_UNAVAILABLE_MESSAGE);
    this.name = "AgentUnavailableError";
  }
}

/** An agent with fewer words of instructions than this is still blank: it runs only when chosen. */
const READY_INSTRUCTION_CHARS = 80;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** What the model reads about an agent: what it is for, a few requests it takes and what it is not for. */
function describeAgent(value: Record<string, unknown>) {
  const purpose = text(value.description) || text(value.purpose);
  const examples = strings(value.examples).slice(0, 3);
  const not = strings(value.negativeExamples).slice(0, 2);
  return [
    purpose,
    examples.length ? `Takes requests like: ${examples.map((example) => `"${example}"`).join(", ")}.` : "",
    not.length ? `Not for: ${not.map((example) => `"${example}"`).join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .slice(0, 400);
}

/**
 * The user's custom agents that are ready to be handed a conversation (real
 * instructions, a stated purpose); a blank one runs only when picked in the island.
 */
async function readCustomCandidates(actorClerkId: string): Promise<AgentCandidate[]> {
  const rows = await query<unknown & object, unknown>("spectraArtifacts:listAgentRoutingDescriptors", { actorClerkId }).catch(
    () => [],
  );
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const value = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    const id = text(value.agentId);
    const title = text(value.title);
    const description = describeAgent(value);
    const chars = typeof value.instructionChars === "number" ? value.instructionChars : 0;
    if (!id || !title || !description || chars < READY_INSTRUCTION_CHARS) return [];
    return [{
      id,
      title: title.slice(0, 120),
      description,
      positives: [text(value.description) || text(value.purpose), ...strings(value.examples).slice(0, 12)].filter(Boolean),
      negatives: strings(value.negativeExamples).slice(0, 8),
    }];
  });
}

/** Every agent this person can be handed to: Spectra's own (with a Marker per class) and their ready custom ones. */
export async function readAgentCandidates(
  actorClerkId: string,
  classes: readonly MarkerClass[] | Promise<readonly MarkerClass[]>,
): Promise<AgentCandidate[]> {
  // The user's agents are read while the classes still are: one round trip, not two.
  const [list, custom] = await Promise.all([classes, readCustomCandidates(actorClerkId)]);
  const own = builtinAgentsFor(list).map((agent): AgentCandidate => ({
    id: agent.id,
    title: agent.title,
    description: describeAgent(agent as unknown as Record<string, unknown>),
    positives: [agent.description, ...agent.examples],
    negatives: agent.negativeExamples,
    builtin: true,
    ...(classMarkerWorkspace(agent.id) ? { place: classMarkerWorkspace(agent.id)! } : {}),
  }));
  return [...own, ...custom];
}

/*
 * Choosing an agent at the start of a request is a question of meaning, so it
 * is answered by meaning first: the request is compared with what each agent
 * is for and the requests it takes (and the ones it does not). A clear winner
 * gets the conversation straight away, with no model call. When it is close,
 * the model decides with hand_off, and the few that came close are marked for
 * it. Under the floor, nothing is suggested. Thresholds suit
 * text-embedding-3-small at 256 dimensions.
 */
export const ROUTE_AUTO = 0.56;
export const ROUTE_MARGIN = 0.06;
export const ROUTE_CONSIDER = 0.4;
/** A request shorter than this many words ("thanks", "and the next?") carries too little meaning to route on. */
const ROUTE_MIN_WORDS = 3;
/** At most this many custom agents are listed for the model; Spectra's own always are. */
const OFFERED_CUSTOM = 5;

export type AgentRoute = { agents: AgentIndexEntry[]; pick: AgentCandidate | null; scores: Record<string, number> };

/** One agent's score: its best match, held back when a request it is not for matches better. */
function scoreOf(positive: number, negative: number) {
  return negative >= positive ? positive - 0.1 : positive;
}

/** A class's Marker is only meant when it is that much nearer than the Marker for anything, or its class is named. */
export const CLASS_LEAD = 0.05;

const namesClass = (prompt: string, candidate: AgentCandidate) => {
  const said = new Set(prompt.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u));
  const words = candidate.title.replace(/ marker$/, "").toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3);
  return words.length > 0 && words.every((word) => said.has(word));
};

const isMarker = (candidate: AgentCandidate) => candidate.builtin && isMarkerId(candidate.id);

export async function routeRequest(
  candidates: readonly AgentCandidate[],
  prompt: string,
  options: { workspaceId?: string; rank?: (query: string, texts: string[]) => Promise<number[] | null> } = {},
): Promise<AgentRoute> {
  const rank = options.rank ?? rankTexts;
  const custom = (list: readonly AgentCandidate[]) => list.filter((candidate) => !candidate.builtin).slice(0, OFFERED_CUSTOM);
  const plain = (list: readonly AgentCandidate[], likely = new Set<string>()): AgentIndexEntry[] =>
    list.map(({ id, title, description }) => ({ id, title, description, ...(likely.has(id) ? { likely: true } : {}) }));
  const offered = [...candidates.filter((candidate) => candidate.builtin), ...custom(candidates)];
  const words = prompt.trim().split(/\s+/).filter(Boolean).length;
  if (words < ROUTE_MIN_WORDS || !candidates.length) return { agents: plain(offered), pick: null, scores: {} };
  const texts = candidates.flatMap((candidate) => [...candidate.positives, ...candidate.negatives]);
  const scores = await rank(prompt.slice(0, 1_000), texts).catch(() => null);
  if (!scores) return { agents: plain(offered), pick: null, scores: {} };
  let at = 0;
  const scored = candidates.map((candidate) => {
    const positive = Math.max(0, ...scores.slice(at, at + candidate.positives.length));
    at += candidate.positives.length;
    const negative = Math.max(0, ...scores.slice(at, at + candidate.negatives.length));
    at += candidate.negatives.length;
    // The Marker for the class the conversation is in is the one meant when it is a close call.
    const here = candidate.place && candidate.place === options.workspaceId ? 0.04 : 0;
    return { candidate, score: scoreOf(positive, negative) + here, meant: positive > negative };
  });
  const general = scored.find((entry) => entry.candidate.id === MARKER_AGENT_ID);
  const anything = general?.score;
  // "Mark my answer" is near to every class alike: a hair's breadth between them says nothing about the class.
  // And where nothing asks for marking ("quiz me on driving theory"), a class that only sounds alike isn't meant.
  for (const entry of scored)
    if (anything !== undefined && entry.candidate.place && entry.candidate.place !== options.workspaceId && (entry.score < anything + CLASS_LEAD || !general!.meant) && !namesClass(prompt, entry.candidate))
      entry.score = Math.min(entry.score, anything - 0.001);
  scored.sort((left, right) => right.score - left.score);
  const byId = Object.fromEntries(scored.map((entry) => [entry.candidate.id, Math.round(entry.score * 1000) / 1000]));
  const top = scored[0];
  // Markers are one agent for many classes: the margin is against the best agent that is not a Marker.
  const rival = scored.slice(1).find((entry) => !(top && isMarker(top.candidate) && isMarker(entry.candidate)));
  const clear = Boolean(top && top.score >= ROUTE_AUTO && top.score - (rival?.score ?? 0) >= ROUTE_MARGIN);
  const likely = new Set(scored.filter((entry) => entry.score >= ROUTE_CONSIDER).slice(0, 3).map((entry) => entry.candidate.id));
  const ordered = scored.map((entry) => entry.candidate);
  return {
    agents: plain([...ordered.filter((candidate) => candidate.builtin), ...custom(ordered)], clear ? new Set() : likely),
    pick: clear ? top!.candidate : null,
    scores: byId,
  };
}

/** Scores texts against a request by meaning (convex/semantic.ts rankTexts); null when embeddings are unavailable. */
async function rankTexts(queryText: string, texts: string[]) {
  const result = await act<unknown & object, { scores?: number[]; degraded?: boolean }>("semantic:rankTexts", { query: queryText, texts });
  return result && Array.isArray(result.scores) && !result.degraded ? result.scores : null;
}

export type ThreadSummary = {
  retainedAgentId?: string;
  retainedBuiltinAgent?: string;
  passport?: { kind: PassportKind; app: string };
  /** What the conversation is in the work it belongs to. */
  workRole?: "main" | "earlier" | "helper";
  /** Helpers work for it, or have. */
  hasHelpers?: boolean;
  needsTitle: boolean;
  allowedPermissionCategories: PermissionCategory[];
  /** The models the conversation keeps for itself and its helpers. */
  models: ReturnType<typeof readChatModels>;
  /** A helper whose job is plain gathering or sorting. */
  simple?: boolean;
  /** Its conversations with Codex and Claude, the last used first, and the project it works in (convex/agentSessions.ts). */
  agentSessions: KeptRecord[];
  agentProject?: { projectId: string; computerId?: string; name: string; copyId?: string };
  agentMode?: AgentMode;
  /** It keeps to Careful, whatever the person chose in general (convex/threadPermissions.ts). */
  asksFirst?: boolean;
};

/**
 * What a run needs to know about its thread: the agent it used last (unless
 * the user cleared it) and whether it still needs a generated title.
 */
export async function readThreadSummary(actorClerkId: string, threadId: string | undefined): Promise<ThreadSummary | null> {
  if (!threadId) return null;
  const summary = await query<unknown & object, { retainedAgentId?: unknown; retainedBuiltinAgent?: unknown; passport?: { kind?: unknown; app?: unknown }; needsTitle?: unknown; workRole?: unknown; hasHelpers?: unknown; allowedPermissionCategories?: unknown; models?: unknown; simple?: boolean; agentSessions?: KeptRecord[]; agentProject?: ThreadSummary["agentProject"]; agentMode?: AgentMode; asksFirst?: boolean } | null>(
    "spectraThreads:getSummary",
    { actorClerkId, threadId },
  ).catch(() => null);
  if (!summary) return null;
  return {
    ...(typeof summary.retainedAgentId === "string" ? { retainedAgentId: summary.retainedAgentId } : {}),
    ...(isBuiltinAgentId(summary.retainedBuiltinAgent) ? { retainedBuiltinAgent: summary.retainedBuiltinAgent } : {}),
    ...(summary.passport && typeof summary.passport.app === "string" && typeof summary.passport.kind === "string"
      ? { passport: { kind: summary.passport.kind as PassportKind, app: summary.passport.app } }
      : {}),
    ...(summary.workRole === "main" || summary.workRole === "earlier" || summary.workRole === "helper" ? { workRole: summary.workRole } : {}),
    ...(summary.hasHelpers === true ? { hasHelpers: true } : {}),
    needsTitle: summary.needsTitle === true,
    allowedPermissionCategories: Array.isArray(summary.allowedPermissionCategories)
      ? summary.allowedPermissionCategories.filter(isPermissionCategory)
      : [],
    models: readChatModels(summary),
    ...(summary.simple ? { simple: true } : {}),
    // Written only through agentSessions.ts, which checks their shape.
    agentSessions: summary.agentSessions ?? [],
    ...(summary.agentProject ? { agentProject: summary.agentProject } : {}),
    ...(summary.agentMode ? { agentMode: summary.agentMode } : {}),
    ...(summary.asksFirst === true ? { asksFirst: true } : {}),
  };
}

export type LoadedAgent = { id: string; title: string; instructions: string; builtin?: boolean };

/** An agent's instructions, without recording anything: for a run that carries on with the agent it began with. */
export async function readAgentInstructions(actorClerkId: string, agentId: string, classes: readonly MarkerClass[] = []): Promise<LoadedAgent | null> {
  const own = builtinAgent(agentId, classes);
  if (own) return { id: own.id, title: own.title, instructions: own.instructions, builtin: true };
  const runtime = await query<unknown & object, { agentId: string; title: string; instructions?: unknown } | null>(
    "spectraArtifacts:getAgentRuntime",
    { actorClerkId, agentId },
  ).catch(() => null);
  if (!runtime || typeof runtime.agentId !== "string") return null;
  return {
    id: runtime.agentId,
    title: typeof runtime.title === "string" ? runtime.title : "Agent",
    instructions: typeof runtime.instructions === "string" ? runtime.instructions : "",
  };
}

/**
 * Loads an agent's instructions and records it on the run and its thread: one
 * of Spectra's own, a custom one, or Spectra itself ("spectra", which clears
 * the thread's agent). Returns null when the agent is unavailable or no longer
 * permitted.
 */
export async function loadAgent(
  routing: AgentRouting,
  agentId: string,
  source: "explicit" | "continued" | "automatic",
  reason: string,
  classes: readonly MarkerClass[] = [],
): Promise<LoadedAgent | null> {
  if (agentId === SPECTRA_AGENT_ID || isBuiltinAgentId(agentId)) {
    const own = agentId === SPECTRA_AGENT_ID ? null : builtinAgent(agentId, classes);
    if (agentId !== SPECTRA_AGENT_ID && !own) return null;
    const recorded = await mutate("spectraRuns:setBuiltinAgent", { ...routing, agentId: own?.id ?? null, source }).then(() => true, () => false);
    if (!recorded) return null;
    return own ? { id: own.id, title: own.title, instructions: own.instructions, builtin: true } : { id: SPECTRA_AGENT_ID, title: "Spectra", instructions: "" };
  }
  const runtime = await query<unknown & object, { agentId: string; title: string; instructions?: unknown } | null>(
    "spectraArtifacts:getAgentRuntime",
    { actorClerkId: routing.actorClerkId, agentId },
  ).catch(() => null);
  if (!runtime || typeof runtime.agentId !== "string") return null;
  const recorded = await mutate("spectraRuns:setAgentRouting", {
    ...routing,
    agentId: runtime.agentId,
    confidence: 1,
    reason,
    source,
  }).then(() => true, () => false);
  // One the user picked runs even unreleased (its owner trying a draft); one handed to must be recorded.
  if (!recorded && source === "automatic") return null;
  return {
    id: runtime.agentId,
    title: typeof runtime.title === "string" ? runtime.title : "Agent",
    instructions: typeof runtime.instructions === "string" ? runtime.instructions : "",
  };
}
