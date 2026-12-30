"use client";

import { PLAN_MAKERS, type PlanMaker } from "../../../../shared/models";
import { useAgentRuntime } from "./use-agent-runtime";
import { useModels } from "./use-models";

/** `useModels`, with the plans whose models can be chosen: one signed out here is only offered again once it is back. */
export function useModelsHere(threadId?: string) {
  const models = useModels(threadId);
  const { status } = useAgentRuntime();
  const connected: PlanMaker[] = PLAN_MAKERS.filter((maker) => {
    const state = status?.[maker]?.state;
    return state !== "signed-out" && state !== "not-installed" && models.offered(maker).length > 0;
  });
  return { ...models, connected };
}
export type ModelsHere = ReturnType<typeof useModelsHere>;
