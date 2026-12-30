import {
  action as generatedAction,
  internalAction as generatedInternalAction,
  internalMutation as generatedInternalMutation,
  internalQuery as generatedInternalQuery,
  mutation as generatedMutation,
  query as generatedQuery,
} from "./_generated/server";
import { toWordedConvexError } from "../shared/convex-error.mjs";
import { refuseLookingOnly } from "../shared/looking-only";
import { withReadOnce } from "./readOnce";
import { withUsageLine } from "./usageLog";

/*
 * Spectra's function builders. Every Convex function is defined with these, not
 * with `./_generated/server` (module-graph.test.ts enforces it).
 *
 * Production Convex redacts the message of any thrown error that is not a
 * `ConvexError`, so a worded `Error("CODE: sentence")` would reach the caller
 * as "Server Error". Each builder converts it at the function boundary (see
 * `shared/convex-error.ts`). Argument and return validation run outside the
 * handler and are unchanged. Internal functions convert too, so a failure keeps
 * its words through an action's `ctx.runQuery`/`runMutation`/`runAction`.
 *
 * Each call also writes one usage line naming who it was for (usageLog.ts).
 *
 * A page that may only look (shared/looking-only.ts) gets no further than here with a
 * mutation or an action. An action that only reads is made with
 * `readingAction`, which lets it through.
 */

type Handler = (ctx: unknown, ...args: unknown[]) => unknown;
type Definition = Handler | { handler: Handler };

function wordedHandler(handler: Handler): Handler {
  return async (ctx, ...args) => {
    try {
      return await handler(ctx, ...args);
    } catch (error) {
      throw toWordedConvexError(error);
    }
  };
}

function worded<Builder>(builder: Builder, wrap: (handler: Handler) => Handler = wordedHandler): Builder {
  const register = builder as unknown as (definition: Definition) => unknown;
  return ((definition: Definition) =>
    register(
      typeof definition === "function"
        ? wrap(definition)
        : { ...definition, handler: wrap(definition.handler) },
    )) as Builder;
}

const changing = (handler: Handler): Handler => async (ctx, ...args) => {
  await refuseLookingOnly(ctx);
  return handler(ctx, ...args);
};

/** Functions with a database read each document once (see readOnce.ts). */
const readingOnce = (visibility: "public" | "internal") => (handler: Handler): Handler =>
  withUsageLine(wordedHandler((ctx, ...args) => handler(withReadOnce(ctx as { db: unknown }), ...args)), visibility);
const acting = (visibility: "public" | "internal") => (handler: Handler): Handler =>
  withUsageLine(wordedHandler(handler), visibility);

export const query = worded(generatedQuery, readingOnce("public"));
export const internalQuery = worded(generatedInternalQuery, readingOnce("internal"));
export const mutation = worded(generatedMutation, (handler) => readingOnce("public")(changing(handler)));
export const internalMutation = worded(generatedInternalMutation, readingOnce("internal"));
export const action = worded(generatedAction, (handler) => acting("public")(changing(handler)));
export const readingAction = worded(generatedAction, acting("public"));
export const internalAction = worded(generatedInternalAction, acting("internal"));
