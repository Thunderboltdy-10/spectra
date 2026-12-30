import type { RuntimeStatus } from "@/features/spectra/ai/harness/subscription-runtime";
import { mutate } from "../run/harness/io";

/** The same again is written down once in this long, so its age stays right. */
const SAME_FOR_MS = 5 * 60_000;
const MOST_KEPT = 2_000;
const noted = new Map<string, { said: string; at: number }>();

/** Writes down which models each program has and what is left of its plan (convex/aiModels.ts). */
export async function notePrograms(actorClerkId: string, account: string, status: RuntimeStatus, now = Date.now()) {
  for (const maker of ["codex", "claude"] as const) {
    const program = status[maker];
    if (program?.state !== "ready") continue;
    // A number from a while ago isn't what is left now.
    const windows = program.usage?.windows && (program.usageAt ?? now) > now - SAME_FOR_MS ? program.usage.windows : undefined;
    if (!program.models.length && !windows) continue;
    const said = JSON.stringify([program.models, windows]);
    const key = `${account} ${maker}`;
    const last = noted.get(key);
    if (last && last.said === said && now - last.at < SAME_FOR_MS) continue;
    if (noted.size >= MOST_KEPT) noted.clear();
    noted.set(key, { said, at: now });
    await mutate("aiModels:note", { actorClerkId, maker, ...(program.models.length ? { models: program.models } : {}), ...(windows ? { windows, whole: true } : {}) }).catch(() => noted.delete(key));
  }
}
