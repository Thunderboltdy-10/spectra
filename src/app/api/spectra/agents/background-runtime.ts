import type { ModelRequest } from "@/features/spectra/ai/harness/model";
import { orderOf, SPECTRA, spectraMayAnswer } from "@/features/spectra/ai/harness/who-answers";
import { onPlan } from "../../../../../shared/models";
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
  const order = orderOf(prefs?.runtime);
  if (!prefs || !onPlan(order[0]?.maker ?? "spectra")) return undefined;
  const me = await query<unknown & object, { accountId?: unknown } | null>("identity:me", { actorClerkId }).catch(() => null);
  return {
    ...prefs.runtime,
    ...(spectraMayAnswer(prefs.runtime) ? {} : { order: [...order, SPECTRA] }),
    ...(me?.accountId ? { accountId: String(me.accountId) } : {}),
  };
}
