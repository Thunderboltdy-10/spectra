import { onPlan, type Maker, type PlanMaker } from "../../../../../shared/models";
import { answererOf, openingMove, type Able, type Answerer, type InsteadOf, type Move, type Trouble } from "../../../../../shared/model-switch";
import type { SpectraReasoningProfile } from "../model-config";
import { DEFAULT_LOOP_BUDGETS, type LoopBudgets, type LoopState, type ModelCaller } from "./loop";
import { createOpenRouterCaller, spectraModelContextWindow } from "./model";
import { ABLE, sessionModelCaller, sessionsOn, type AgentLink, type SessionCaller, type SessionPorts } from "./session-runtime";
import { pretendingLimits } from "./pretend-limit";
import { loadSkillText } from "./skills";
import { createSpectraCaller, type SpectraCaller, type TalkPort } from "./spectra-caller";
import { SUBSCRIPTION_STALL_MS, subscriptionModelCaller, type RuntimeTarget } from "./subscription-runtime";
import { answerChain, orderOf, SPECTRA, withinReach, type Answerable, type ChainedCaller, type ChosenRuntime, type RuntimeName } from "./who-answers";
import type { ComputerPort } from "./tools/shared";
import type { HarnessMessage } from "./types";

/*
 * Who answers: Spectra AI, ChatGPT or Claude (docs/ai/HARNESS.md, "One
 * protocol above every AI"). A run, and everything around it, only knows what
 * is said here. Threads, works, helpers, notes, questions, permissions, the
 * trace and Spectra's own tools are the same for all three; an AI that needs
 * something else for itself says it as a value of this shape, and nothing
 * above asks which one it is.
 */

export type { ChosenRuntime, RuntimeName } from "./who-answers";

/** What an AI has of its own, apart from any run. */
type Ai = {
  /** The most it can take in at once. */
  room: () => Promise<number>;
  /** It has tools for the files and commands of a project on the person's computer. */
  ownTools: boolean;
  /** It answers on the person's own plan. */
  theirPlan: boolean;
  /** What it can take in the middle of a conversation (shared/model-switch.ts). */
  able: Able;
};

/** The least room any model of Codex or Claude has. One with more says so itself, once it has answered (session-runtime.ts). */
const onTheirComputer: Ai = { room: async () => 200_000, ownTools: true, theirPlan: true, able: ABLE };
const AIS: Record<RuntimeName, Ai> = {
  spectra: { room: () => spectraModelContextWindow(), ownTools: false, theirPlan: false, able: { keeps: true, model: true, level: true, projects: false } },
  codex: onTheirComputer,
  claude: onTheirComputer,
};

export const aiOf = (maker: Maker): Ai => AIS[maker];
export const roomOf = (maker: Maker) => AIS[maker].room();
/** The one a run starts with. */
export const firstOf = (runtime: ChosenRuntime | undefined): Maker => orderOf(runtime)[0]?.maker ?? "spectra";

export type Answering = {
  /** Who answers now: a run may move on to the next in the person's order. */
  who: () => Answerer;
  /** Whose place that one takes, when it isn't the one that was chosen. */
  instead: () => InsteadOf | undefined;
  /** The move this run begins with, if it begins with one. */
  opening: Move | null;
  call: ModelCaller;
  budgets: LoopBudgets;
  /** Silence before the run gives it up, when it isn't the usual. */
  stallLimitMs: () => number | undefined;
  /** It still has in mind what it read for the thread's last message. */
  remembers: boolean;
  /** It holds the conversation itself, so the transcript isn't summed up for it. */
  keeps: () => boolean;
  /** Its reach on the person's computer. */
  computer?: {
    /** Undefined while the one that answers has none. */
    now: () => ComputerPort | undefined;
    /** How to work in a project: in the instructions already, or given when one is opened. */
    guide: { known: boolean; text: () => string };
    /** Where a run that pauses or is handed on listens again. */
    link: () => AgentLink | undefined;
  };
  /** Keeps what was said for the chat's next message, where it is Spectra's to keep. */
  settle: (messages: HarnessMessage[]) => Promise<void>;
  /** Ends what it still does there. */
  stop: () => Promise<void>;
  dispose: () => void;
};

/** What of a run says who answers it, and how. */
export type AnsweringInput = {
  runId: string;
  callModel?: ModelCaller;
  runtime?: ChosenRuntime;
  computer?: Omit<SessionPorts, "runId" | "link" | "coding">;
  /** The chat as Spectra AI's model was sent it before (spectra-caller.ts). */
  talk?: TalkPort;
  /** What was heard of somebody's limit: used up until then, or answering. */
  onStanding?: (news: Standing) => void;
  environment: { passport?: unknown };
  resume?: { state: LoopState };
  restore?: LoopState;
};
export type Standing = { who: Answerable; spent?: { until?: number; /** Everything of its maker, not only this model. */ whole: boolean } };

/** For a run whose model is given: tests and evals. */
const given = (call: ModelCaller): Answering => ({
  who: () => SPECTRA,
  instead: () => undefined,
  opening: null,
  call,
  budgets: DEFAULT_LOOP_BUDGETS,
  stallLimitMs: () => undefined,
  remembers: false,
  keeps: () => false,
  settle: async () => {},
  stop: async () => {},
  dispose: () => {},
});

/** Spectra AI: it is told what is new since it last spoke here, or else everything, and has no reach on anybody's computer. */
function spectras(input: AnsweringInput, who: Answerable): SpectraCaller {
  const reasoning = (who.level as SpectraReasoningProfile | undefined) ?? input.runtime?.reasoning;
  // Plain gathering has nothing of its own to go on with next time.
  if (who.simple) return Object.assign(createOpenRouterCaller(reasoning), { settle: async () => {} });
  return createSpectraCaller({ runId: input.runId, ...(reasoning ? { reasoning } : {}), ...(input.talk ? { talk: input.talk } : {}) });
}

/** Work in a project goes on for as long as a person would let it: building, testing, starting again. */
const COMPUTER_BUDGETS: LoopBudgets = { wallClockMs: 3 * 60 * 60_000, maxTurns: 1_000 };

const same = (a: Answerer, b: Answerer) => a.maker === b.maker && a.name === b.name;

/** Where in the order this run goes on, and what is the matter with those before it. */
function standsAt(input: AnsweringInput, project: boolean) {
  const { runtime } = input;
  const whole = orderOf(runtime);
  // Work in a project only goes on with one that has tools for its files. Who chose one without them chose to talk about it.
  const all = project && AIS[(runtime?.chosen ?? whole[0] ?? SPECTRA).maker].ownTools ? whole.filter((who) => AIS[who.maker].ownTools) : whole;
  // A project's files are on its own computer, which the page may not be on.
  const { order: near, away } = withinReach(all, project ? [] : runtime?.unreachable);
  const saved = (input.resume?.state ?? input.restore)?.answered;
  const unchanged = saved && saved.choice === runtime?.choice;
  // One that couldn't be reached is not tried again in the middle of a run. A limit may be over by now, and the order knows.
  const at = unchanged && saved.instead?.why === "away" ? near.findIndex((who) => same(who, saved.by)) : -1;
  const order = at > 0 ? near.slice(at) : near;
  const chosen = runtime?.chosen ?? all[0] ?? SPECTRA;
  const trouble = (of: Answerer): Trouble | undefined => {
    const spent = runtime?.skipped?.find(({ who }) => same(who, of));
    if (spent) return { is: "limit", until: spent.until };
    if (runtime?.missing && same(of, chosen)) return { is: "away", reason: `Your plan doesn't have ${chosen.name}` };
    return away(of) ?? (at > 0 ? { is: "away" } : undefined);
  };
  const before = saved ? { who: saved.by, instead: saved.instead } : runtime?.before;
  const first = order[0];
  return {
    order,
    chosen,
    trouble,
    opening: first ? openingMove({ before: before?.who ?? null, instead: before?.instead, chosen: plain(chosen), who: plain(first), trouble }) : null,
  };
}

/** As people and the AI are told it: Spectra AI is only itself. */
const plain = (who: Answerable): Answerer => answererOf({ maker: who.maker, name: who.name, ...(onPlan(who.maker) && who.model ? { id: who.model } : {}) }, who.level);

export function answeringAi(input: AnsweringInput, onMove: (move: Omit<Move, "at">) => void): Answering {
  if (input.callModel) return given(input.callModel);
  const link = (input.resume?.state ?? input.restore)?.agentLink;
  const mayReach = input.computer && !input.environment.passport && sessionsOn() ? input.computer : undefined;
  const project = Boolean(mayReach?.project);
  const { order, chosen, trouble, opening } = standsAt(input, project);
  const first = order[0] ?? chosen;
  const sessions = mayReach && order.some((who) => onPlan(who.maker)) ? computerSessions(input, mayReach, link, order) : null;
  let stoodIn = trouble(chosen)?.is;
  let own: SpectraCaller | undefined;
  const chain = answerChain(order, {
    make: (who) => pretendingLimits(who, onPlan(who.maker) ? (sessions?.caller(who) ?? subscriptionModelCaller(who.maker, targetFor(input, who))) : (own = spectras(input, who)), input.computer?.threadId, () => talking()?.stop()),
    onMove: (from, to, { is, ...more }) => {
      if (same(from, chosen)) stoodIn = is;
      onMove({ from: plain(from), to: plain(to), why: is, ...more });
    },
    onSpent: (who, until, whole) => input.onStanding?.({ who, spent: { ...(until ? { until } : {}), whole } }),
    onAnswered: (who) => input.onStanding?.({ who }),
    // In a project only those with tools for its files count for when somebody answers again.
    ...(input.runtime?.skipped ? { skipped: input.runtime.skipped.filter(({ who }) => !AIS[chosen.maker].ownTools || !project || AIS[who.maker].ownTools) } : {}),
  });
  /** Gone as soon as the run moves to one without a conversation there. */
  const talking = () => sessions?.get(chain.who().maker);
  return {
    who: () => plain(order.length ? chain.who() : chosen),
    instead: () => {
      const now = chain.who();
      return order.length && !same(now, chosen) ? { who: plain(chosen), why: stoodIn ?? "away" } : undefined;
    },
    opening,
    call: chain,
    budgets: sessions && onPlan(first.maker) ? COMPUTER_BUDGETS : DEFAULT_LOOP_BUDGETS,
    // A program thinking at high effort can be quiet for minutes; its own idle limit decides when it has gone.
    stallLimitMs: () => (onPlan(chain.who().maker) ? SUBSCRIPTION_STALL_MS : undefined),
    remembers: onPlan(first.maker) ? Boolean(sessions?.goesOn(first.maker)) : Boolean(!first.simple && input.talk?.kept && input.talk.since),
    keeps: () => talking()?.holds() ?? false,
    ...(sessions
      ? {
          computer: {
            now: () => {
              const caller = talking();
              return caller?.keeps() ? { where: caller.where, projects: caller.projects, open: sessions.project, openProject: caller.openProject } : undefined;
            },
            guide: { known: sessions.coding, text: () => loadSkillText("code") },
            link: () => talking()?.link(),
          },
        }
      : {}),
    settle: async (messages) => void (await own?.settle(messages)),
    stop: async () => void (await talking()?.stop()),
    dispose: () => chain.dispose?.(),
  };
}

const targetFor = ({ runtime }: AnsweringInput, who: Answerable): RuntimeTarget => ({
  ...(runtime?.accountId ? { accountId: runtime.accountId } : {}),
  ...(runtime?.reasoning ? { reasoning: runtime.reasoning } : {}),
  ...(who.model ? { model: who.model } : {}),
  ...(who.level ? { effort: who.level } : {}),
});

/** The run's conversations on the computer: one for each program it talks to, and only one, however often the order tries it. */
function computerSessions(input: AnsweringInput, ports: NonNullable<AnsweringInput["computer"]>, link: AgentLink | undefined, order: readonly Answerable[]) {
  const callers = new Map<string, SessionCaller>();
  let project = ports.project ? { projectId: ports.project.place.projectId, name: ports.project.name } : undefined;
  const keptOf = (provider: PlanMaker | undefined) => ports.kept?.find((each) => each.record.provider === provider);
  const goesOn = (provider: PlanMaker) => {
    const kept = keptOf(provider);
    return Boolean(kept && kept.record.backTo !== "gone" && (kept.since !== null || kept.record.backTo));
  };
  const own = order.map((who) => who.maker).find(onPlan);
  // What a conversation was first told stays as it was; a new one about a project has the guide from the start.
  const record = keptOf(own)?.record;
  const sameTalk = own && (goesOn(own) || (record && link?.provider === own && link.sessionId === record.sessionId));
  const coding = Boolean(ports.project) && (sameTalk ? record?.coding === true : true);
  /** Another of its models goes on in the same conversation. */
  const chained = (caller: SessionCaller): ChainedCaller => {
    const one: ChainedCaller = (call) => caller(call);
    one.dispose = () => caller.dispose?.();
    one.use = (who) => caller.use(targetFor(input, who));
    return one;
  };
  return {
    coding,
    goesOn,
    project: () => project,
    get: (runtime: RuntimeName) => callers.get(runtime),
    caller: (who: Answerable) => {
      const provider = who.maker as PlanMaker;
      const known = callers.get(provider);
      if (known) {
        known.use(targetFor(input, who));
        return chained(known);
      }
      const made = sessionModelCaller(
        provider,
        targetFor(input, who),
        {
          ...ports,
          runId: input.runId,
          coding,
          ...(link ? { link } : {}),
          onProject: (opened) => {
            project = { projectId: opened.place.projectId, name: opened.name };
            ports.onProject?.(opened);
          },
        },
        ports.open,
      );
      callers.set(provider, made);
      return chained(made);
    },
  };
}
