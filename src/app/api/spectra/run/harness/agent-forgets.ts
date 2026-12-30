import { forgetOnComputer, sessionsOn } from "@/features/spectra/ai/harness/session-runtime";
import { mutate, query } from "./io";

/**
 * A deleted thread takes the conversation Codex or Claude kept of it along
 * (convex/agentForgetting.ts). Its computer may have been off then, so this is
 * tried again whenever that computer is spoken to.
 */
export async function forgetDeletedThreads(actorClerkId: string, accountId?: string, forget: typeof forgetOnComputer = forgetOnComputer) {
  if (!sessionsOn()) return 0;
  const rows = await query<unknown & object, Array<{ id: string; threadId: string; computerId: string }>>("agentSessions:forgets", { actorClerkId }).catch(() => []);
  if (!rows.length) return 0;
  const account = accountId ?? (await query<unknown & object, { accountId?: unknown } | null>("identity:me", { actorClerkId }).catch(() => null))?.accountId;
  const done: string[] = [];
  const elsewhere = new Set<string>();
  for (const row of rows) {
    if (elsewhere.has(row.computerId)) continue;
    const at = await forget(account ? String(account) : undefined, row.threadId, row.computerId).catch(() => null);
    // Nobody there: the rest waits as well.
    if (at === null) break;
    if (at === row.computerId) done.push(row.id);
    else elsewhere.add(row.computerId);
  }
  if (done.length) await mutate("agentSessions:forgotten", { actorClerkId, ids: done });
  return done.length;
}
