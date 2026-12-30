import type { SpectraReasoningProfile } from "../model-config";
import type { askAnthropic } from "./anthropic";
import { anthropicOpen, backendFor } from "./backends";
import { askFirst } from "./first-model";
import type { ModelCaller } from "./loop";
import { createOpenRouterCaller } from "./model";
import { traceEvent } from "./run-trace";
import { goOn, hasReasoning, type Talk } from "./talk";
import type { HarnessMessage, ModelTurn } from "./types";

/*
 * Who speaks as Spectra AI (docs/ai/HARNESS.md, "Which model answers"):
 * Anthropic's model first, and OpenRouter's when that one can't. A run that
 * moved stays there to its end. The loop runs tools only once an answer is
 * whole, so an answer that broke off is taken back and nothing is done twice.
 */

/** The chat's talk from one message to the next (talk-store.ts). */
export type TalkPort = {
  kept: Talk | null;
  /** What was said in the chat since, whoever answered. Null: it can't go on from there. */
  since: HarnessMessage[] | null;
  save: (talk: Talk) => Promise<void>;
};

export type SpectraCaller = ModelCaller & {
  /** The run is over, waits, or goes to another worker: all that was said, as the model would be sent it now, is kept for the next time. */
  settle: (messages: HarnessMessage[]) => Promise<void>;
};

export type SpectraCallerPorts = {
  /** For tests. */
  ask?: typeof askAnthropic;
  other?: ModelCaller;
  open?: () => Promise<boolean>;
};

export function createSpectraCaller(input: { runId: string; reasoning?: SpectraReasoningProfile; talk?: TalkPort }, ports: SpectraCallerPorts = {}): SpectraCaller {
  const other = ports.other ?? createOpenRouterCaller(input.reasoning);
  const open = ports.open ?? anthropicOpen;
  let talk = input.talk?.kept ?? null;
  let moved = !ports.ask && backendFor("answer") !== "anthropic";
  // Asked as the run begins, so its first answer doesn't wait for it.
  const mayAsk = moved ? Promise.resolve(false) : open();
  /** This run is in the talk, so its last words belong there too, whoever says them. */
  let spoke = false;
  let tools: Parameters<ModelCaller>[0]["tools"] = [];

  const first = async (call: Parameters<ModelCaller>[0]): Promise<ModelTurn | null> => {
    const next = goOn(talk, { messages: call.messages, tools: call.tools, run: input.runId, since: input.talk?.since ?? null });
    traceEvent("talk.next", { how: next.how, steps: next.talk.steps.length, reasoning: hasReasoning(next.talk.steps) });
    const answer = await askFirst(next.system, next.talk, { ...call, reasoning: input.reasoning }, ports.ask);
    if (!answer) return null;
    talk = answer.talk;
    spoke = true;
    return answer.turn;
  };

  const caller = (async (call) => {
    tools = call.tools;
    if (!moved && !(await mayAsk)) moved = true;
    const turn = moved ? null : await first(call);
    if (turn) return turn;
    moved = true;
    return other(call);
  }) as SpectraCaller;

  caller.settle = async (messages) => {
    // A run the other one answered whole is told from the chat's own words next time.
    if (!input.talk || !talk || !(spoke || talk.steps.some((step) => step.run === input.runId))) return;
    if (tools.length) talk = goOn(talk, { messages, tools, run: input.runId, since: input.talk.since, noted: true }).talk;
    await input.talk.save(talk);
  };
  return caller;
}
