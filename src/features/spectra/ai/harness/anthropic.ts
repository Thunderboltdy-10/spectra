import Anthropic from "@anthropic-ai/sdk";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import type { SpectraReasoningProfile } from "../model-config";
import { recordProviderUsage } from "../run-usage";
import { traceEvent } from "./run-trace";
import { argumentsOf } from "./talk";
import type { ModelTurn, ProviderToolSpec } from "./types";

/*
 * The client for Spectra AI's own answers: Anthropic's Messages API with the
 * official SDK (docs/ai/HARNESS.md, "Which model answers"). It makes one
 * request and says how it went. What to do when it doesn't answer, and what is
 * kept of the conversation, is spectra-caller.ts.
 */

/** The model, as the maker names it and as prices and costs name it. People and the model itself never read either. */
export const ANSWERS_MODEL = "claude-haiku-5-5";
const COUNTED_AS = "anthropic/claude-haiku-5.5";

/** The most it can write at once. An answer cut off in the middle is no use to anybody. */
const MAX_TOKENS = 128_000;
/** Until the maker begins to answer. */
const BEGINS_WITHIN_MS = 60_000;
/** No byte for this long, its "still here" included: gone. */
const STREAM_IDLE_MS = 90_000;
/** It may think in silence this long while it says it is still here. */
const SILENT_THINKING_MS = 4 * 60_000;

type Block = Anthropic.ContentBlockParam;

/** Where requests go. Only its own address and key: other settings the SDK would read by itself have no say. */
function access(): { client: Anthropic; model: string } | null {
  // A stand-in for tries on a developer's own computer without a key (docs/ENVIRONMENT.md). Never in production.
  if (process.env.NODE_ENV !== "production" && process.env.SPECTRA_ANSWERS_TEST === "openrouter") {
    const authToken = process.env.OPENROUTER_API_KEY?.trim();
    return authToken ? { client: new Anthropic({ apiKey: null, authToken, baseURL: "https://openrouter.ai/api", maxRetries: 1 }), model: COUNTED_AS } : null;
  }
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  return apiKey ? { client: new Anthropic({ apiKey, authToken: null, baseURL: "https://api.anthropic.com", maxRetries: 1 }), model: ANSWERS_MODEL } : null;
}

/** Whether there is a key at all. Without one, everything runs on OpenRouter. */
export const anthropicOn = () => access() !== null;

/** The person's thinking level as this model has it. It has no "off" worth using: the least is low. */
export function effortOf(level: SpectraReasoningProfile | undefined): "low" | "medium" | "high" | "xhigh" {
  return level === "none" || level === "minimal" ? "low" : (level ?? "medium");
}

export type AnthropicRequest = {
  system: Anthropic.TextBlockParam[];
  messages: Anthropic.MessageParam[];
  tools?: readonly ProviderToolSpec[];
  toolChoice?: "auto" | "none";
  reasoning?: SpectraReasoningProfile;
  maxTokens?: number;
  /** As OpenRouter takes it: `{ type: "json_schema", json_schema: { schema } }`. */
  responseFormat?: Record<string, unknown>;
  signal: AbortSignal;
  onText?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
  onToolDraft?: (draft: { id: string; name: string; arguments: string }) => void;
  onAlive?: () => void;
};

function formatOf(responseFormat: Record<string, unknown> | undefined): Anthropic.JSONOutputFormat | undefined {
  const schema = (responseFormat?.json_schema as { schema?: Record<string, unknown> } | undefined)?.schema;
  return responseFormat?.type === "json_schema" && schema ? { type: "json_schema", schema: transformJSONSchema(schema) } : undefined;
}

/** The request's body. Tools go in one order, so the same set is always the same words. */
export function bodyOf(request: AnthropicRequest, model: string = ANSWERS_MODEL): Anthropic.MessageCreateParamsStreaming {
  const format = formatOf(request.responseFormat);
  return {
    model,
    max_tokens: request.maxTokens ?? MAX_TOKENS,
    stream: true,
    thinking: { type: "adaptive", display: "summarized" },
    output_config: { effort: effortOf(request.reasoning), ...(format ? { format } : {}) },
    ...(request.system.length ? { system: request.system } : {}),
    ...(request.tools?.length
      ? {
          tools: [...request.tools]
            .sort((a, b) => a.function.name.localeCompare(b.function.name))
            .map((tool) => ({
              name: tool.function.name,
              description: tool.function.description,
              input_schema: tool.function.parameters as Anthropic.Tool.InputSchema,
              eager_input_streaming: true,
            })),
          tool_choice: { type: request.toolChoice ?? "auto" },
        }
      : {}),
    messages: request.messages,
  };
}

export type FailureReason =
  /** No credit left, or a payment that didn't go through. */
  | "credit"
  /** The month's spending limit set for the workspace, or the maker's own for us. */
  | "spend_limit"
  /** Too many requests for a while. */
  | "busy"
  /** It is down, overloaded, or can't be reached. */
  | "outage"
  /** The key or the model isn't accepted. */
  | "key"
  /** This request wasn't taken: ours to mend, nothing is wrong there. */
  | "request"
  /** The model wouldn't answer this. */
  | "refused"
  /** It ended without an answer. */
  | "empty";

export class NoAnswer extends Error {
  constructor(
    readonly reason: FailureReason,
    message: string,
    readonly detail: { status?: number; requestId?: string; retryAfterMs?: number; /** Something was streamed, so the connection had been made. */ midway?: boolean } = {},
  ) {
    super(message);
    this.name = "NoAnswer";
  }
}

function retryAfterOf(headers: Headers | undefined) {
  const seconds = Number(headers?.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : undefined;
}

/** Why it didn't answer, by the kind of error alone: the wording is for people and changes. */
export function reasonOf(error: unknown): NoAnswer {
  if (error instanceof NoAnswer) return error;
  if (!(error instanceof Anthropic.APIError)) return new NoAnswer("outage", error instanceof Error ? error.message : "The request failed.");
  const detail = { status: error.status, requestId: error.requestID ?? undefined, retryAfterMs: retryAfterOf(error.headers) };
  const as = (reason: FailureReason) => new NoAnswer(reason, `${reason}: ${error.type ?? "no type"}${error.status ? ` (${error.status})` : ""}`, detail);
  if (error.errorCode === "enforced_spend_limit_reached") return as("spend_limit");
  if (error.type === "billing_error" || error.status === 402) return as("credit");
  if (error.type === "authentication_error" || error.type === "permission_error" || error.type === "not_found_error" || error.status === 401 || error.status === 403 || error.status === 404) return as("key");
  if (error.type === "rate_limit_error" || error.status === 429) return as("busy");
  if (error.type === "invalid_request_error" || (error.status !== undefined && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 409)) return as("request");
  return as("outage");
}

type Counted = { input: number; read: number; written: number; output: number; thinking: number };

/** The tokens as the rest of Spectra counts them: a prompt is all of it, also what was read from or put in the cache. */
function usageOf(counted: Counted) {
  return {
    promptTokens: counted.input + counted.read + counted.written,
    cachedTokens: counted.read,
    promptCacheWriteTokens: counted.written,
    completionTokens: counted.output,
    reasoningTokens: counted.thinking,
    totalTokens: counted.input + counted.read + counted.written + counted.output,
  };
}

export type Answer = {
  turn: ModelTurn;
  /** The answer word for word, to be sent back with the next request. */
  content: Block[];
  /** The conversation's length with this answer. */
  tokens: number;
};

/** A fetch that says when bytes come: the SDK keeps the maker's "still here" to itself. */
function watched(onBytes: () => void): typeof fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    if (!response.ok || !response.body) return response;
    const body = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          onBytes();
          controller.enqueue(chunk);
        },
      }),
    );
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}

/** Makes one request and reads its answer. Throws `NoAnswer`, or the signal's reason when the run was stopped. */
export async function askAnthropic(request: AnthropicRequest, on: { client: Anthropic; model: string } | null = access()): Promise<Answer> {
  if (!on) throw new NoAnswer("key", "There is no key.");
  request.signal.throwIfAborted();
  const quiet = new AbortController();
  let heard = Date.now();
  const client = on.client.withOptions({
    fetch: watched(() => {
      if (Date.now() - heard < SILENT_THINKING_MS) request.onAlive?.();
      else quiet.abort();
    }),
  });
  const signal = AbortSignal.any([request.signal, quiet.signal]);
  const counted: Counted = { input: 0, read: 0, written: 0, output: 0, thinking: 0 };
  // In the order they came. A call's arguments are kept as written: only the loop decides whether they are whole.
  const blocks: Array<{ block: Anthropic.ContentBlock; json: string }> = [];
  let written = 0;
  let accepted = false;
  let ended = false;
  let stop: Anthropic.StopReason | null = null;
  let refusal: string | null = null;
  const count = () => {
    if (!accepted) return;
    // A stream that ends early has no final count, yet what was written is paid for.
    if (!ended) counted.output = Math.max(counted.output, Math.ceil(written / 3.5));
    recordProviderUsage(usageOf(counted), { model: COUNTED_AS });
  };
  const take = (usage: { input_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null; output_tokens?: number | null; output_tokens_details?: { thinking_tokens?: number } | null }) => {
    counted.input = usage.input_tokens ?? counted.input;
    counted.read = usage.cache_read_input_tokens ?? counted.read;
    counted.written = usage.cache_creation_input_tokens ?? counted.written;
    counted.output = usage.output_tokens ?? counted.output;
    counted.thinking = usage.output_tokens_details?.thinking_tokens ?? counted.thinking;
  };
  try {
    const stream = await client.messages.create(bodyOf(request, on.model), { signal, timeout: BEGINS_WITHIN_MS, streamIdleTimeout: STREAM_IDLE_MS });
    for await (const event of stream) {
      heard = Date.now();
      if (event.type === "message_start") {
        accepted = true;
        take(event.message.usage);
      } else if (event.type === "content_block_start") {
        blocks[event.index] = { block: { ...event.content_block }, json: "" };
        if (event.content_block.type === "tool_use") request.onToolDraft?.({ id: event.content_block.id, name: event.content_block.name, arguments: "" });
      } else if (event.type === "content_block_delta") {
        const at = blocks[event.index];
        const { delta } = event;
        if (!at) continue;
        if (delta.type === "text_delta" && at.block.type === "text") {
          at.block.text += delta.text;
          written += delta.text.length;
          request.onText?.(delta.text);
        } else if (delta.type === "thinking_delta" && at.block.type === "thinking") {
          at.block.thinking += delta.thinking;
          written += delta.thinking.length;
          request.onReasoning?.(delta.thinking);
        } else if (delta.type === "signature_delta" && at.block.type === "thinking") at.block.signature = delta.signature;
        else if (delta.type === "input_json_delta" && at.block.type === "tool_use") {
          at.json += delta.partial_json;
          written += delta.partial_json.length;
          request.onToolDraft?.({ id: at.block.id, name: at.block.name, arguments: at.json });
        }
      } else if (event.type === "message_delta") {
        take(event.usage);
        stop = event.delta.stop_reason ?? stop;
        refusal = event.delta.stop_details?.category ?? refusal;
      } else if (event.type === "message_stop") ended = true;
    }
    request.signal.throwIfAborted();
    if (!ended) throw new NoAnswer("outage", "The answer broke off.", { midway: accepted });
  } catch (error) {
    count();
    if (request.signal.aborted) throw request.signal.reason ?? error;
    const reason = reasonOf(error);
    throw accepted && !reason.detail.midway ? new NoAnswer(reason.reason, reason.message, { ...reason.detail, midway: true }) : reason;
  }
  count();
  if (stop === "refusal") throw new NoAnswer("refused", `The model declined (${refusal ?? "no category"}).`, { midway: true });
  if (stop === "schema_enforcement_failed") throw new NoAnswer("empty", "The answer didn't fit its form.", { midway: true });
  const whole = blocks.filter(Boolean);
  const text = whole.flatMap(({ block }) => (block.type === "text" ? [block.text] : [])).join("");
  // Calls are only run when the model says it is waiting for them. One cut off at the end is not whole, and never run.
  const calls = whole.flatMap(({ block, json }) => (block.type === "tool_use" ? [{ id: block.id, name: block.name, arguments: json || "{}" }] : []));
  if (calls.length && stop !== "tool_use") throw new NoAnswer("empty", `The answer ended early (${stop ?? "no reason"}).`, { midway: true });
  if (!text.trim() && !calls.length && stop !== "end_turn") throw new NoAnswer("empty", `There were no words (${stop ?? "no reason"}).`, { midway: true });
  const usage = usageOf(counted);
  traceEvent("model.answered", { reads: usage.cachedTokens, keeps: usage.promptCacheWriteTokens, prompt: usage.promptTokens, stop });
  return {
    turn: { text, toolCalls: calls, finishReason: stop ?? undefined, model: COUNTED_AS, provider: "Anthropic", usage },
    content: whole.flatMap(({ block, json }): Block[] => {
      if (block.type === "text") return block.text ? [{ type: "text", text: block.text }] : [];
      if (block.type === "thinking") return [{ type: "thinking", thinking: block.thinking, signature: block.signature }];
      if (block.type === "redacted_thinking") return [{ type: "redacted_thinking", data: block.data }];
      if (block.type === "tool_use") return [{ type: "tool_use", id: block.id, name: block.name, input: argumentsOf(json) }];
      return [];
    }),
    tokens: usage.totalTokens,
  };
}
