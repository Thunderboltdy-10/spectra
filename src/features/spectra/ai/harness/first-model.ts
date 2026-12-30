import type { SpectraReasoningProfile } from "../model-config";
import { askAnthropic, reasonOf } from "./anthropic";
import { anthropicAnswered, anthropicFailed, anthropicOpen } from "./backends";
import { traceEvent } from "./run-trace";
import { answered, goOn, hasReasoning, sent, systemSent, withoutReasoning, type Talk } from "./talk";
import type { HarnessMessage, ModelTurn, ProviderToolSpec } from "./types";

/*
 * One answer from Spectra AI's first model, or null when it can't give one and
 * the other model has to (docs/ai/HARNESS.md, "When it can't answer").
 */

export type AskFirst = {
  tools: readonly ProviderToolSpec[];
  toolChoice?: "auto" | "none";
  reasoning?: SpectraReasoningProfile;
  maxTokens?: number;
  responseFormat?: Record<string, unknown>;
  signal: AbortSignal;
  onText?: (delta: string) => void;
  /** What was streamed is taken back: it is written again, by this model or the other. */
  onRetry?: () => void;
  onToolDraft?: (draft: { id: string; name: string; arguments: string }) => void;
  onReasoning?: (delta: string) => void;
  onAlive?: () => void;
  /** Nothing follows on it, so only the instructions are worth keeping for the next one. */
  once?: true;
};

/** One more try where the connection broke. Another kind of failure isn't mended by asking again at once. */
const TRIES = 2;

export async function askFirst(system: string, talk: Talk, call: AskFirst, ask = askAnthropic): Promise<{ turn: ModelTurn; talk: Talk } | null> {
  let asked = talk;
  let streamed = false;
  const seen =
    <A extends unknown[]>(tell: ((...args: A) => void) | undefined) =>
    (...args: A) => {
      streamed = true;
      tell?.(...args);
    };
  for (let tries = 1; ; tries += 1) {
    if (streamed) call.onRetry?.();
    streamed = false;
    try {
      const answer = await ask({
        system: systemSent(system),
        messages: call.once ? asked.steps.map((step) => step.message) : sent(asked.steps),
        tools: call.tools,
        toolChoice: call.toolChoice,
        reasoning: call.reasoning,
        maxTokens: call.maxTokens,
        responseFormat: call.responseFormat,
        signal: call.signal,
        onText: seen(call.onText),
        onToolDraft: seen(call.onToolDraft),
        onReasoning: call.onReasoning,
        onAlive: call.onAlive,
      });
      anthropicAnswered();
      return { turn: answer.turn, talk: answered(asked, answer.turn, answer.content, answer.tokens) };
    } catch (error) {
      if (call.signal.aborted) throw error;
      const failure = reasonOf(error);
      // Reasoning it won't take back must never cost an answer: the words go again without it.
      if (failure.reason === "request" && hasReasoning(asked.steps)) {
        traceEvent("talk.reasoning_refused", { status: failure.detail.status, requestId: failure.detail.requestId });
        asked = { ...asked, steps: withoutReasoning(asked.steps) };
        continue;
      }
      if (failure.reason === "outage" && failure.detail.midway && tries < TRIES) continue;
      if (streamed) call.onRetry?.();
      void anthropicFailed(failure.reason, failure.detail);
      return null;
    }
  }
}

/** Thinking counts towards what may be written here, so a job's own limit is given room for it. */
const ROOM_TO_THINK = 4;

/** An answer that belongs to no chat: a quiz marked, an agent made or tried. */
export async function answerOnce(request: Omit<AskFirst, "tools"> & { messages: HarnessMessage[]; tools?: readonly ProviderToolSpec[] }): Promise<ModelTurn | null> {
  if (!(await anthropicOpen())) return null;
  const { system, talk } = goOn(null, { messages: request.messages, tools: request.tools ?? [], run: "once", since: null });
  const answer = await askFirst(system, talk, { ...request, once: true, tools: request.tools ?? [], ...(request.maxTokens ? { maxTokens: request.maxTokens * ROOM_TO_THINK } : {}) });
  return answer?.turn ?? null;
}
