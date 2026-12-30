import { AsyncLocalStorage } from "node:async_hooks";
import { ConvexHttpClient, type HttpMutationOptions } from "convex/browser";
import {
  makeFunctionReference,
  type ArgsAndOptions,
  type FunctionReference,
  type OptionalRestArgs,
} from "convex/server";
import { getConvexUrl } from "@/lib/env";
import { getWorkerConvexToken } from "@/lib/convex-worker-context";
import { rethrowWorded } from "../../shared/convex-error.mjs";
import { LOOKING_HEADER, LOOKING_TEMPLATE } from "../../shared/looking-only";
import { ONLY_SERVER, serverMark } from "../../shared/from-server";
import { getFunctionName } from "convex/server";
import { jsonSize, runTraceEnabled, traceSpan } from "@/features/spectra/ai/harness/run-trace";

function traced<T>(kind: string, reference: unknown, args: unknown, call: () => Promise<T>) {
  if (!runTraceEnabled()) return call();
  let name = "unknown";
  try {
    name = getFunctionName(reference as never);
  } catch {
    // Unnamed references still get timed.
  }
  return traceSpan(`convex.${kind}`, { name, argBytes: jsonSize(args) }, call);
}

/* Route code branches on `error.message` ("CODE: sentence"). Production Convex
   redacts that message to "Server Error" and keeps the words only in the
   ConvexError data, so every server-side call puts them back. */
class WordedConvexHttpClient extends ConvexHttpClient {
  override query<Query extends FunctionReference<"query">>(
    query: Query,
    ...args: OptionalRestArgs<Query>
  ) {
    return traced("query", query, args[0], () => super.query(query, ...args)).catch(rethrowWorded);
  }

  override mutation<Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    ...args: ArgsAndOptions<Mutation, HttpMutationOptions>
  ) {
    return traced("mutation", mutation, args[0], () => super.mutation(mutation, ...args)).catch(rethrowWorded);
  }

  override action<Action extends FunctionReference<"action">>(
    action: Action,
    ...args: OptionalRestArgs<Action>
  ) {
    return traced("action", action, args[0], () => super.action(action, ...args)).catch(rethrowWorded);
  }
}

type CachedConvexToken = {
  token: string;
  expiresAt: number;
};

const convexTokenCache = new Map<string, CachedConvexToken>();
const pendingConvexTokens = new Map<string, Promise<string | null>>();

function tokenExpiry(token: string) {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as { exp?: unknown };
    return typeof payload.exp === "number" ? payload.exp * 1_000 : Date.now() + 30_000;
  } catch {
    return Date.now() + 30_000;
  }
}

/** Drop a user's cached tokens once their claims change (an email just verified). */
export function forgetConvexTokens(userId: string) {
  for (const key of convexTokenCache.keys())
    if (key.startsWith(`${userId}:`)) convexTokenCache.delete(key);
}

async function getCachedSessionToken(
  cacheKey: string,
  loader: () => Promise<string | null>,
) {
  const cached = convexTokenCache.get(cacheKey);
  if (cached && cached.expiresAt - 15_000 > Date.now()) return cached.token;

  const pending = pendingConvexTokens.get(cacheKey);
  if (pending) return pending;

  const request = loader()
    .then((token) => {
      if (token) {
        if (convexTokenCache.size >= 500) {
          for (const [key, value] of convexTokenCache) {
            if (value.expiresAt <= Date.now()) convexTokenCache.delete(key);
          }
          if (convexTokenCache.size >= 500) {
            const oldestKey = convexTokenCache.keys().next().value;
            if (oldestKey) convexTokenCache.delete(oldestKey);
          }
        }
        convexTokenCache.set(cacheKey, {
          token,
          expiresAt: tokenExpiry(token),
        });
      }
      return token;
    })
    .finally(() => pendingConvexTokens.delete(cacheKey));
  pendingConvexTokens.set(cacheKey, request);
  return request;
}

async function currentConvexToken() {
  const workerToken = getWorkerConvexToken();
  // Loaded on use: workers and scripts that carry their own token never touch Next's request scope.
  const authState = workerToken ? null : await (await import("@clerk/nextjs/server")).auth();
  // Asked by a page that may only look: the token may do no more. Anyone may send this, since it only takes rights away.
  const looking = !workerToken && (await (await import("next/headers")).headers()).get(LOOKING_HEADER) === "1";
  const audience = authState?.sessionClaims?.aud;
  const usesNativeConvexIntegration =
    audience === "convex" ||
    (Array.isArray(audience) && audience.includes("convex"));
  let token: string | null | undefined = workerToken;
  if (!token) {
    try {
      const cacheKey = `${authState!.userId ?? "anonymous"}:${authState!.sessionId ?? "no-session"}:${looking ? "looking" : usesNativeConvexIntegration ? "native" : "template"}`;
      token = await getCachedSessionToken(cacheKey, () =>
        authState!.getToken(
          looking ? { template: LOOKING_TEMPLATE } : usesNativeConvexIntegration ? undefined : { template: "convex" },
        ),
      );
    } catch (error) {
      if (
        !looking &&
        !usesNativeConvexIntegration &&
        error instanceof Error &&
        error.message.toLowerCase().includes("not found")
      ) {
        throw new Error(
          "AUTH_MISCONFIGURED: Activate Clerk's Convex integration or configure the convex JWT template.",
        );
      }
      throw error;
    }
  }
  if (!token)
    throw new Error(
      "AUTH_CONVEX_TOKEN_MISSING: The authenticated Convex token is unavailable.",
    );
  return token;
}

/** This caller's token whenever a live connection asks for it, also long after the call that opened it. */
export function convexToken(): () => Promise<string | null> {
  const inThisCall = AsyncLocalStorage.snapshot();
  return () => inThisCall(() => currentConvexToken().catch(() => null));
}

async function getConvexClient() {
  return new WordedConvexHttpClient(getConvexUrl(), { logger: false, auth: await currentConvexToken() });
}

export async function storeArtifactContent(artifactId: string, content: unknown) {
  const { persistDurableContent } = await import("./durable-content-server");
  return persistDurableContent(content, artifactId, await getConvexClient());
}

/** Flush the authenticated artifact's acknowledged Yjs log into its canonical
 * projection before a native Office save reads the artifact record. */
export async function checkpointArtifactDurableContent(artifactId: string) {
  const { checkpointDurableContent } = await import("./durable-checkpoint-server");
  return checkpointDurableContent(artifactId, await getConvexClient());
}

function getPublicConvexClient() {
  return new WordedConvexHttpClient(getConvexUrl(), { logger: false });
}

function ref<T extends "query" | "mutation" | "action">(name: string) {
  return makeFunctionReference<T>(name);
}

function authenticatedArgs<TArgs extends object>(args: TArgs) {
  // Identity is always derived from the Clerk JWT installed on this client.
  // Never forward an actor identifier from a route, worker payload, or model
  // operation even while older server-only orchestration is being replaced.
  const trustedArgs = { ...args } as TArgs & { actorClerkId?: unknown };
  delete trustedArgs.actorClerkId;
  return trustedArgs;
}

export async function convexQuery<TArgs extends object, TResult>(
  name: string,
  args: TArgs,
) {
  const fn = ref<"query">(name);
  const client = await getConvexClient();
  const result = await client.query(
    fn,
    authenticatedArgs(args),
  );
  const { hydrateDurableContent } = await import("./durable-content-server");
  return await hydrateDurableContent(result, client) as TResult;
}

export async function convexMutation<TArgs extends object, TResult>(
  name: string,
  args: TArgs,
) {
  const fn = ref<"mutation">(name);
  const client = await getConvexClient();
  const input = authenticatedArgs(args) as Record<string, unknown>;
  if (["changeGroups:commitCurrent", "changeGroups:createNamedCheckpoint", "changeGroups:checkpointBeforeAi"].includes(name) && typeof input.artifactId === "string") {
    const { checkpointDurableContent } = await import("./durable-checkpoint-server");
    await checkpointDurableContent(input.artifactId, client);
  }
  // These fields are immutable projection snapshots. The destination mutation
  // still owns authorization, revision CAS, adoption and all native semantics.
  if (name.startsWith("replicas:") && typeof input.workId === "string") {
    const { persistDurableContent } = await import("./durable-content-server");
    for (const key of ["content", "projectionBaseContent", "baseContent", "projectionContent"])
      if (input[key] !== undefined) input[key] = await persistDurableContent(input[key], input.workId, client);
  }
  const key = ONLY_SERVER.has(name) && process.env.SPECTRA_COLLAB_BRIDGE_KEY?.trim();
  if (key) input.server = await serverMark(key, name);
  return client.mutation(
    fn,
    input,
  ) as Promise<TResult>;
}

export async function convexAction<TArgs extends object, TResult>(
  name: string,
  args: TArgs,
) {
  const fn = ref<"action">(name);
  return (await getConvexClient()).action(
    fn,
    authenticatedArgs(args),
  ) as Promise<TResult>;
}

export async function convexPublicQuery<TArgs extends object, TResult>(
  name: string,
  args: TArgs,
) {
  const fn = ref<"query">(name);
  return getPublicConvexClient().query(fn, args) as Promise<TResult>;
}

export async function convexPublicMutation<TArgs extends object, TResult>(
  name: string,
  args: TArgs,
) {
  const fn = ref<"mutation">(name);
  return getPublicConvexClient().mutation(fn, args) as Promise<TResult>;
}

export async function convexPublicAction<TArgs extends object, TResult>(
  name: string,
  args: TArgs,
) {
  const fn = ref<"action">(name);
  return getPublicConvexClient().action(fn, args) as Promise<TResult>;
}

export async function hydrateContentForWrite(artifactId: string, content: unknown) {
  const { isDurableContentRef } = await import("../../shared/durable-content");
  if (!isDurableContentRef(content)) return content;
  const client = await getConvexClient();
  await client.query(ref<"query">("artifactContent:validateWrite"), {artifactId,content});
  const {hydrateDurableContent} = await import("./durable-content-server");
  return hydrateDurableContent(content,client);
}
