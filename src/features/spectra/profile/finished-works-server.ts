import "server-only";
import { callSpectraModel } from "../ai/harness/model";
import { countedSideWork, mayUseAi } from "../ai/side-usage";
import { convexMutation } from "@/lib/convex-server";
import { finishedWorksPrompt, readFinishedWorks, type FinishedWork } from "../../../../shared/finished-works";

/** Finished works told in one go: one small call, whatever their number. */
const TOGETHER = 4;

/**
 * Writes what was done in the next few finished works that have nothing
 * written yet, as the person (convex/finishedWorks.ts). Says how many it wrote.
 */
export async function tellFinishedWorks({ signal }: { signal: AbortSignal }): Promise<number> {
  if (!(await mayUseAi())) return 0;
  const works = await convexMutation<object, FinishedWork[]>("finishedWorks:claim", { most: TOGETHER });
  if (!works.length) return 0;
  const turn = await countedSideWork(() =>
    callSpectraModel({ messages: finishedWorksPrompt(works), reasoning: "low", purpose: "daily", maxTokens: 2_000, responseFormat: { type: "json_object" }, signal, title: "Spectra sums up finished works" }),
  );
  const told = readFinishedWorks(turn.text, works);
  if (!told.length) return 0;
  return (await convexMutation<object, { kept: number }>("finishedWorks:tell", { works: told })).kept;
}
