import type { ModelRequest } from "@/features/spectra/ai/harness/model";
import { subscriptionProviderFrom } from "@/features/spectra/ai/harness/subscription-runtime";
import { readRunPreferences } from "../run/harness/environment";
import { query } from "../run/harness/io";

/*
 * Where an agent's background work runs (building it, compiling it, Try it):
 * the person's own AI subscription when they chose one, and Spectra's model
 * whenever that subscription can't be reached, whatever order their runs use.
 * Agent work never stops because a computer is asleep.
 */
export async function agentRuntime(actorClerkId: string): Promise<ModelRequest["runtime"]> {
  const prefs = await readRunPreferences(actorClerkId).catch(() => null);
  if (!prefs || !subscriptionProviderFrom(prefs.runtime.provider)) return undefined;
  const then = prefs.runtime.then.includes("spectra") ? prefs.runtime.then : [...prefs.runtime.then, "spectra" as const];
  const me = await query<unknown & object, { accountId?: unknown } | null>("identity:me", { actorClerkId }).catch(() => null);
  return {
    ...prefs.runtime,
    then,
    ...(me?.accountId ? { accountId: String(me.accountId) } : {}),
  };
}
