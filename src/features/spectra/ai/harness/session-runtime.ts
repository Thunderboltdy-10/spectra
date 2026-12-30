import { randomUUID } from "node:crypto";
import {
  AGENT_SESSION_VERSION,
  type AgentAnswer,
  USUAL_MODE,
  type AgentMode,
  type AgentPicture,
  type AgentProjectChoice,
  type AgentProjectPlace,
  type AgentSessionCommand,
  type AgentSessionError,
  type AgentSessionEvent,
  type AgentSessionReady,
  type AgentSessionRecord,
  type AgentSessionReply,
  type AgentSessionStart,
  type AgentSettings,
} from "../../../../../shared/agent-session";
import { decideChange, type Able } from "../../../../../shared/model-switch";
import { isMaker, MAKER_NAME, type UsedWindow } from "../../../../../shared/models";
import { saidWindows } from "../../../../../shared/plan-windows";
import { getSpectraReasoningProfile } from "../model-config";
import { recordProviderUsage } from "../run-usage";
import { COMPACT_AT, COMPACT_SHARE, compactAt } from "./compaction";
import { traceEvent, traceRaw } from "./run-trace";
import {
  PROVIDER_NAME,
  contentText,
  defaultClaudeModel,
  defaultCodexModel,
  relayCloseMessage,
  relayEndpoint,
  subscriptionModelCaller,
  transcriptFor,
  unreadableFile,
  type DisposableModelCaller,
  type RuntimeTarget,
  type SubscriptionProvider,
} from "./subscription-runtime";
import { environmentNews, toldOf } from "./told";
import { BROKE_OFF, LimitReachedError, NotLetInError, ProjectAwayError, ProviderUnavailableError, stepLine, type ComputerStep, type HarnessContentPart, type HarnessMessage, type HarnessToolCall, type ModelTurn } from "./types";

/*
 * A thread's one conversation with Codex or Claude (shared/agent-session.ts,
 * docs/workspace/12-code.md). The program and its conversation live on the
 * person's computer, held there by Spectra for desktop. A run attaches to it,
 * says only what is new, and reads what comes, so the program keeps what it
 * read and thought from one message to the next.
 *
 * The harness still owns the loop: a call returns at each of Spectra's tools,
 * and the program waits for the answer. The program's own steps on the computer
 * (files, commands) run by themselves and are only shown.
 *
 * Nothing here is the only copy. When the conversation can't be gone on with
 * (another computer, another AI in between, a lost file), a new one starts from
 * the thread's own words. An older desktop app works through the older relay.
 */

/** What a paused or handed-on run needs to go on listening where it was. Saved with the run. */
export type AgentLink = {
  provider: SubscriptionProvider;
  sessionId: string;
  computerId: string;
  openId: string;
  /** The last event read. */
  seq: number;
  /** How many of the run's messages it has been told. */
  conveyed: number;
  /** The last message said to it, and whether its turn is still going. */
  said: string;
  working: boolean;
  /** Messages said after the first. */
  added: number;
  /** Tool calls handed to the run and not yet answered. */
  open: string[];
  /** The paragraph it was writing, when a turn goes on in the next call. */
  part?: string;
  /** Its steps still going, so that their end keeps their names. */
  steps?: Pick<ComputerStep, "id" | "kind" | "title">[];
};

/** The thread's kept conversation, as the account knows it (convex/agentSessionSchema.ts). */
export type KeptRecord = AgentSessionRecord & { /** The model and level it last answered with. */ model?: string; level?: string; backTo?: string; told?: string[]; apiKey?: boolean; coding?: boolean; context?: number; full?: boolean };
/** Something said while it wasn't the one that answered. `by`: another AI's reply. */
export type Missed = HarnessMessage & { by?: string };
export type KeptConversation = {
  record: KeptRecord;
  /** What was said in the thread after the last message it heard. Null: that message isn't there any more, so it can't go on. */
  since: Missed[] | null;
};

/** A program remembers a conversation this long after its last question; after that all of it is sent, and paid for, anew. */
const REMEMBERED_MS = 60 * 60_000;
/** Shorter ones are gone on with all the same. */
const LONG = 175_000;
/** Of the most a conversation may hold, where a main chat begins afresh: before its program sums it up on its own. */
const NEARLY_FULL = 0.9;

/**
 * The main chat of a work or project keeps its own short summary beside its
 * record (compaction.ts). So its conversation with a program isn't summed up
 * there once it is long: a fresh one begins from those and the last messages.
 */
export const beginsAfresh = (kept: Pick<KeptRecord, "context" | "full">, lastSaidAt: number, now = Date.now()) =>
  Boolean(kept.full) || ((kept.context ?? 0) > LONG && now - lastSaidAt > REMEMBERED_MS);

export type OpenProject = { place: AgentProjectPlace; name: string; computerId?: string };

export type SessionPorts = {
  threadId: string;
  runId: string;
  /** The thread's conversations with every AI on every computer, the last used first. One goes on with its own. */
  kept?: KeptConversation[];
  link?: AgentLink;
  project?: OpenProject;
  mode?: AgentMode;
  /** What the person chose an AI may do on their computer. A desktop app from before leaves it out and goes by the mode. */
  permissions?: AgentSettings["permissions"];
  /** What the computer knows the person's words by, as it is now. In a project it hears nothing without one. */
  goAhead?: () => string | undefined;
  /** The coding guide is in the instructions of this conversation. */
  coding?: boolean;
  onRecord?: (record: KeptRecord) => void;
  onProject?: (project: OpenProject & { computerId: string }) => void;
  onMode?: (mode: AgentMode) => void;
  /** What the program said is used of the plan. */
  onWindows?: (provider: SubscriptionProvider, windows: UsedWindow[]) => void;
  /** Another way to the computer than the relay. For tests. */
  open?: OpenWire;
};

/** One connection to a computer: frames both ways, in order. */
export type SessionWire = { send: (frame: unknown) => void; close: () => void };
export type OpenWire = (
  accountId: string | undefined,
  provider: SubscriptionProvider,
  on: { open: () => void; frame: (frame: Record<string, unknown>) => void; close: (reason: string) => void },
  /** The computer the project is on. */
  computerId?: string,
) => Promise<SessionWire>;

/** The program itself answered that it can't, so the computer is there. */
const itsOwnWord = (error: unknown) => error instanceof TurnFailed || error instanceof LimitReachedError || error instanceof NotLetInError;

/** The conversation's own program failed; what was said to it stays, so the next try says "go on". */
class TurnFailed extends ProviderUnavailableError {}
/** The kept conversation can't be used: the next try starts from the thread's words. */
class StartAnew extends ProviderUnavailableError {}
class OlderDesktop extends Error {}

const READY_MS = 12_000;
const COMMAND_MS = 30_000;
/** Opening a long conversation again takes the program a while. */
const STARTED_MS = 60_000;
/** A program that is being updated first may take this long. */
const UPDATED_MS = 10 * 60_000;
const SILENT_MS = 300_000;
const TICK_MS = 1_000;
/** How long the news of an opened project may take after it was asked for. */
const OPENED_MS = 3_000;
const TOOL_BATCH_MS = 40;
const RECONNECT_WAITS = [300, 1_000, 2_000, 4_000, 8_000, 15_000, 15_000];
const OLDER_FOR_MS = 2 * 60_000;
/** What a conversation kept by Spectra for desktop can take, whichever program holds it. */
export const ABLE: Able = { keeps: true, model: true, level: true, projects: true };
/** Hidden from the model: the program asks, and the run turns it into a question for the person. */
export const COMPUTER_ASK = "computer_ask";
const GO_ON = "Go on with the request above from where you left off. Don't repeat what is already written or done.";

const olderDesktops = new Map<string, number>();
/** For tests, which share the process. */
export const forgetOlderDesktops = () => olderDesktops.clear();

/** Sessions can be switched off for a deployment (SPECTRA_AGENT_SESSIONS=0); every thread then uses the older relay. */
export const sessionsOn = () => process.env.SPECTRA_AGENT_SESSIONS?.trim() !== "0";

const openWire: OpenWire = async (accountId, provider, on, computerId) => {
  // Both programs are reached at one address there; the name only has to be one an older app knows.
  const endpoint = await relayEndpoint("claude", accountId, computerId);
  const socket = new WebSocket(endpoint.url, endpoint.protocols);
  let over = false;
  const ended = (event: Event) => {
    if (over) return;
    over = true;
    on.close(relayCloseMessage(provider, (event as CloseEvent).code));
  };
  socket.addEventListener("open", on.open);
  socket.addEventListener("message", (event) => {
    if (over) return;
    try {
      on.frame(JSON.parse(String(event.data)) as Record<string, unknown>);
    } catch {
      // Not a frame of ours.
    }
  });
  socket.addEventListener("close", ended);
  socket.addEventListener("error", ended);
  return {
    send: (frame) => socket.send(JSON.stringify(frame)),
    close: () => {
      over = true;
      try {
        socket.close();
      } catch {
        // Already gone.
      }
    },
  };
};

function within<T>(work: Promise<T>, ms: number, said: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ProviderUnavailableError(said)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** The words the runtime order understands, whatever the program said. */
function failure(provider: SubscriptionProvider, error: AgentSessionError | undefined): ProviderUnavailableError {
  const name = PROVIDER_NAME[provider];
  switch (error?.kind) {
    case "signed-out":
      return new TurnFailed(`${name} isn't logged in on this computer.`, error);
    case "not-installed":
      return new TurnFailed(`${name} isn't installed on this computer.`, error);
    case "limit":
      return new LimitReachedError(`${name} hit its usage limit.`, error.until, error, error.whole ?? (error.family ? false : undefined));
    case "model":
      return new TurnFailed(`${name} doesn't have that model.`, error);
    case "not-let-in":
      return new NotLetInError(error.message, error);
    case "too-long":
    case "gone":
      return new StartAnew(error.message, error);
    default:
      return new TurnFailed(error?.message || `${name} stopped before it was done.`, error);
  }
}

/** The pictures of a message, and for Claude its PDFs, as the desktop app takes them. */
function picturesOf(content: string | HarnessContentPart[], provider: SubscriptionProvider): AgentPicture[] {
  if (typeof content === "string") return [];
  return content.flatMap((part) => {
    if (part.type === "text" || (part.type === "image_url" && part.page && provider === "claude")) return [];
    if (part.type === "file" && provider !== "claude") return [];
    const data = /^data:([^;,]+);base64,([\s\S]*)$/.exec(part.type === "image_url" ? part.image_url.url : part.file.file_data);
    return data ? [{ mediaType: data[1]!, base64: data[2]! }] : [];
  });
}

/** What the harness sends for one call, taken apart. */
function parts(messages: HarnessMessage[]) {
  const [first, ...others] = messages;
  const instructions = first?.role === "system" ? String(first.content) : "";
  const rest: HarnessMessage[] = [];
  let environment = "";
  let from = 0;
  for (const message of first?.role === "system" ? others : messages) {
    if (message.role === "system") {
      environment = message.content;
      from = rest.length;
    } else rest.push(message);
  }
  return { instructions, environment, rest, from };
}

/** Several messages of the person as one, with their pictures. */
function together(messages: HarnessMessage[], provider: SubscriptionProvider) {
  const count = { count: 0 };
  const users = messages.filter((message) => message.role === "user");
  return {
    text: users.map((message) => contentText(message.content, provider, count)).join("\n\n"),
    pictures: users.flatMap((message) => picturesOf(message.content, provider)),
  };
}

const unansweredWords = (answer: AgentAnswer) => (answer.unanswered ? "none came, so it was not done; that is not a no" : answer.decision === "deny" ? "not allowed" : undefined);

/** What the person answered to the program's own question. No answer doesn't let it go ahead, and isn't kept as their no. */
export function answerFrom(content: string): AgentAnswer {
  try {
    const said = JSON.parse(content.split("\n")[0] ?? "") as Partial<AgentAnswer>;
    if (said.decision === "allow" || said.decision === "allow-thread" || said.decision === "allow-always" || said.decision === "deny")
      return { decision: said.decision, ...(said.answers ? { answers: said.answers } : {}) };
  } catch {
    // Not an answer.
  }
  return { decision: "deny", unanswered: true };
}

const ASK = "ask:";

export type SessionCaller = DisposableModelCaller & {
  /** Where to listen on from, for the run's checkpoint. Undefined while nothing is attached, or on the older relay. */
  link: () => AgentLink | undefined;
  /** Ends the turn on the computer; the conversation stays. */
  stop: () => Promise<void>;
  /** The program's own tools in a project, from the next step on. */
  openProject: (choice: AgentProjectChoice) => Promise<{ projectId: string; name: string }>;
  /** Something of this conversation is there to go on with, or it is being gone on with now. */
  holds: () => boolean;
  projects: () => { projectId: string; name: string }[];
  where: () => { id?: string; name: string };
  /** The conversation is kept there: Spectra doesn't fold the transcript for it. */
  keeps: () => boolean;
  /** Another model or thinking level from the next message on. The conversation stays. */
  use: (target: RuntimeTarget) => void;
};

export function sessionModelCaller(
  provider: SubscriptionProvider,
  given: RuntimeTarget,
  ports: SessionPorts,
  open: OpenWire = openWire,
  waits: readonly number[] = RECONNECT_WAITS,
): SessionCaller {
  const name = PROVIDER_NAME[provider];
  let target = given;
  const modelOf = () => {
    const effort = target.reasoning ?? getSpectraReasoningProfile();
    return { model: target.model || (provider === "codex" ? defaultCodexModel() : defaultClaudeModel()), effort: target.effort ?? (effort === "none" || effort === "minimal" ? "low" : effort) };
  };
  const settings: AgentSettings = {
    ...modelOf(),
    mode: ports.mode ?? USUAL_MODE,
    ...(ports.permissions ? { permissions: ports.permissions } : {}),
  };
  let older: DisposableModelCaller | null = null;
  let wire: SessionWire | null = null;
  let attached = false;
  let ready: AgentSessionReady | null = null;
  let lost: string | null = null;
  let project = ports.project;
  const own = (ports.kept ?? []).filter((each) => each.record.provider === provider);
  // Until the computer has said which one it is.
  let kept: KeptConversation | null = own[0] ?? null;
  let link: AgentLink | undefined = ports.link?.provider === provider ? ports.link : undefined;
  /** This run's request is already in the conversation, from a try that failed. */
  let saidHere = kept?.record.throughMessageId === ports.runId || Boolean(link);
  /** The turn ended in an error: it has to be told to go on. */
  let broken = false;
  /** The conversation there still has another model or level than was asked for. */
  let changed = false;
  let sessionId = link?.sessionId ?? "";
  let openId = link?.openId ?? "";
  let resumed = false;
  let apiKey = kept?.record.apiKey ?? false;
  let told: string[] = kept?.record.told ?? [];
  let context = kept?.record.context;
  let full = kept?.record.full ?? false;
  let position = link?.seq ?? 0;
  let recorded = "";
  const events: AgentSessionEvent[] = [];
  const waiting = new Map<string, { done: () => void; refused: (error: AgentSessionError) => void }>();
  let wake: () => void = () => undefined;

  const record = () => {
    if (!saidHere || !sessionId || !ready) return;
    const next: KeptRecord = { provider, sessionId, computerId: ready.computerId, throughMessageId: ports.runId, told, ...(settings.model ? { model: settings.model } : {}), ...(settings.effort ? { level: settings.effort } : {}), ...(apiKey ? { apiKey } : {}), ...(ports.coding ? { coding: true } : {}), ...(context ? { context } : {}), ...(full ? { full } : {}) };
    const text = JSON.stringify(next);
    if (text === recorded) return;
    recorded = text;
    ports.onRecord?.(next);
  };

  const hangUp = (reason: string) => {
    lost = reason;
    attached = false;
    wire = null;
    for (const entry of waiting.values()) entry.refused({ kind: "other", message: reason });
    waiting.clear();
    wake();
  };

  const take = (event: AgentSessionEvent) => {
    // Heard already, before the connection was lost.
    if (event.is === "started" && event.openId !== openId) {
      openId = event.openId;
      position = 0;
    }
    if (event.seq <= position) return;
    if (event.is !== "words" && event.is !== "thinking" && event.is !== "tool-draft") traceRaw("session", { seq: event.seq, is: event.is });
    events.push(event);
    wake();
  };

  const connect = async () => {
    if (wire && !lost) return;
    lost = null;
    attached = false;
    let isReady: (frame: AgentSessionReady) => void = () => undefined;
    let failed: (error: unknown) => void = () => undefined;
    const answer = new Promise<AgentSessionReady>((resolve, reject) => {
      isReady = resolve;
      failed = reject;
    });
    answer.catch(() => undefined);
    let line: SessionWire | null = null;
    let opened = false;
    const hello = () => {
      if (!line || !opened) return;
      // `args` is for an older app, which reads this as an empty request and refuses it.
      line.send({ session: { version: AGENT_SESSION_VERSION, threadId: ports.threadId }, args: [] });
    };
    line = await open(target.accountId, provider, {
      open: () => {
        opened = true;
        hello();
      },
      frame: (frame) => {
        if (typeof frame.relay === "string") return failed(new OlderDesktop(String(frame.detail ?? "")));
        const reply = frame as unknown as AgentSessionReply;
        if (reply.re === "ready") isReady(reply);
        else if (reply.re === "event") take(reply.event);
        else if (reply.re === "done") {
          waiting.get(reply.id)?.done();
          waiting.delete(reply.id);
        } else if (reply.re === "refused") {
          if (!reply.id) failed(new ProviderUnavailableError(reply.error.message));
          waiting.get(reply.id)?.refused(reply.error);
          waiting.delete(reply.id);
        } else if (reply.re === "missed") traceEvent("session.missed", { from: reply.from });
      },
      close: (reason) => {
        failed(new ProviderUnavailableError(reason));
        if (wire === line) hangUp(reason);
      },
    }, project?.computerId);
    if (opened) hello();
    try {
      ready = await within(answer, READY_MS, "Bridge didn't answer.");
      wire = line;
    } catch (error) {
      line.close();
      throw error;
    }
  };

  type Unsent = AgentSessionCommand extends infer Each ? (Each extends { id: string } ? Omit<Each, "id"> : never) : never;
  /** `id`: the same command sent again after a failure counts once there. */
  const command = (frame: Unsent, id: string = randomUUID()) => {
    if (!wire) throw new ProviderUnavailableError(lost ?? "The AI session has closed.");
    const answer = new Promise<void>((done, reject) => {
      waiting.set(id, { done, refused: (error) => reject(Object.assign(failure(provider, error), { kind: error.kind })) });
    });
    const by = ports.goAhead?.();
    wire.send({ ...frame, id, ...(by ? { by } : {}) });
    return within(answer, COMMAND_MS, "Bridge didn't answer.");
  };

  /** Where the steps of the turn that is on are shown. */
  let showStep: ((step: ComputerStep) => void) | undefined;

  const next = async (signal: AbortSignal, ms: number) => {
    if (events.length || lost) return events.shift() ?? null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped: () => void = () => undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        wake = resolve;
        timer = setTimeout(resolve, ms);
        stopped = () => reject(signal.reason);
        if (signal.aborted) stopped();
        else signal.addEventListener("abort", stopped, { once: true });
      });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stopped);
      wake = () => undefined;
    }
    return events.shift() ?? null;
  };

  /** What it was told may be gone from its summary: next time everything is said again. */
  const summedUp = () => {
    told = [];
    context = undefined;
    full = true;
  };

  /** News that is only noted, whenever it comes. */
  const note = (event: AgentSessionEvent) => {
    position = event.seq;
    if (event.is === "started") {
      sessionId = event.sessionId || sessionId;
      resumed = event.resumed;
      apiKey = event.apiKey;
      if (event.compacted) summedUp();
      record();
    } else if (event.is === "compacted") {
      summedUp();
      record();
    } else if (event.is === "project") {
      project = { place: event.project, name: event.name, computerId: ready!.computerId };
      ports.onProject?.({ ...project, computerId: ready!.computerId });
    } else if (event.is === "settings") {
      if (event.settings.mode !== settings.mode) {
        settings.mode = event.settings.mode;
        ports.onMode?.(settings.mode);
      }
    } else if (event.is === "windows") {
      const windows = saidWindows(event.provider, event.limits);
      if (windows.length) ports.onWindows?.(event.provider, windows);
    } else if (event.is === "usage") {
      const { usage } = event;
      recordProviderUsage(
        { promptTokens: usage.input, cachedTokens: usage.cached, promptCacheWriteTokens: usage.cacheWritten, completionTokens: usage.output, reasoningTokens: usage.thinking },
        // The person's own plan or key: counted apart, never toward Spectra's costs (06).
        { model: `${provider}/${usage.model || settings.model || "default"}`, source: "own_subscription" },
      );
      if (usage.context) {
        context = usage.context;
        if (context > compactAt(usage.window ?? COMPACT_AT / COMPACT_SHARE) * NEARLY_FULL) full = true;
        record();
      }
    }
  };

  const begin = async (instructions: string, tools: AgentSessionStart["tools"], resume: string | null, signal: AbortSignal) => {
    events.length = 0;
    openId = "";
    if (!resume) {
      context = undefined;
      full = false;
    }
    await command({
      do: "start",
      session: {
        version: AGENT_SESSION_VERSION,
        threadId: ports.threadId,
        provider,
        settings,
        instructions,
        tools,
        project: project && ready!.ability.projects ? project.place : null,
        resume: resume ? { sessionId: resume } : null,
        compactAt: COMPACT_AT,
      },
    });
    attached = true;
    changed = false;
    let until = Date.now() + STARTED_MS;
    let waits: ComputerStep | undefined;
    while (Date.now() < until) {
      const event = await next(signal, TICK_MS);
      if (!event) {
        if (lost) throw new ProviderUnavailableError(lost);
        continue;
      }
      note(event);
      if (event.is === "waits") {
        until = Date.now() + UPDATED_MS;
        waits = { id: waits?.id ?? randomUUID(), kind: "other", title: event.said.slice(0, 200), state: "running" };
        showStep?.(waits);
        continue;
      }
      if (waits) showStep?.({ ...waits, state: event.is === "ended" ? "failed" : "done" });
      waits = undefined;
      if (event.is === "started") return;
      if (event.is === "ended") throw failure(provider, event.error);
    }
    throw new ProviderUnavailableError(`${name} didn't start.`);
  };

  type Opened = "going" | "kept" | "broken" | "new";
  /** `begun`: the request has been worked on already, by a run whose link is lost; only the whole transcript says how far it got. */
  const opened = async (instructions: string, tools: AgentSessionStart["tools"], begun: boolean, signal: AbortSignal): Promise<Opened> => {
    if (wire && !lost && attached) return broken ? "broken" : "going";
    await connect();
    if (!ready!.ability.providers.includes(provider)) throw new OlderDesktop("provider");
    if (project && ((project.computerId && project.computerId !== ready!.computerId) || !ready!.ability.projects)) throw new ProjectAwayError(project.name);
    if (link && link.computerId === ready!.computerId) {
      if (ready!.live?.openId === link.openId) {
        openId = link.openId;
        position = link.seq;
        const there = await command({ do: "attach", openId: link.openId, after: link.seq }).then(
          () => true,
          (error: unknown) => {
            if ((error as { kind?: string }).kind === "gone") return false;
            throw error;
          },
        );
        if (there) {
          attached = true;
          const has = ready!.live.settings;
          changed = has.model !== settings.model || has.effort !== settings.effort;
          return broken ? "broken" : "going";
        }
      }
      await begin(instructions, tools, link.sessionId, signal);
      return resumed ? "broken" : "new";
    }
    const here = own.find((each) => each.record.computerId === ready!.computerId);
    if (here && kept && here !== kept) {
      kept = here;
      saidHere = here.record.throughMessageId === ports.runId;
      ({ apiKey = false, told = [], context, full = false } = here.record);
    }
    const from = kept?.record;
    const heard = !begun && from && from.computerId === ready!.computerId && from.backTo !== "gone" && (kept!.since !== null || from.backTo || saidHere);
    const computer = ready!.computerId;
    const next = { maker: provider, model: settings.model ?? undefined, level: settings.effort ?? undefined, computer };
    const another = kept?.since?.findLast((message) => message.role === "assistant" && isMaker(message.by))?.by;
    const change = decideChange({
      last: isMaker(another) ? { maker: another } : from ? next : null,
      own: heard ? { maker: provider, model: from.model ?? next.model, level: from.level ?? next.level, computer } : null,
      next,
      able: ABLE,
    });
    traceEvent("session.change", change);
    if (heard && !(change.do === "handover" && !change.missed)) {
      await begin(instructions, tools, from.sessionId, signal);
      if (resumed) {
        // Taken back by the person, or this request was said before and broke off.
        const before = from.backTo ?? (saidHere ? ports.runId : null);
        if (!before) return "kept";
        const back = await command({ do: "go-back", beforeMessageId: before }).then(
          () => true,
          (error: unknown) => {
            if (error instanceof StartAnew) return false;
            throw error;
          },
        );
        if (back) told = [];
        // It never heard what was taken back, and nothing else is missing.
        if (back || (kept!.since && !saidHere)) return "kept";
        await begin(instructions, tools, null, signal);
      }
      return "new";
    }
    await begin(instructions, tools, null, signal);
    return "new";
  };

  const say = async (messageId: string, text: string, pictures: AgentPicture[], context?: string) => {
    await command({ do: "say", messageId, text, ...(context ? { context } : {}), ...(pictures.length ? { pictures } : {}) }, `say:${messageId}`);
    return messageId;
  };

  const caller = (async (input) => {
    if (older) return older(input);
    const { instructions, environment, rest, from } = parts(input.messages);
    const last = rest[rest.length - 1];
    const turnDid: string[] = [];
    showStep = input.onStep;
    if (provider === "codex" && last?.role === "user" && unreadableFile(last.content)) throw new ProviderUnavailableError("Codex cannot read this attached file.");
    const tools = input.tools.map((tool) => ({ name: tool.function.name, description: tool.function.description, inputSchema: tool.function.parameters }));
    const started = Date.now();
    let state: Opened;
    try {
      state = await opened(instructions, tools, rest.slice(from).some((message) => message.role !== "user"), input.signal);
    } catch (error) {
      if (error instanceof OlderDesktop) {
        traceEvent("session.older", { detail: error.message.slice(0, 200) });
        olderDesktops.set(target.accountId ?? "", Date.now() + OLDER_FOR_MS);
        dispose();
        link = undefined;
        older = subscriptionModelCaller(provider, target);
        return older(input);
      }
      if (error instanceof StartAnew) startAnew();
      if (project && !itsOwnWord(error) && !(error instanceof ProjectAwayError) && !input.signal.aborted && !wire) throw new ProjectAwayError(project.name, error);
      throw error;
    }
    if (changed) {
      await command({ do: "set", settings });
      changed = false;
    }
    traceEvent("session.opened", { state, ms: Date.now() - started });

    /** Nothing more is to be done: what it still asks for is refused. */
    const closing = input.toolChoice === "none";
    const saidBefore = link?.said;
    let said = saidBefore ?? ports.runId;
    let added = link?.added ?? 0;
    let working = link?.working ?? false;
    let midway = link?.part;
    const fresh = rest.slice(state === "going" || state === "broken" ? (link?.conveyed ?? 0) : 0);
    const results = fresh.filter((message) => message.role === "tool");
    if (state === "going") {
      const answered = new Set<string>();
      const words = fresh.filter((message) => message.role === "user");
      // Files a tool opened go with that tool's answer.
      const shown = words[0] && Array.isArray(words[0].content) && words[0].content.every((part) => part.type !== "file") && contentText(words[0].content).startsWith("[Spectra] The files you opened") && results.length ? words.shift() : undefined;
      for (const [index, message] of results.entries()) {
        answered.add(message.tool_call_id);
        if (message.tool_call_id.startsWith(ASK)) await command({ do: "answer", askId: message.tool_call_id.slice(ASK.length), answer: answerFrom(message.content) }, `answer:${message.tool_call_id}`);
        else {
          const pictures = shown && index === results.length - 1 ? picturesOf(shown.content, provider) : [];
          await command({ do: "tool-result", callId: message.tool_call_id, text: message.content, ...(pictures.length ? { pictures } : {}) }, `result:${message.tool_call_id}`);
        }
      }
      // Every call handed to the run needs an answer, or the turn would wait for good.
      for (const callId of link?.open ?? []) if (!answered.has(callId)) await refuse(callId);
      if (words.length) {
        const { text, pictures } = together(words, provider);
        added += 1;
        said = await say(`${ports.runId}#${added}`, text, pictures);
        working = true;
      } else if (!working) throw new TurnFailed("The AI session ended before the run finished.");
    } else if (state === "broken") {
      const { text, pictures } = together(fresh, provider);
      const outcomes = results.map((message) => (message.tool_call_id.startsWith(ASK) ? `The person's answer to what you asked: ${unansweredWords(answerFrom(message.content)) ?? message.content}` : `The result of the tool you called:\n${message.content}`));
      said = await say(`${ports.runId}:go-on:${randomUUID().slice(0, 8)}`, [...outcomes, text, text.includes(BROKE_OFF) ? "" : GO_ON].filter(Boolean).join("\n\n"), pictures);
      working = true;
      broken = false;
      midway = undefined;
    } else {
      const isNew = state === "new";
      const current = rest.slice(from);
      const missed = !isNew && kept?.since?.length ? `Said in this conversation since your last reply, which you have not seen:\n\n${kept.since.map((message) => `${message.role === "assistant" ? (message.by ? `${MAKER_NAME[isMaker(message.by) ? message.by : "spectra"]} replied in your place` : "You replied") : "User"}:\n${contentText(message.content, provider, null)}`).join("\n\n")}\n\nThe current message:\n\n` : "";
      const spoken = together(current, provider);
      const context = isNew ? environment : environmentNews(environment, told);
      const text = isNew ? transcriptFor(rest, provider) : `${missed}${spoken.text}`;
      // After it was taken back, the same request is a message of its own again.
      said = await say(ports.runId, text, isNew ? picturesOf(last?.role === "user" ? last.content : "", provider) : spoken.pictures, context);
      saidHere = true;
      told = toldOf(environment);
      working = true;
      midway = undefined;
      kept = null;
      record();
    }

    // From here on a lost connection or a failed turn goes on from this point.
    const listening = (conveyed: number, open: string[], paragraph: string | undefined): AgentLink => ({
      provider,
      sessionId,
      computerId: ready!.computerId,
      openId,
      seq: position,
      conveyed,
      said,
      working,
      added,
      open,
      ...(paragraph ? { part: paragraph } : {}),
      ...stillGoing(),
    });
    const steps = new Map<string, ComputerStep>((link?.steps ?? []).map((step) => [step.id, { ...step, state: "running" }]));
    const stillGoing = () => {
      const going = [...steps.values()].filter((step) => step.state === "running").map(({ id, kind, title }) => ({ id, kind, title: title.slice(0, 400) }));
      return going.length ? { steps: going } : {};
    };
    link = listening(rest.length, [], midway);

    let text = "";
    let part = midway;
    let thinking: string | undefined;
    const calls: HarnessToolCall[] = [];
    const drafts = new Map<string, { name: string; arguments: string }>();
    let heardAt = Date.now();
    let batchUntil = 0;
    const finish = (turn: Pick<ModelTurn, "finishReason"> & { goesOn?: true }): ModelTurn => {
      const pushed = text || calls.length || !turn.goesOn ? 1 : 0;
      link = listening(rest.length + pushed, calls.map((call) => call.id).filter((id) => !id.startsWith(ASK)), turn.goesOn ? part : undefined);
      return { text, toolCalls: calls, model: settings.model ?? undefined, provider, ...(turnDid.length ? { did: turnDid } : {}), ...turn };
    };
    for (;;) {
      if (calls.length && Date.now() >= batchUntil && !events.length) return finish({ finishReason: "tool_calls" });
      const event = await next(input.signal, calls.length ? Math.max(1, batchUntil - Date.now()) : TICK_MS).catch((stopped: unknown) => {
        // The words so far are kept with the run, so whoever goes on with it hears what comes after them.
        link = listening(rest.length, [], undefined);
        throw stopped;
      });
      if (!event) {
        if (lost) {
          if (calls.length) return finish({ finishReason: "tool_calls" });
          await again();
          heardAt = Date.now();
          continue;
        }
        if (calls.length) continue;
        const running = [...steps.values()].some((step) => step.state === "running");
        // A long build is silent for as long as it takes; the program watches that itself.
        if (running) input.onAlive?.();
        else if (Date.now() - heardAt > SILENT_MS) throw withDid(new TurnFailed("The AI session stopped responding."));
        if (!closing && (input.steerWaiting?.() || input.shouldYield?.())) return finish({ finishReason: "goes_on", goesOn: true });
        continue;
      }
      heardAt = Date.now();
      note(event);
      input.onAlive?.();
      switch (event.is) {
        case "words":
          if (part !== event.partId) {
            if (text ? !/\n\n$/.test(text) : midway) {
              text += "\n\n";
              input.onText("\n\n");
            }
            part = event.partId;
          }
          text += event.text;
          input.onText(event.text);
          break;
        case "thinking":
          if (thinking && thinking !== event.partId) input.onReasoning?.("\n\n");
          thinking = event.partId;
          input.onReasoning?.(event.text);
          break;
        case "tool-draft": {
          const draft = drafts.get(event.callId) ?? { name: event.name, arguments: "" };
          draft.arguments += event.text;
          drafts.set(event.callId, draft);
          input.onToolDraft?.({ id: event.callId, ...draft });
          break;
        }
        case "tool-call":
          if (closing) await refuse(event.callId);
          else {
            calls.push({ id: event.callId, name: event.name, arguments: JSON.stringify(event.input ?? {}) });
            batchUntil = Date.now() + TOOL_BATCH_MS;
          }
          break;
        case "ask":
          if (closing) await command({ do: "answer", askId: event.askId, answer: { decision: "deny", unanswered: true } });
          else {
            const { is: _is, seq: _seq, at: _at, ...asked } = event;
            calls.push({ id: `${ASK}${event.askId}`, name: COMPUTER_ASK, arguments: JSON.stringify(asked) });
            batchUntil = Date.now() + TOOL_BATCH_MS;
          }
          break;
        case "step": {
          const step: ComputerStep = { id: event.stepId, kind: event.kind, title: event.title, state: "running" };
          steps.set(step.id, step);
          input.onStep?.(step);
          break;
        }
        case "step-done": {
          const step: ComputerStep = { ...(steps.get(event.stepId) ?? { id: event.stepId, kind: "other", title: "" }), state: event.state, ...(event.tail ? { tail: event.tail } : {}), ...(event.files ? { files: event.files } : {}) };
          steps.set(step.id, step);
          input.onStep?.(step);
          const line = stepLine(step);
          if (line) turnDid.push(line);
          break;
        }
        case "turn-done":
          if (event.end === "failed") {
            broken = true;
            const error = failure(provider, event.error);
            // What was heard of this turn is with the run already: the next one listens on from here.
            link = { ...listening(rest.length, [], undefined), working: false };
            if (error instanceof StartAnew) startAnew();
            throw withDid(error);
          }
          // One that joined as the turn ended begins the next turn by itself.
          if (event.messageId !== said && event.end === "finished") break;
          // The end of an answer the person stopped before this message.
          if (event.end === "stopped" && event.messageId === saidBefore && said !== saidBefore) break;
          working = false;
          return finish({ finishReason: calls.length ? "tool_calls" : "stop" });
        case "ended": {
          attached = false;
          wire?.close();
          wire = null;
          link = link ? { ...link, openId: "", steps: undefined } : undefined;
          const error = event.reason === "failed" ? failure(provider, event.error) : new TurnFailed(`${name} was closed on this computer.`);
          if (error instanceof StartAnew) startAnew();
          throw withDid(error);
        }
      }
    }

    function withDid(error: ProviderUnavailableError) {
      if (turnDid.length) error.did = turnDid;
      return error;
    }

    async function refuse(callId: string) {
      await command({ do: "tool-result", callId, text: "No more tool calls in this run.", failed: true }).catch(() => undefined);
    }

    /** The connection was lost while it worked. The program goes on there, so the run listens on from the last word it heard. */
    async function again() {
      const reason = lost ?? "The AI session has closed.";
      for (const wait of waits) {
        input.onAlive?.();
        await new Promise((resolve) => setTimeout(resolve, wait));
        if (input.signal.aborted) throw input.signal.reason;
        try {
          await connect();
        } catch {
          continue;
        }
        if (ready!.live?.openId !== openId) break;
        const from = position;
        const there = await command({ do: "attach", openId, after: from }).then(() => true, () => false);
        if (there) {
          traceEvent("session.again", { after: from });
          attached = true;
          return;
        }
        if (!lost) break;
      }
      link = listening(rest.length, [], undefined);
      throw withDid(new TurnFailed(reason));
    }
  }) as SessionCaller;

  /** What is kept there can't be used any more; the thread's own words begin a new one. */
  function startAnew() {
    kept = null;
    link = undefined;
    saidHere = false;
    broken = false;
    told = [];
    sessionId = "";
    dispose();
  }

  function dispose() {
    const line = wire;
    wire = null;
    attached = false;
    events.length = 0;
    waiting.clear();
    line?.close();
    older?.dispose?.();
  }

  caller.dispose = dispose;
  caller.use = (next) => {
    target = next;
    const wanted = modelOf();
    if (wanted.model === settings.model && wanted.effort === settings.effort) return;
    Object.assign(settings, wanted);
    changed = true;
    if (!older) return;
    older.dispose?.();
    older = subscriptionModelCaller(provider, target);
  };
  caller.link = () => (older ? undefined : link);
  caller.keeps = () => !older;
  caller.projects = () => ready?.projects ?? [];
  caller.where = () => ({ ...(ready ? { id: ready.computerId } : {}), name: ready?.computer ?? "" });
  caller.openProject = async (choice) => {
    if (older || !wire) throw new ProviderUnavailableError("Spectra for desktop needs its update before it can work with projects.");
    const asked = events.length;
    await command({ do: "open-project", project: choice });
    // Its name and id come beside the answer. The news itself is taken in with the next step.
    for (let waited = 0; waited < OPENED_MS; waited += 25) {
      const news = events.slice(asked).findLast((event) => event.is === "project");
      if (news) {
        return { projectId: news.project.projectId, name: news.name };
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const here = "projectId" in choice ? ready?.projects.find((each) => each.projectId === choice.projectId) : undefined;
    if (here) return { projectId: here.projectId, name: here.name };
    throw new ProviderUnavailableError("The project didn't open.");
  };
  caller.holds = () => !older && Boolean(link || kept);
  caller.stop = async () => {
    if (older || (!wire && !link)) return;
    try {
      if (!wire) await within(connect(), 3_000, "late");
      if (!attached && link) await command({ do: "attach", openId: link.openId, after: link.seq });
      await within(command({ do: "stop" }), 3_000, "late");
    } catch {
      // The computer went away; nothing there is listened to any more.
    }
  };
  if ((olderDesktops.get(target.accountId ?? "") ?? 0) > Date.now() && !project) older = subscriptionModelCaller(provider, target);
  return caller;
}

/** Deletes a thread's conversation on the person's computer. Says which computer answered; it only deletes on the one named. */
export async function forgetOnComputer(accountId: string | undefined, threadId: string, computerId: string, open: OpenWire = openWire): Promise<string> {
  let line: SessionWire | null = null;
  let opened = false;
  const hello = () => {
    if (line && opened) line.send({ session: { version: AGENT_SESSION_VERSION, threadId }, args: [] });
  };
  try {
    return await within(
      new Promise<string>((done, failed) => {
        open(accountId, "claude", {
          open: () => {
            opened = true;
            hello();
          },
          frame: (frame) => {
            if (typeof frame.relay === "string") return failed(new OlderDesktop(String(frame.detail ?? "")));
            const reply = frame as unknown as AgentSessionReply;
            if (reply.re === "ready") {
              if (reply.computerId !== computerId) return done(reply.computerId);
              line!.send({ do: "forget", id: "forget" } satisfies AgentSessionCommand);
            } else if (reply.re === "done") done(computerId);
            else if (reply.re === "refused") failed(new ProviderUnavailableError(reply.error.message));
          },
          close: (reason) => failed(new ProviderUnavailableError(reason)),
        }, computerId).then((wire) => {
          line = wire;
          hello();
        }, failed);
      }),
      READY_MS,
      "Bridge didn't answer.",
    );
  } finally {
    (line as SessionWire | null)?.close();
  }
}
