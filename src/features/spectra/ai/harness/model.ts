import {
  allowSpectraProviderFallbacks,
  assertPrimarySpectraRouting,
  getSpectraDailyModelId,
  getSpectraFallbackModelId,
  getSpectraModelProfile,
  getSpectraProviderRouting,
  getSpectraReasoningProfile,
  type SpectraReasoningProfile,
} from "../model-config";
import {
  ProviderStreamError,
  ProviderStreamStalledError,
  readOpenRouterAgentTurn,
} from "../openrouter-stream";
import { recordProviderUsage } from "../run-usage";
import { backendFor, type Job } from "./backends";
import { estimateTokens } from "./compaction";
import { answerOnce } from "./first-model";
import type { ModelCaller } from "./loop";
import { subscriptionOneShot } from "./subscription-runtime";
import { orderOf, SPECTRA, spectraMayAnswer, type ChosenRuntime } from "./who-answers";
import { onPlan } from "../../../../../shared/models";
import { jsonSize, traceEvent, traceSpan } from "./run-trace";
import {
  ProviderUnavailableError,
  type HarnessContentPart,
  type HarnessMessage,
  type ModelTurn,
  type ProviderToolSpec,
} from "./types";

/*
 * The OpenRouter client for the harness. The model, provider and reasoning
 * level come only from model-config (the environment). Two approved
 * exceptions: the thread title asks for `low` reasoning, and the daily brief
 * asks for `medium` on its own lighter model when SPECTRA_DAILY_MODEL_ID is set
 * (OpenRouter then picks that model's provider).
 */

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const PRIMARY_ATTEMPTS = 3;
const FALLBACK_ATTEMPTS = 2;
/** A provider-health threshold: no meaningful bytes for this long. */
const STREAM_IDLE_TIMEOUT_MS = 90_000;
/** A model may think in silence this long while OpenRouter says it is still working; then it counts as gone. */
export const SILENT_THINKING_MS = 4 * 60_000;

export type ModelRequest = {
  /** The run's own: a side call is answered by whoever the run would start with. */
  runtime?: ChosenRuntime;
  messages: HarnessMessage[];
  tools?: ProviderToolSpec[];
  toolChoice?: "auto" | "none";
  signal: AbortSignal;
  onText?: (delta: string) => void;
  onRetry?: () => void;
  onToolDraft?: (draft: { id: string; name: string; arguments: string }) => void;
  /** The model's reasoning as it streams, for the trace. */
  onReasoning?: (delta: string) => void;
  /** The provider is still working, with nothing to show yet. */
  onAlive?: () => void;
  /** Side calls pass this: titles and notes "none", compaction "low", the daily brief "medium". */
  reasoning?: SpectraReasoningProfile;
  /** "daily" runs on SPECTRA_DAILY_MODEL_ID when it is configured. */
  purpose?: "daily";
  maxTokens?: number;
  responseFormat?: Record<string, unknown>;
  title?: string;
  /** Whose work it is (backends.ts): an answer for somebody runs on the first model, anything else on this one. */
  job?: Job;
  /** Bookkeeping such as a title: the subscription's smallest model. */
  small?: boolean;
  /** Reasoning kept for this tool loop only. See createOpenRouterCaller. */
  reasoningMemory?: ReasoningMemory;
};

/**
 * What the provider reasoned before each tool call, by the first call's id.
 *
 * Providers want their reasoning back while a tool loop continues, or they think
 * it all through again. Much of it is encrypted and only the route that wrote it
 * can read it, so it stays beside the transcript and never in it: it is never
 * checkpointed, never reaches another provider, and never reaches Codex or Claude.
 */
type ReasoningMemory = Map<string, { details: Array<Record<string, unknown>>; route: "primary" | "fallback" }>;

/** A request as OpenRouter takes it: what was only for an AI that opens files itself is left out. */
function plainParts(messages: HarnessMessage[]): HarnessMessage[] {
  return messages.map((message) =>
    message.role !== "user" || typeof message.content === "string" || !message.content.some((part) => part.type !== "text")
      ? message
      : {
          ...message,
          content: message.content.flatMap((part): HarnessContentPart[] =>
            part.type === "file" ? (part.also ? [] : [{ type: part.type, file: part.file }]) : part.type === "image_url" ? [{ type: part.type, image_url: part.image_url }] : [part],
          ),
        },
  );
}

/**
 * The transcript for one route, with the reasoning only that route can read.
 * It stays with its call for the whole run, also once a message arrives in the
 * middle: taking it out again would change the start of the request, and the
 * provider would have to read everything after it anew at the full price.
 */
function messagesForRoute(messages: HarnessMessage[], memory: ReasoningMemory | undefined, route: "primary" | "fallback") {
  if (!memory?.size) return messages;
  return messages.map((message) => {
    if (message.role !== "assistant") return message;
    const first = message.tool_calls?.[0]?.id;
    const kept = first ? memory.get(first) : undefined;
    return kept && kept.route === route ? { ...message, reasoning_details: kept.details } : message;
  });
}

/*
 * Prompt caching. The provider keeps the start of a request for half an hour
 * and charges a tenth for it when a later request starts the same way. Within
 * a run it finds that by itself. Between runs it only looks where a request is
 * marked, so the agent's requests mark two places: the end of the instructions
 * (shared by everyone) and the last two messages of the conversation so far
 * (the newer one for the next run, the older one to find what the last run
 * left). Four marks at most, the provider's own at the end included.
 * https://openrouter.ai/docs/guides/best-practices/prompt-caching
 * https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html
 */

/** The models that take these marks: GPT-5.6 and later. */
const TAKES_CACHE_MARKS = /^openai\/gpt-(?:5\.(?:[6-9]|\d{2,})|[6-9]|[1-9]\d)(?![\d])/i;
const CACHE_MARK = { prompt_cache_breakpoint: { mode: "explicit" } } as const;
const MARKED_HISTORY_MESSAGES = 2;

/** Routes that refused a marked request in this process; they get plain ones. */
const refusesCacheMarks = new Set<string>();
export const forgetRefusedCacheMarks = () => refusesCacheMarks.clear();

function marked(message: HarnessMessage) {
  if (typeof message.content === "string")
    return message.content ? { ...message, content: [{ type: "text", text: message.content, ...CACHE_MARK }] } : message;
  const last = message.content.findLastIndex((part) => part.type === "text" && part.text);
  return last < 0 ? message : { ...message, content: message.content.map((part, index) => (index === last ? { ...part, ...CACHE_MARK } : part)) };
}

/** The transcript with its marks. The conversation so far is what stands before the environment message. */
function withCacheMarks(messages: HarnessMessage[]) {
  const environment = messages.findLastIndex((message) => message.role === "system");
  const history = messages.flatMap((message, index) => (message.role === "user" && index < environment ? [index] : []));
  const at = new Set([...(messages[0]?.role === "system" ? [0] : []), ...history.slice(-MARKED_HISTORY_MESSAGES)]);
  return messages.map((message, index) => (at.has(index) ? marked(message) : message));
}

/** Other makers' models take instructions only at the start, so the environment joins them there. */
function systemFirst(messages: HarnessMessage[]): HarnessMessage[] {
  const system = messages.filter((message) => message.role === "system");
  if (system.length < 2) return messages;
  return [
    { role: "system", content: system.map((message) => message.content).join("\n\n") },
    ...messages.filter((message) => message.role !== "system"),
  ];
}

class RetryableProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "RetryableProviderError";
  }
}

function apiKey() {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key)
    throw new ProviderUnavailableError("Spectra AI isn't set up here.");
  return key;
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** The model a request runs on, on each route. */
function modelFor(request: ModelRequest, route: "primary" | "fallback") {
  const daily = request.purpose === "daily" && route === "primary" ? getSpectraDailyModelId() : "";
  return daily || (route === "fallback" ? getSpectraFallbackModelId() : getSpectraModelProfile().route);
}

/** Only the agent's own turns are marked: a title or a summary is never sent twice. */
function sendsCacheMarks(request: ModelRequest, route: "primary" | "fallback") {
  const model = modelFor(request, route);
  return Boolean(request.tools?.length) && TAKES_CACHE_MARKS.test(model) && !refusesCacheMarks.has(`${route}|${model}`);
}

/**
 * A stream that ends early (Stop, a stall, an error) brings no usage, yet the
 * provider charges for it: the whole prompt, and what it had written.
 */
function recordUnfinishedCall(request: ModelRequest, model: string, writtenChars: number) {
  recordProviderUsage(
    {
      promptTokens: estimateTokens(request.messages) + Math.ceil(jsonSize(request.tools ?? []) / 4.5),
      completionTokens: Math.ceil(writtenChars / 3.5),
    },
    { model },
  );
}

async function attempt(
  request: ModelRequest,
  route: "primary" | "fallback",
  marks: boolean,
): Promise<ModelTurn> {
  const model = modelFor(request, route);
  const daily = request.purpose === "daily" && route === "primary" && Boolean(getSpectraDailyModelId());
  const provider = daily ? undefined : getSpectraProviderRouting(route);
  if (provider && route === "primary") assertPrimarySpectraRouting(provider);
  const transcript = messagesForRoute(plainParts(request.messages), request.reasoningMemory, route);
  const body: Record<string, unknown> = {
    model,
    reasoning: {
      effort: request.reasoning ?? getSpectraReasoningProfile(),
      exclude: !request.onReasoning,
    },
    stream: true,
    stream_options: { include_usage: true },
    // OpenRouter's own cost per call, kept beside Spectra's price as a check (06).
    usage: { include: true },
    ...(provider ? { provider } : {}),
    messages: marks ? withCacheMarks(transcript) : /^openai\//i.test(model) ? transcript : systemFirst(transcript),
    ...(request.tools?.length
      ? { tools: request.tools, tool_choice: request.toolChoice ?? "auto" }
      : {}),
    ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
    ...(request.responseFormat ? { response_format: request.responseFormat } : {}),
  };
  let response: Response;
  try {
    response = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey()}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
        "X-OpenRouter-Title": request.title ?? "Spectra",
      },
      body: JSON.stringify(body),
      signal: request.signal,
    });
  } catch (error) {
    if (request.signal.aborted) throw error;
    throw new RetryableProviderError(
      error instanceof Error ? error.message : "The model request failed.",
    );
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const message = `The model request failed (${response.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`;
    // 4xx other than rate limits and timeouts are request problems; another
    // attempt on the same route cannot fix them, the fallback route might.
    throw new RetryableProviderError(message, response.status);
  }
  let lastData = Date.now();
  // What the model had written if the stream ends early.
  let written = 0;
  const drafts = new Map<string, number>();
  try {
    const turn = await readOpenRouterAgentTurn(
      response,
      (delta) => {
        written += delta.length;
        request.onText?.(delta);
      },
      (delta) => {
        written += delta.length;
        request.onReasoning?.(delta);
      },
      (draft) => {
        drafts.set(draft.id, draft.arguments.length);
        request.onToolDraft?.(draft);
      },
      STREAM_IDLE_TIMEOUT_MS,
      undefined,
      // OpenRouter's "still processing" comments count for a while, not forever.
      (comment) => {
        if (!comment) lastData = Date.now();
        if (Date.now() - lastData < SILENT_THINKING_MS) request.onAlive?.();
      },
    );
    const firstCall = turn.toolCalls[0];
    if (request.reasoningMemory && firstCall?.id && turn.reasoningDetails?.length)
      request.reasoningMemory.set(firstCall.id, { details: turn.reasoningDetails, route });
    return {
      text: turn.text,
      toolCalls: turn.toolCalls.map((call, index) => ({
        id: call.id || `call_${index + 1}`,
        name: call.name,
        arguments: call.arguments || "{}",
      })),
      finishReason: turn.finishReason,
      model: turn.model,
      provider: turn.provider,
      usage: turn.usage,
    };
  } catch (error) {
    for (const length of drafts.values()) written += length;
    if ((request.signal.aborted || written) && !(error instanceof ProviderStreamError && error.metered))
      recordUnfinishedCall(request, model, written);
    if (request.signal.aborted) throw error;
    if (error instanceof ProviderStreamStalledError)
      throw new RetryableProviderError(error.message);
    throw new RetryableProviderError(
      error instanceof Error ? error.message : "The model stream failed.",
    );
  }
}

function retryableOnSameRoute(error: unknown) {
  if (!(error instanceof RetryableProviderError)) return false;
  const status = error.status;
  return status === undefined || status === 408 || status === 429 || status >= 500;
}

/** One model turn with retries and the configured recovery route. */
export async function callSpectraModel(request: ModelRequest): Promise<ModelTurn> {
  // Foreground bookkeeping follows the run's choice. Scheduled calls have no
  // computer to depend on and keep their configured OpenRouter route.
  const { runtime } = request;
  const who = request.tools?.length || request.purpose === "daily" ? SPECTRA : orderOf(runtime)[0];
  if (!who) throw new ProviderUnavailableError("Nobody is left to answer just now.");
  const subscription = onPlan(who.maker) ? who.maker : null;
  return traceSpan(
    "model.side_call",
    {
      title: request.title ?? "main",
      purpose: request.purpose,
      reasoning: request.reasoning ?? "default",
      promptChars: jsonSize(request.messages),
      route: subscription ?? backendFor(request.job ?? "small"),
    },
    () =>
      subscription
        ? subscriptionOneShot(subscription, {
            accountId: runtime?.accountId,
            model: (request.small && runtime?.small?.[subscription]) || who.model,
            messages: request.messages,
            signal: request.signal,
            onText: request.onText,
            onReasoning: request.onReasoning,
            reasoning: request.reasoning ?? runtime?.reasoning,
            responseFormat: request.responseFormat,
            title: request.title,
            purpose: request.purpose,
          }).catch((error: unknown) => {
            // The run itself moves to Spectra's model when the subscription can't be
            // reached; its side calls (the thread's name, notes) follow, or they
            // would fail silently and leave every thread unnamed.
            if (
              error instanceof ProviderUnavailableError &&
              !request.signal.aborted &&
              spectraMayAnswer(runtime)
            )
              return spectraAnswers(request);
            throw error;
          })
        : spectraAnswers(request),
  );
}

/** Spectra AI itself: its first model for what somebody reads as its answer, today's OpenRouter model for the rest and when that one can't. */
async function spectraAnswers(request: ModelRequest) {
  const first = backendFor(request.job ?? "small") === "anthropic" ? await answerOnce(request) : null;
  return first ?? callOpenRouter(request);
}

async function callOpenRouter(request: ModelRequest): Promise<ModelTurn> {
  let lastError: unknown;
  let streamed = false;
  const tracked: ModelRequest = {
    ...request,
    onText: (delta) => {
      streamed = true;
      request.onText?.(delta);
    },
  };
  const routes: Array<["primary" | "fallback", number]> = [
    ["primary", PRIMARY_ATTEMPTS],
    ...(allowSpectraProviderFallbacks()
      ? ([["fallback", FALLBACK_ATTEMPTS]] as Array<["fallback", number]>)
      : []),
  ];
  for (const [route, attempts] of routes) {
    const marking = sendsCacheMarks(request, route);
    let marks = marking;
    for (let index = 0; index < attempts; index += 1) {
      if (request.signal.aborted) throw request.signal.reason;
      if (streamed) {
        streamed = false;
        request.onRetry?.();
      }
      try {
        const turn = await attempt(tracked, route, marks);
        // It went through once the marks were gone, so they were the reason.
        if (marking && !marks) refusesCacheMarks.add(`${route}|${modelFor(request, route)}`);
        return turn;
      } catch (error) {
        if (request.signal.aborted) throw error;
        if (error instanceof ProviderUnavailableError) throw error;
        lastError = error;
        // Reasoning a provider will not take back must never fail the run.
        const refused = error instanceof RetryableProviderError && error.status === 400;
        if (refused && request.reasoningMemory?.size && !(marks && /cache|breakpoint/i.test(error.message))) {
          traceEvent("model.reasoning_refused", { message: error.message.slice(0, 200) });
          request.reasoningMemory.clear();
          index -= 1;
          continue;
        }
        // Nor may a cache mark: the same request goes again without them.
        if (refused && marks) {
          traceEvent("model.cache_marks_refused", { message: error.message.slice(0, 200) });
          marks = false;
          index -= 1;
          continue;
        }
        if (!retryableOnSameRoute(error)) break;
        await delay(Math.min(4_000, 500 * 2 ** index), request.signal);
      }
    }
  }
  if (streamed) request.onRetry?.();
  throw new ProviderUnavailableError(
    "Spectra could not reach the AI model after several tries.",
    lastError,
  );
}

/** One run's caller. It remembers the provider's reasoning while its tool loop lasts. */
export function createOpenRouterCaller(reasoning?: SpectraReasoningProfile): ModelCaller {
  const reasoningMemory: ReasoningMemory = new Map();
  return (input) =>
    callSpectraModel({
      messages: input.messages,
      tools: input.tools,
      toolChoice: input.toolChoice,
      signal: input.signal,
      onText: input.onText,
      onRetry: input.onRetry,
      onToolDraft: input.onToolDraft,
      onReasoning: input.onReasoning,
      onAlive: input.onAlive,
      reasoning,
      reasoningMemory,
    });
}

export const openRouterModelCaller: ModelCaller = (input) => createOpenRouterCaller()(input);

let contextWindowCache: { model: string; tokens: number } | null = null;

/** The configured model's context window, read from OpenRouter's model list once per process. */
export async function spectraModelContextWindow(signal?: AbortSignal): Promise<number> {
  const model = getSpectraModelProfile().route;
  if (contextWindowCache?.model === model) return contextWindowCache.tokens;
  try {
    // A run waits for this: a list that never comes must not hold it.
    const response = await fetch("https://openrouter.ai/api/v1/models", { signal: signal ?? AbortSignal.timeout(5_000) });
    const payload = (await response.json()) as { data?: Array<{ id?: string; context_length?: number }> };
    const found = payload.data?.find((entry) => entry.id === model)?.context_length;
    if (typeof found === "number" && found > 8_000) {
      contextWindowCache = { model, tokens: found };
      return found;
    }
  } catch {
    // Fall through to a conservative window.
  }
  return 128_000;
}
