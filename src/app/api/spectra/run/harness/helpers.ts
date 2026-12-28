import type { HelperRead, HelpersPort } from "@/features/spectra/ai/harness/backend";
import { getSpectraModelId } from "@/features/spectra/ai/model-config";
import type { WorkUnitRead } from "../../../../../../convex/workUnits";
import { mutate, query } from "./io";

/*
 * A work's chat and its helpers on the server (convex/workChats.ts keeps the
 * limits). A helper is an ordinary run in a conversation of Spectra's own: it
 * starts on a worker of its own, so the chat never waits for it, and what it
 * came back with is told to the chat when it ends.
 */

type Helper = HelperRead & { threadId: string; runId?: string; executionId?: string };

/** The work a run's conversation belongs to, as the run needs it. */
export type WorkChat =
  | { role: "main" | "earlier"; work: WorkUnitRead; helpers: Helper[]; earlier: Array<{ threadId: string; title: string }>; older?: boolean; lastMessageAt?: number }
  | { role: "helper"; work: WorkUnitRead; helper: { name: string; task: string; edits: Array<{ id: string; title: string }> } };

export const readWorkChat = (actorClerkId: string, threadId: string | undefined) =>
  threadId ? query<unknown & object, WorkChat | null>("workUnits:chatForRun", { actorClerkId, threadId }).catch(() => null) : Promise.resolve(null);

/** A run nobody sent from a page: a helper's job, or the chat going on once one is back. */
async function startRun(input: { actorClerkId: string; threadId: string; workspaceId?: string; prompt: string; key: string; timeZone: string; fromSpectra?: boolean }) {
  const begun = await mutate<unknown & object, { runId: string; resultCardId: string; executionId: string; created: boolean }>("spectraRuns:beginRun", {
    actorClerkId: input.actorClerkId,
    sourceSurface: "chat",
    userPrompt: input.prompt,
    submissionKey: input.key,
    threadId: input.threadId,
    modelUsed: getSpectraModelId(),
    ...(input.fromSpectra ? { fromSpectra: true } : {}),
  });
  if (!begun.created) return;
  await mutate("spectraRuns:scheduleExecution", {
    runId: begun.runId,
    resultCardId: begun.resultCardId,
    executionId: begun.executionId,
    payload: { mode: "start", prompt: input.prompt, surface: "chat", threadId: input.threadId, ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}), timeZone: input.timeZone, withAttachments: false },
  });
}

/** Helpers need workers of their own; without them a chat does everything itself. */
export const helpersCanRun = () => process.env.SPECTRA_TEST_INLINE_RUNS !== "1" && Boolean(process.env.SPECTRA_APP_URL?.trim());

export function helpersPort(run: { actorClerkId: string; runId: string; executionId: string; threadId: string; workspaceId?: string; timeZone: string }, onAsked: () => void): HelpersPort {
  const { actorClerkId } = run;
  const read = async () => {
    const chat = await readWorkChat(actorClerkId, run.threadId);
    return chat && chat.role !== "helper" ? chat.helpers : [];
  };
  return {
    read,
    ask: async ({ toolCallId, ...job }) => {
      const asked = await mutate<unknown & object, { threadId: string; name: string; task: string; joined: { runId: string; executionId: string } | null }>("workChats:ask", {
        actorClerkId,
        runId: run.runId,
        executionId: run.executionId,
        ...job,
      });
      if (asked.joined) {
        await mutate("spectraHarness:queueSteer", { actorClerkId, ...asked.joined, text: asked.task });
        return { name: asked.name, joined: true };
      }
      try {
        await startRun({ actorClerkId, threadId: asked.threadId, workspaceId: run.workspaceId, prompt: asked.task, key: `helper:${run.executionId}:${toolCallId}`, timeZone: run.timeZone });
      } catch (error) {
        await mutate("workChats:unask", { actorClerkId, threadId: asked.threadId }).catch(() => null);
        throw error;
      }
      onAsked();
      return { name: asked.name, joined: false };
    },
    stop: async (name) => {
      const helper = (await read()).find((each) => each.name.toLocaleLowerCase() === name.toLocaleLowerCase());
      if (!helper) return "missing";
      if (helper.state !== "working" || !helper.runId || !helper.executionId) return "resting";
      await mutate("spectraRuns:stopRun", { actorClerkId, runId: helper.runId, executionId: helper.executionId });
      return "stopped";
    },
  };
}

/** Tells the work's chat its helper is back, and goes on there when something was to follow. */
export async function reportBack(run: { actorClerkId: string; runId: string; executionId: string; timeZone: string }, said: string, failed = false) {
  const { goOn } = await mutate<unknown & object, { goOn: { threadId: string; prompt: string; workspaceId?: string } | null }>("workChats:report", {
    actorClerkId: run.actorClerkId,
    runId: run.runId,
    executionId: run.executionId,
    report: said,
    ...(failed ? { failed: true } : {}),
  });
  if (goOn) await startRun({ actorClerkId: run.actorClerkId, ...goOn, key: `after:${run.executionId}`, timeZone: run.timeZone, fromSpectra: true });
}
