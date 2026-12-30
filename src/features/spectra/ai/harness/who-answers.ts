import { onPlan, type ModelChoice, type PlanMaker } from "../../../../../shared/models";
import type { Answerer, InsteadOf, Trouble } from "../../../../../shared/model-switch";
import type { ModelCaller } from "./loop";
import { traceEvent } from "./run-trace";
import { PROVIDER_NAME, subscriptionProvider, subscriptionProviderFrom, type DisposableModelCaller, type RuntimeTarget, type SubscriptionProvider } from "./subscription-runtime";
import { LimitReachedError, NotLetInError, ProjectAwayError, ProviderUnavailableError, type HarnessMessage } from "./types";

/*
 * Who answers a run, and who goes on when that one can't (docs/ai/HARNESS.md,
 * "When a limit is reached"). The order is worked out before the run
 * (shared/models.ts, `answerOrder`): what was chosen, the next ones down of
 * the same maker, then the person's own order. Here a run goes along it.
 */

/** Who can run the work: the person's own programs, or Spectra AI. */
export type RuntimeName = SubscriptionProvider | "spectra";

/** One that may answer. */
export type Answerable = Answerer & { family?: string; /** Spectra AI for plain gathering and sorting. */ simple?: true };

/** Who runs the work, as it was worked out from the person's choice. */
export type ChosenRuntime = Omit<RuntimeTarget, "effort"> & {
  provider?: unknown;
  /** Who may answer, first to last. Unset: the one of `provider`, then Spectra AI. */
  order?: Answerable[];
  /** What was chosen, also when it can't answer now. */
  chosen?: Answerable;
  /** The choice as it is stored, so a run that goes on later can tell it was changed. */
  choice?: ModelChoice;
  /** Somebody in the order was used up not long ago: when they answer, that is worth knowing. */
  uncertain?: true;
  /** The person's plan doesn't have what was chosen. */
  missing?: true;
  /** Known to be used up as the run began, so nothing is asked of them. */
  skipped?: Array<{ who: Answerable; until: number }>;
  /** What the person's computer said it can't reach as they sent. */
  unreachable?: UnreachableRuntime[];
  /** Each plan's smallest model, for a title and the like. */
  small?: Partial<Record<PlanMaker, string>>;
  /** Who wrote the chat's last reply, and whose place it took. */
  before?: { who: Answerer; instead?: InsteadOf } | null;
};

/** A program the person's computer said it can't reach just now, and why. */
export type UnreachableRuntime = { runtime: SubscriptionProvider; state: "signed-out" | "not-installed" | "no-bridge" | "error" };

export const SPECTRA: Answerable = { maker: "spectra", name: "Spectra AI" };

/** Who may answer, first to last. One forced for a deployment is alone. */
export function orderOf(runtime: ChosenRuntime | undefined): Answerable[] {
  const maker = subscriptionProviderFrom(runtime?.provider);
  const only = subscriptionProvider();
  if (only) return [runtime?.order?.find((who) => who.maker === only) ?? { maker: only, name: PROVIDER_NAME[only] }];
  if (runtime?.order) return runtime.order;
  return maker ? [{ maker, name: PROVIDER_NAME[maker], ...(runtime?.model ? { model: runtime.model } : {}) }, SPECTRA] : [SPECTRA];
}
/** Whether a side call may be answered by Spectra AI where the plan can't. */
export const spectraMayAnswer = (runtime: ChosenRuntime | undefined) => orderOf(runtime).some((who) => who.maker === "spectra");

const REFUSED = /log ?in|logged|authenticat|\/login|api key|cannot read this attached|have that model/i;
const UNREACHABLE = /bridge|relay|isn't installed|store unavailable|STORE_UNAVAILABLE|can't be reached|could not reach/i;
const LIMIT = /usage limit|rate limit|quota|too many/i;

/** Why one was left, in words for the line where it changed. */
export function awayReason(who: Answerer, reason: string) {
  const name = onPlan(who.maker) ? PROVIDER_NAME[who.maker] : who.name;
  if (/log ?in|logged|authenticat|\/login|api key/i.test(reason)) return `${name} isn't logged in on this computer`;
  if (/isn't installed/.test(reason)) return `${name} isn't installed on this computer`;
  if (/have that model/.test(reason)) return `Your plan doesn't have ${who.name}`;
  if (/cannot read this attached/i.test(reason)) return `${name} can't read the attached file`;
  if (/different Spectra account/i.test(reason)) return "Spectra for desktop is with another account on this computer";
  if (/isn't running/i.test(reason)) return "Spectra for desktop isn't running";
  // Closed, asleep, or somebody else signed in there: from here they look the same.
  if (/isn't connected/i.test(reason)) return "Spectra for desktop isn't connected to your account right now";
  if (/bridge|relay|can't be reached|could not reach/i.test(reason)) return "Spectra for desktop can't be reached";
  return `${name} stopped responding`;
}

const UNREACHABLE_WORDS: Record<UnreachableRuntime["state"], string> = {
  "signed-out": "Log in",
  "not-installed": "isn't installed",
  "no-bridge": "Spectra for desktop isn't running.",
  error: "stopped responding",
};

/**
 * The order without the programs this computer already knows it can't reach, so
 * a send starts at the next one without waiting for a failure. Nothing is left
 * out when that would leave nothing.
 */
export function withinReach(order: readonly Answerable[], unreachable: readonly UnreachableRuntime[] = []): { order: Answerable[]; away: (who: Answerer) => Trouble | undefined } {
  const known = new Map<string, UnreachableRuntime["state"]>(unreachable.map((entry) => [entry.runtime, entry.state]));
  const left = order.filter((who) => !known.has(who.maker));
  if (!left.length || left.length === order.length) return { order: [...order], away: () => undefined };
  return {
    order: left,
    away: (who) => {
      const state = known.get(who.maker);
      return state && { is: "away", reason: awayReason(who, UNREACHABLE_WORDS[state]) };
    },
  };
}

/** Nobody is left to answer: the run ends where it is, and keeps what it finished. */
export class RuntimeOrderExhaustedError extends ProviderUnavailableError {
  constructor(
    reason: string,
    cause?: unknown,
    /** Who answers again first, when what is in the way is a limit with an end. */
    readonly waits?: { who: Answerable; until: number },
  ) {
    super(`${reason}, and you've chosen not to use anything else. What was done so far is saved.`, cause);
    this.name = "RuntimeOrderExhaustedError";
  }
}
const soonest = (spent: ReadonlyArray<{ who: Answerable; until?: number }>) =>
  spent.reduce<{ who: Answerable; until: number } | undefined>((first, { who, until }) => (until && (!first || until < first.until) ? { who, until } : first), undefined);
export const nobodyLeft = (reason: string, spent: ReadonlyArray<{ who: Answerable; until?: number }>, cause?: unknown) => new RuntimeOrderExhaustedError(reason, cause, soonest(spent));

export type ChainedCaller = DisposableModelCaller & {
  /** Another of the same maker's models from the next message on, in the same conversation. */
  use?: (who: Answerable) => void;
};

export type AnswerChain = DisposableModelCaller & {
  /** Who answers now, or answered last. */
  who: () => Answerable;
};

type ChainPorts = {
  make: (who: Answerable) => ChainedCaller;
  onMove?: (from: Answerable, to: Answerable, why: Trouble) => void;
  /** It was refused for its limit. `whole`: everything of its maker is used up. */
  onSpent?: (who: Answerable, until: number | undefined, whole: boolean) => void;
  /** It answered, the first time in this run. */
  onAnswered?: (who: Answerable) => void;
  /** Known to be used up before the run: they count for when somebody answers again. */
  skipped?: ReadonlyArray<{ who: Answerable; until: number }>;
  retryDelayMs?: number;
};

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (!ms || signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });

/** Two ends this close together are the same window. */
const SAME_END_MS = 2 * 60_000;

/** The run itself has said or done something already: whoever takes over is told where it stands. The environment stands where the run began. */
const begun = (messages: readonly HarnessMessage[]) => messages.slice(messages.findLastIndex((message) => message.role === "system") + 1).some((message) => message.role === "assistant" || message.role === "tool");

/**
 * One caller out of all that may answer.
 *
 * A limit moves on at once: to the next model of the same maker, which goes on
 * in the same conversation, or to the next in the order. Anything else gets
 * one quiet second try, and then it moves on too.
 *
 * What was written or done before it broke off is never taken back: it is
 * handed to the run as a turn that goes on (`brokeOff`), and the next one is
 * told to go on from there, so nothing is said or done twice.
 */
export function answerChain(order: readonly Answerable[], ports: ChainPorts): AnswerChain {
  const forced = subscriptionProvider();
  const spent: Array<{ who: Answerable; until?: number }> = [...(ports.skipped ?? [])];
  const answered = new Set<number>();
  let index = 0;
  let retried = false;
  let over: RuntimeOrderExhaustedError | null = null;
  let wait = 0;
  let current: ChainedCaller | null = null;
  const session = () => (current ??= ports.make(order[index]!));
  // A dead session can fail to tear down; that must never stop the order.
  const drop = () => {
    const leaving = current;
    current = null;
    try {
      leaving?.dispose?.();
    } catch (error) {
      traceEvent("runtime.dispose_failed", { reason: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
    }
  };
  /** On to the next that `may` answer. */
  const moveOn = (why: Trouble, reason: string, may: (who: Answerable) => boolean, cause: unknown) => {
    const from = order[index]!;
    const next = order.findIndex((who, at) => at > index && may(who));
    traceEvent("runtime.move", { from: from.maker, to: order[next]?.maker ?? null, why: why.is, reason: (cause instanceof Error ? cause.message : reason).slice(0, 300) });
    if (next < 0) {
      drop();
      over = nobodyLeft(reason, spent, cause);
      return;
    }
    const to = order[next]!;
    index = next;
    retried = false;
    if (to.maker === from.maker && current?.use) current.use(to);
    else drop();
    ports.onMove?.(from, to, why);
  };
  const failed = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    const who = order[index]!;
    wait = 0;
    if (error instanceof LimitReachedError || LIMIT.test(message)) {
      const until = error instanceof LimitReachedError ? error.until : undefined;
      // Two of its models refused until the same moment: it is the plan that is used up, not one model.
      const said = error instanceof LimitReachedError ? error.whole : undefined;
      const whole = said ?? (!who.family || spent.some((each) => each.who.maker === who.maker && each.who.family !== who.family && until !== undefined && each.until !== undefined && Math.abs(each.until - until) < SAME_END_MS));
      spent.push({ who, ...(until ? { until } : {}) });
      ports.onSpent?.(who, until, whole);
      moveOn({ is: "limit", ...(until ? { until } : {}) }, `${who.name} is used up for now`, (next) => !whole || next.maker !== who.maker, error);
      return;
    }
    const refused = REFUSED.test(message);
    // The person sees a few plain words; this is what really happened. It holds nothing of theirs.
    if (!refused) console.warn(`[ai-runtime] ${who.maker}${retried ? ", again" : ""}: ${message.slice(0, 200)}`);
    if (!retried && !refused) {
      retried = true;
      drop();
      traceEvent("runtime.retry", { runtime: who.maker, reason: message.slice(0, 300) });
      wait = UNREACHABLE.test(message) ? (ports.retryDelayMs ?? 1_000) : 0;
      return;
    }
    const reason = awayReason(who, message);
    // Only a model the plan doesn't have leaves the maker's others worth asking.
    const onlyThis = /have that model/i.test(message);
    moveOn({ is: "away", reason }, reason, (next) => onlyThis || next.maker !== who.maker, error);
  };
  const caller = (async (input) => {
    if (over) throw over;
    if (!order.length) throw nobodyLeft(spent.length ? `${spent[0]!.who.name} is used up for now` : "Nothing is set to answer", spent);
    for (;;) {
      const from = order[index]!;
      let written = "";
      try {
        if (wait) await pause(wait, input.signal);
        wait = 0;
        const turn = await session()({
          ...input,
          onText: (delta) => {
            written += delta;
            input.onText(delta);
          },
          onRetry: () => {
            written = "";
            input.onRetry();
          },
        });
        retried = false;
        if (!answered.has(index)) {
          answered.add(index);
          ports.onAnswered?.(from);
        }
        return turn;
      } catch (error) {
        if (input.signal.aborted || forced || error instanceof ProjectAwayError || error instanceof NotLetInError) throw error;
        failed(error);
        const did = error instanceof ProviderUnavailableError ? (error.did ?? []) : [];
        const elsewhere = !over && order[index]!.maker !== from.maker && begun(input.messages);
        if (written || did.length || elsewhere)
          return { text: written, toolCalls: [], finishReason: "goes_on", goesOn: true, brokeOff: true, provider: from.maker, ...(from.model ? { model: from.model } : {}), ...(did.length ? { did } : {}) };
        if (over) throw over;
      }
    }
  }) as ModelCaller as AnswerChain;
  caller.dispose = drop;
  caller.who = () => order[index] ?? SPECTRA;
  return caller;
}
