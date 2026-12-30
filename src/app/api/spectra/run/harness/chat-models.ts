import type { ModelsPort } from "@/features/spectra/ai/harness/backend";
import { readThreadSummary } from "./agents";
import { readRunPreferences } from "./environment";
import { mutate, query } from "./io";

/** Which AI answers in a run's own chat, for the AI to see and to change when it is asked to (tools/models.ts). */
export function modelsPort({ actorClerkId, threadId }: { actorClerkId: string; threadId: string }): ModelsPort {
  return {
    read: async () => {
      const [preferences, thread] = await Promise.all([readRunPreferences(actorClerkId), readThreadSummary(actorClerkId, threadId)]);
      return { settings: preferences.models, chat: thread?.models ?? {}, ...preferences.known, thinking: preferences.thinking };
    },
    picks: async () => (await query<unknown & object, Array<{ threadId: string; title: string; main: string }>>("aiModels:picks", { actorClerkId })).filter((pick) => pick.threadId !== threadId),
    set: async (patch, now) => void (await mutate("spectraThreads:setModels", { actorClerkId, threadId, ...patch, ...(now ? { now: true } : {}) })),
  };
}
