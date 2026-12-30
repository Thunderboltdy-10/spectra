"use client";

import { useMemo } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { newerFamilies, SHIPPED_FAMILIES } from "../../../../shared/model-families";
import {
  choiceFor,
  modelFor,
  mostUsed,
  newestOffered,
  offersOf,
  readChatModels,
  readModelSettings,
  spentUntil,
  writeChoice,
  type ChatModels,
  type Choice,
  type KnownModel,
  type ModelRole,
  type PlanMaker,
  type StoredModels,
} from "../../../../shared/models";
import { isPracticeId } from "../data/practice";
import { useAuthedArgs } from "../data/use-authed-args";
import { useSpectraPreferences } from "../settings/preference-store";
import { thinkingLevel, USUAL_LEVELS } from "./thinking-levels";
import { modelsBefore, useAgentRuntime } from "./use-agent-runtime";

type Chosen = Choice | null;
export type ModelPatch = { main?: Chosen; helpers?: "same" | Chosen; simple?: "cheapest" | Chosen };

const text = <Word extends string>(value: Word | Choice) => (typeof value === "string" ? value : writeChoice(value));

/**
 * Who answers here, and everything it can be changed to (shared/models.ts). In
 * a thread it is that thread's own; without one, what Settings says.
 */
export function useModels(threadId?: string) {
  const { preferences, update } = useSpectraPreferences();
  const { status } = useAgentRuntime();
  const ai = preferences.ai;
  const settings = useMemo(() => readModelSettings(ai), [ai]);
  const known = useQuery(api.aiModels.mine, useAuthedArgs({}, "account"));
  const live = useQuery(api.spectraThreads.liveName, useAuthedArgs(threadId && !threadId.startsWith("pending:") && !isPracticeId(threadId) ? { threadId: threadId as Id<"spectraThreads"> } : "skip", "account"));
  const write = useMutation(api.spectraThreads.setModels).withOptimisticUpdate((store, { threadId: id, main, helpers, simple }) => {
    const current = store.getQuery(api.spectraThreads.liveName, { threadId: id });
    if (!current) return;
    const models: ChatModels = { ...current.models };
    for (const [key, value] of Object.entries({ main, helpers, simple }) as Array<[keyof ChatModels, string | null | undefined]>) {
      if (value === null) delete models[key];
      else if (value !== undefined) models[key] = value;
    }
    store.setQuery(api.spectraThreads.liveName, { threadId: id }, { ...current, models });
  });

  const standings = useMemo(() => known?.standings ?? {}, [known]);
  const families = useMemo(() => newerFamilies(SHIPPED_FAMILIES, known?.families), [known]);
  // This computer's own answer first, then what it said last, then what another of the person's computers did.
  const offers = useMemo(() => {
    const before = modelsBefore();
    const kept = offersOf(standings);
    const of = (maker: PlanMaker) => (status?.[maker]?.models.length ? status[maker].models : before[maker]?.length ? before[maker] : kept[maker]) ?? [];
    return { claude: of("claude"), codex: of("codex") };
  }, [standings, status]);
  const thread = live && live._id === threadId ? live : null;
  const chat = useMemo(() => readChatModels(thread), [thread]);

  const choiceOfRole = (role: ModelRole) => choiceFor(role, settings, chat, null, offers, families);
  const modelOf = (choice: Choice): KnownModel | null => modelFor(choice, offers, families);
  const levelsOf = (model: KnownModel | null) => (model?.levels?.length ? model.levels : USUAL_LEVELS);
  const levelOf = (choice: Choice, model = modelOf(choice)) => {
    const levels = levelsOf(model);
    return choice.level && levels.includes(choice.level) ? choice.level : thinkingLevel(ai, choice.maker, model?.id, levels);
  };
  const choice = choiceOfRole("main");
  const model = modelOf(choice);

  return {
    /** Whose helpers can be chosen here: a chat's of its own, or a work's one chat's. Null where nobody helps: before the first message, and in a helper's own chat. */
    here: !thread || thread.helper ? null : thread.workRole === "main" ? ("work" as const) : ("chat" as const),
    /** It is a code project's chat. */
    code: Boolean(thread?.code),
    /** Settings, Models: always whole. */
    settings,
    /** What this thread keeps for itself; a field that isn't there is as in Settings. */
    chat,
    /** What answers here: the choice, the model it means today, and how hard it thinks. */
    choice,
    model,
    level: levelOf(choice, model),
    levels: levelsOf(model),
    helpers: choiceOfRole("helper"),
    simple: choiceOfRole("simple"),
    modelOf,
    levelOf,
    levelsOf,
    /** The newest of each family of a plan, strongest first. Empty until its program has been asked once. */
    offered: (maker: PlanMaker) => newestOffered(maker, offers[maker], families),
    /** Everything its program lists, older versions too. */
    offers,
    families,
    /** The fullest window that counts for a model, and until when it can't answer. */
    used: (of: KnownModel, now: number) => ({ window: mostUsed(of, standings, now), until: spentUntil(of, standings, now) }),
    standings,
    /** For this thread, or in Settings where there is none. Null: back to what Settings says. `now`: also for the answer being written. */
    set: (patch: ModelPatch, now?: true): Promise<unknown> => {
      if (!threadId) {
        void setDefaults(patch);
        return Promise.resolve(null);
      }
      const said = Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, value === null || value === undefined ? value : text(value)]));
      return write({ threadId: threadId as Id<"spectraThreads">, ...said, ...(now ? { now } : {}) }).catch(() => null);
    },
    setDefaults,
  };

  /** Settings, Models. */
  function setDefaults(patch: ModelPatch & { atLimit?: Choice[] }) {
    const models: StoredModels = {
      ...(patch.main ? { main: writeChoice(patch.main) } : {}),
      ...(patch.helpers !== undefined ? { helpers: text(patch.helpers ?? "same") } : {}),
      ...(patch.simple !== undefined ? { simple: text(patch.simple ?? "cheapest") } : {}),
      ...(patch.atLimit ? { atLimit: patch.atLimit.map(writeChoice) } : {}),
    };
    update("ai", { models, ...(patch.main ? { runtimeChosen: true } : {}) });
  }
}
