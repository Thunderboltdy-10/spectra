import { getSpectraModelProfile, getSpectraProviderRouting, getSpectraSearchModelId } from "../../ai/model-config";
import { canonicalizeSourceUrl } from "../records";
import { recordProviderUsage } from "../../ai/run-usage";

export type ResearchMode = "quick" | "verified" | "deep";
export type ParallelSearchResult = { title: string; url: string; content: string; publishedAt?: string; authority: "primary" | "secondary" | "unknown" };
export type PurposefulSearch = { purpose: string; query: string };
export type SearchOptions = { maxResults: number; mode?: ResearchMode; signal?: AbortSignal };
export type ParallelSearchCall = (search: PurposefulSearch, options: SearchOptions) => Promise<ParallelSearchResult[]>;

/*
 * What a search costs. Parallel charges per request with ten results included
 * and $0.001 for each one past that, and every character it returns is read by
 * the carrying model as input. So a search asks for the ten included results,
 * each cut near what Spectra shows its model. A quick search uses the engine's
 * fast depth ($0.001), which found sources as strong as its basic depth in
 * testing; deep searches pay for advanced.
 */
export const INCLUDED_RESULTS = 10;
const RESULT_CHARACTERS = 2_000;
const ENGINE_DEPTH: Record<ResearchMode, string> = { quick: "fast", verified: "basic", deep: "advanced" };

/** One search call's own limit. The run's signal only fires on Stop or a lost
 * lease, so a provider that accepts the request and never answers would
 * otherwise hold the run until the route's maxDuration kills it. */
export const PARALLEL_SEARCH_TIMEOUT_MS = 60_000;

function authority(url: string) {
  const hostname = new URL(url).hostname;
  if (/\.(?:gov|edu)$/i.test(hostname) || /(?:who\.int|un\.org|europa\.eu)$/i.test(hostname)) return "primary" as const;
  return "unknown" as const;
}

function rows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))) : [];
}

export async function openRouterParallelSearch(search: PurposefulSearch, options: SearchOptions): Promise<ParallelSearchResult[]> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) throw new Error("PROVIDER_UNAVAILABLE: Web search isn't set up here.");
  const profile = getSpectraModelProfile();
  const deadline = AbortSignal.timeout(PARALLEL_SEARCH_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  try {
    return await parallelSearchRequest(apiKey, profile, search, { ...options, signal });
  } catch (error) {
    // Stop keeps its own reason; only this call's deadline becomes a provider failure.
    if (deadline.aborted && !options.signal?.aborted)
      throw new Error("PROVIDER_UNAVAILABLE: Parallel search did not answer in time.", { cause: error });
    throw error;
  }
}

async function parallelSearchRequest(
  apiKey: string,
  profile: ReturnType<typeof getSpectraModelProfile>,
  search: PurposefulSearch,
  options: SearchOptions & { signal: AbortSignal },
): Promise<ParallelSearchResult[]> {
  // A configured search model carries the call on its own routing; otherwise the
  // primary model does, pinned to its provider as every primary request is.
  const searchModel = getSpectraSearchModelId();
  const results = Math.max(1, Math.min(INCLUDED_RESULTS, options.maxResults));
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000", "X-OpenRouter-Title": "Spectra Parallel Research" },
    body: JSON.stringify({
      model: searchModel || profile.route,
      ...(searchModel ? {} : { provider: getSpectraProviderRouting("primary") }),
      messages: [{ role: "user", content: `Search purpose: ${search.purpose}\nQuery: ${search.query}\nReturn the strongest directly relevant sources. Do not answer beyond the evidence.` }],
      tools: [{
        type: "openrouter:web_search",
        parameters: {
          engine: "parallel",
          mode: ENGINE_DEPTH[options.mode ?? "quick"],
          max_results: results,
          max_total_results: results,
          max_uses: 1,
          max_characters: RESULT_CHARACTERS,
        },
      }],
      max_tool_calls: 1,
      ...(searchModel ? {} : { reasoning: { effort: profile.reasoningProfile, exclude: true } }),
    }),
    signal: options.signal,
  });
  if (!response.ok) throw new Error(`PROVIDER_UNAVAILABLE: Parallel search returned ${response.status}.`);
  const payload = await response.json() as Record<string, unknown>;
  // Research runs a full model call per search; its tokens and the search's own fee count toward the run.
  recordProviderUsage(payload.usage, { model: searchModel || profile.route, billedAsReported: true });
  const message = rows(payload.choices)[0]?.message as Record<string, unknown> | undefined;
  const candidates = [
    ...rows(message?.annotations).flatMap((entry) => {
      const citation = entry.url_citation && typeof entry.url_citation === "object" ? entry.url_citation as Record<string, unknown> : entry;
      return [citation];
    }),
    ...rows(payload.web_results),
  ];
  const seen = new Set<string>();
  return candidates.flatMap((entry) => {
    if (typeof entry.url !== "string") return [];
    let url: string;
    try { url = canonicalizeSourceUrl(entry.url); } catch { return []; }
    if (seen.has(url)) return [];
    seen.add(url);
    return [{
      title: typeof entry.title === "string" ? entry.title.slice(0, 500) : new URL(url).hostname,
      url,
      content: typeof entry.content === "string" ? entry.content.slice(0, 8_000) : typeof entry.snippet === "string" ? entry.snippet.slice(0, 8_000) : "",
      ...(typeof entry.published_at === "string" ? { publishedAt: entry.published_at } : {}),
      authority: authority(url),
    }];
  }).slice(0, options.maxResults);
}

export async function conductParallelResearch(input: { mode: ResearchMode; searches: PurposefulSearch[]; signal?: AbortSignal; search?: ParallelSearchCall }) {
  const maximumCalls = input.mode === "quick" ? 1 : input.mode === "verified" ? 2 : 5;
  const purposeful = input.searches.filter((entry, index, rows) => entry.query.trim().length >= 3 && rows.findIndex((candidate) => candidate.purpose.trim().toLowerCase() === entry.purpose.trim().toLowerCase()) === index).slice(0, maximumCalls);
  const execute = input.search ?? openRouterParallelSearch;
  const byUrl = new Map<string, ParallelSearchResult>();
  let calls = 0;
  for (const search of purposeful) {
    if (input.signal?.aborted) throw input.signal.reason;
    const results = await execute(search, { maxResults: INCLUDED_RESULTS, mode: input.mode, signal: input.signal });
    calls += 1;
    for (const result of results) byUrl.set(canonicalizeSourceUrl(result.url), result);
    const values = [...byUrl.values()];
    const sufficient = input.mode === "quick" ? values.length >= 3 : input.mode === "verified" ? values.length >= 5 && values.some((entry) => entry.authority === "primary") : values.length >= 8 && values.filter((entry) => entry.authority === "primary").length >= 2;
    if (sufficient) break;
  }
  return { mode: input.mode, calls, stoppedEarly: calls < Math.min(maximumCalls, purposeful.length), results: [...byUrl.values()] };
}
