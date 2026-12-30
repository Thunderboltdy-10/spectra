"use client";

import { useMemo } from "react";
import { useNow } from "@/hooks/use-now";
import { onPlan } from "../../../../shared/models";
import { answererOf, type Answerer } from "../../../../shared/model-switch";
import { useProgramsAway } from "./programs-away";
import { useModels } from "./use-models";

/**
 * Who answers this chat's next message, for the line that says a change was
 * made. Null while that isn't sure: the chat has no choice of its own yet, or
 * the one chosen is used up or away and another stands in for it.
 */
export function useNextAnswerer(threadId: string | undefined): Answerer | null {
  const { chat, model, level, used } = useModels(threadId);
  const away = Boolean(useProgramsAway());
  const now = useNow();
  const known = threadId && chat.main && model && !(away && onPlan(model.maker)) && !used(model, now).until ? model : null;
  const by = known && answererOf(known, level);
  const said = by && JSON.stringify(by);
  return useMemo(() => (said ? (JSON.parse(said) as Answerer) : null), [said]);
}
