"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/icons";
import { SearchField } from "@/components/ui/search-field";
import { Segmented } from "@/components/ui/segmented";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";
import { DEVICES_HREF } from "../bridge/client";
import { useSpectraPreferences } from "../settings/preference-store";
import { usePhone } from "../shell/phone";
import { choiceOf, familyOf, MAKER_NAME, onPlan, usualOf, type KnownModel, type Maker } from "../../../../shared/models";
import { API_KEY_LINE, ProviderSetup, useSubscriptionUsage } from "./provider-setup";
import { RuntimeLogo } from "./runtime-logo";
import { offeredLevels, thinkingKey, thinkingLabel } from "./thinking-levels";
import { searchModels } from "./model-search";
import { ModelSetup, ModelSetupList, SETUP_ROW, type SetupRow } from "./model-setup";
import { untilWords } from "./move-line";
import { planBars, PlanLeft } from "./plan-left";
import { useProgramsAway } from "./programs-away";
import { moveThrough, panelRow } from "./panel-list";
import { useModels } from "./use-models";
import { useAgentRuntime, type AgentModel } from "./use-agent-runtime";

/*
 * Choosing who answers (ISLAND.md, "The menu"), small enough to stand on the
 * island: the makers by their marks with a gear under them, one search over all
 * of them, the models of the one looked at, how hard it thinks as one row, and
 * what is left of the plan as two bars. The gear turns the same place to who
 * helps and what new chats begin with (model-setup.tsx).
 */

const RUNTIMES: readonly Maker[] = ["codex", "claude", "spectra"];
const NAME = MAKER_NAME;

const itemOf = (model: KnownModel): AgentModel => ({ id: model.id ?? "", label: model.name, ...(model.levels ? { levels: model.levels } : {}) });

/** A model of a list, and until when it can't answer if it is used up. */
type ListedModel = AgentModel & { until?: number; pinned?: true };

/** Who answers here now, what it can be changed to, and how to change it. In a thread it is that thread's own. */
export function useModelChoice(threadId?: string) {
  const { preferences, update } = useSpectraPreferences();
  const { status, checking, recheck } = useAgentRuntime();
  const all = useModels(threadId);
  const onCodePage = usePathname()?.startsWith("/code") ?? false;
  // Code is worth a longer wait: its chats offer one level more.
  const code = threadId ? all.code : onCodePage;
  const unavailable = useProgramsAway();
  const ai = preferences.ai;
  // With the computer away Spectra's own model answers, so that is what is said. The choice holds, and is back when it is.
  const standingIn = onPlan(all.choice.maker) && Boolean(unavailable);
  const provider: Maker = standingIn ? "spectra" : all.choice.maker;
  const now = useNow();
  const listed = (model: KnownModel): ListedModel => {
    // Before the first look at the clock nothing is said to be used up.
    const until = now ? all.used(model, now).until : null;
    return { ...itemOf(model), ...(model.pinned ? { pinned: true as const } : {}), ...(until ? { until } : {}) };
  };
  const models = (of: Maker): ListedModel[] => {
    if (!onPlan(of)) return [];
    const newest = all.offered(of);
    // An older version the person named stands above them for as long as it is the one.
    const own = all.choice.maker === of && all.choice.model ? all.model : null;
    return [...(own && !newest.some((model) => model.id === own.id) ? [listed(own)] : []), ...newest.map((model) => ({ ...listed(model), ...(model.recommended ? { recommended: true } : {}) }))];
  };
  const choice = (of: Maker) => (of === all.choice.maker ? all.choice : usualOf(of, all.settings));
  const known = (of: Maker) => all.modelOf(choice(of));
  const model = (of: Maker) => {
    const found = onPlan(of) ? known(of) : null;
    return found ? itemOf(found) : undefined;
  };
  const ready = (of: Maker) => !onPlan(of) || (!unavailable && (status ? status[of].state === "ready" : models(of).length > 0));
  // In a thread the level is that thread's; otherwise it is kept for the model, wherever it answers.
  const think = (of: Maker, next: string, id = model(of)?.id) => {
    if (threadId) return void all.set({ main: { ...(id === model(of)?.id ? choice(of) : choiceOf(of, id, all.offers, all.families)), level: next } });
    update("ai", { thinkingFor: { ...ai.thinkingFor, [thinkingKey(of, id)]: next } });
  };
  return {
    status,
    ready,
    search: (words: string) => searchModels(words, { offers: all.offers, families: all.families, ready, modelOf: (maker, id) => all.modelOf({ maker, model: id }), code, now: provider }),
    checking,
    recheck,
    unavailable,
    provider,
    standingIn,
    models,
    model,
    levels: (of: Maker) => offeredLevels(all.levelsOf(known(of)), all.levelOf(choice(of)), code),
    level: (of: Maker) => all.levelOf(choice(of)),
    label: standingIn ? `${MAKER_NAME.spectra} for now` : (all.modelOf(choice(provider))?.name ?? MAKER_NAME[provider]),
    /** `level`: asked for together with it. */
    choose: (of: Maker, id?: string, level?: string) => {
      if (level && threadId) return think(of, level, id);
      void all.set({ main: choiceOf(of, id, all.offers, all.families) });
      if (level) think(of, level, id);
    },
    think,
  };
}

function Tick({ on }: { on: boolean }) {
  return <span className="grid size-4 shrink-0 place-items-center">{on ? <Icon name="check" size={14} /> : null}</span>;
}

type Place = { at: "models" } | { at: "setup"; from?: SetupRow } | { at: SetupRow };

export function ModelPanel({
  threadId,
  onBack,
  back,
}: {
  threadId?: string;
  /** Where it stands in another menu: the way back to it. */
  onBack?: () => void;
  /** Goes back one step inside the panel, and says whether there was one: Escape asks it first. */
  back: RefObject<(() => boolean) | null>;
}) {
  const choice = useModelChoice(threadId);
  const { usage } = useSubscriptionUsage();
  const phone = usePhone();
  // The one that answers, until another is looked at.
  const [turnedTo, setLooking] = useState<Maker | null>(null);
  const looking = turnedTo ?? choice.provider;
  const [place, setPlace] = useState<Place>({ at: "models" });
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { recheck } = choice;
  const nothingFound = choice.status !== null && choice.status.codex.state !== "ready" && choice.status.claude.state !== "ready";
  useEffect(() => {
    // Someone who just installed one of them sees it here without reloading.
    if (nothingFound) void recheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as it opens.
  }, []);
  // What is typed is searched at once. On a phone that would bring the keyboard up over the list.
  const searching = place.at === "models";
  useEffect(() => {
    if (searching && !phone) searchRef.current?.focus();
  }, [phone, searching]);
  const step = () => {
    if (place.at === "setup") setPlace({ at: "models" });
    else if (place.at !== "models") setPlace({ at: "setup", from: place.at });
    else if (query) setQuery("");
    else return false;
    return true;
  };
  useEffect(() => {
    back.current = step;
    return () => void (back.current = null);
  });

  const entry = looking === "spectra" ? undefined : choice.status?.[looking];
  const ready = choice.ready(looking);
  const answers = looking === choice.provider;
  const picked = choice.model(looking)?.id;
  const level = choice.level(looking);
  const levels = choice.levels(looking);
  const now = useNow();
  const found = query.trim() ? choice.search(query) : null;
  const bars = onPlan(looking) && !entry?.apiKey ? planBars(usage(looking), picked ? familyOf(looking, picked) : undefined) : [];
  const turnTo = (maker: Maker) => {
    setLooking(maker);
    setQuery("");
    setPlace({ at: "models" });
  };
  const radios = () => [...(listRef.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];

  return (
    <div data-model-panel className="model-panel">
      <div className="model-panel-rail">
        {onBack ? (
          <button type="button" data-island-back aria-label="Back to the menu" title="Back" onClick={() => step() || onBack()} className="model-panel-maker model-panel-back">
            <Icon name="chevronLeft" size={16} />
          </button>
        ) : null}
        <div role="tablist" aria-label="Who answers" aria-orientation={phone ? "horizontal" : "vertical"} onKeyDown={moveThrough} className="model-panel-makers">
          {RUNTIMES.map((provider) => (
            <button
              key={provider}
              type="button"
              role="tab"
              aria-selected={searching && looking === provider}
              aria-label={NAME[provider]}
              title={NAME[provider]}
              tabIndex={looking === provider ? 0 : -1}
              data-answers={choice.provider === provider || undefined}
              onClick={() => turnTo(provider)}
              className="model-panel-maker"
            >
              <RuntimeLogo provider={provider} size={16} />
            </button>
          ))}
        </div>
        <button type="button" aria-label="Helpers and defaults" title="Helpers and defaults" aria-pressed={!searching} onClick={() => setPlace(searching ? { at: "setup" } : { at: "models" })} className="model-panel-maker model-panel-gear">
          <Icon name="settings" size={16} />
        </button>
      </div>
      {!searching ? (
        <div className="model-panel-body">
          <div className="model-panel-models model-panel-models--setup">
            {place.at === "setup" ? (
              <ModelSetup threadId={threadId} from={place.from} onOpen={(row) => setPlace({ at: row })} />
            ) : (
              <>
                <button type="button" onClick={step} className="island-menu-back">
                  <Icon name="chevronLeft" size={14} />
                  {SETUP_ROW[place.at as SetupRow]}
                </button>
                <ModelSetupList threadId={threadId} row={place.at as SetupRow} onDone={step} />
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="model-panel-body">
          <SearchField
            ref={searchRef}
            value={query}
            onChange={setQuery}
            label="Search models"
            className="h-8 px-2.5"
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "Enter") return;
              event.preventDefault();
              const all = radios();
              const first = (found ? null : all.find((radio) => radio.getAttribute("aria-checked") === "true")) ?? all[0];
              if (event.key === "ArrowDown") first?.focus();
              else if (found) first?.click();
            }}
          />
          <div ref={listRef} className="model-panel-models" role="tabpanel" aria-label={found ? "Models found" : NAME[looking]}>
            {found ? (
              <div role="radiogroup" aria-label="Models found" onKeyDown={moveThrough} className="grid">
                {found.map((item) => {
                  const on = !item.connect && item.maker === choice.provider && (item.id ?? "") === (choice.model(item.maker)?.id ?? "") && (!item.level || item.level === choice.level(item.maker));
                  return (
                    <button
                      key={`${item.maker}:${item.id ?? item.name}`}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => {
                        if (!item.connect) choice.choose(item.maker, item.id, item.level);
                        turnTo(item.maker);
                        if (!phone) searchRef.current?.focus();
                      }}
                      className={panelRow}
                    >
                      <RuntimeLogo provider={item.maker} size={14} className="shrink-0" />
                      <span className="min-w-0 truncate">{item.connect ? `Connect ${item.name}` : item.name}</span>
                      <span className="min-w-0 flex-1 truncate text-micro text-[var(--text-tertiary)]">{item.level ? thinkingLabel(item.level) : item.older ? "Only this version" : ""}</span>
                      <Tick on={on} />
                    </button>
                  );
                })}
                {found.length ? null : <p className="px-2.5 py-2 text-micro text-[var(--text-tertiary)]">No model like that</p>}
              </div>
            ) : ready ? (
              <>
                <div role="radiogroup" aria-label={`${NAME[looking]} models`} onKeyDown={moveThrough} className="grid">
                  {looking === "spectra" ? (
                    <button type="button" role="radio" aria-checked={answers} onClick={() => choice.choose("spectra")} className={panelRow}>
                      <span className="min-w-0 flex-1 truncate">{NAME.spectra}</span>
                      <Tick on={answers} />
                    </button>
                  ) : (
                    choice.models(looking).map((item) => {
                      const on = answers && item.id === picked;
                      return (
                        <button key={item.id} type="button" role="radio" aria-checked={on} onClick={() => choice.choose(looking, item.id)} className={panelRow}>
                          <span className="min-w-0 shrink-0 truncate">{item.label}</span>
                          <span className="min-w-0 flex-1 truncate text-micro text-[var(--text-tertiary)]">{item.until ? `Used up until ${untilWords(item.until, now)}` : item.pinned ? "Only this version" : item.recommended ? "Suggested" : ""}</span>
                          <Tick on={on} />
                        </button>
                      );
                    })
                  )}
                </div>
                {looking === "spectra" ? <p className="px-2.5 pt-1 text-micro leading-[18px] text-[var(--text-tertiary)]">{choice.standingIn ? choice.unavailable : "Part of Spectra. Works on every device."}</p> : null}
              </>
            ) : (
              <div className="px-2.5 py-1">
                {choice.unavailable ? (
                  <p className="text-caption leading-5 text-[var(--text-secondary)]">
                    {choice.unavailable}{" "}
                    <Link href={DEVICES_HREF} className="whitespace-nowrap text-[var(--brand-ink)] hover:underline">
                      Go to Computers
                    </Link>
                  </p>
                ) : !entry || (choice.checking && entry.state !== "signed-out") ? (
                  <p className="text-caption text-[var(--text-secondary)]">Checking this computer…</p>
                ) : entry.state === "error" ? (
                  <p className="text-caption text-[var(--text-secondary)]">{NAME[looking]} didn&apos;t answer. Try again in a moment.</p>
                ) : (
                  <ProviderSetup provider={looking as "codex" | "claude"} entry={entry} />
                )}
              </div>
            )}
          </div>
          {ready && !found ? (
            <div className="model-panel-foot">
              <div className="model-panel-thinking">
                <span className="text-micro text-[var(--text-tertiary)]">Thinking</span>
                <Segmented label="Thinking" size="compact" value={level} onChange={(next) => choice.think(looking, next)} options={levels.map((value) => ({ value, label: thinkingLabel(value) }))} />
              </div>
              {bars.length ? <PlanLeft bars={bars} now={now} /> : looking !== "spectra" ? <p className="px-2.5 text-micro text-[var(--text-tertiary)]">{entry?.apiKey ? API_KEY_LINE : "Uses your plan"}</p> : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Before a new thread's first message: whose bill it goes on, when that isn't the plan's. */
export function ApiKeyNote() {
  const { status, provider } = useModelChoice();
  if (provider === "spectra" || !status?.[provider]?.apiKey) return null;
  return <p className="px-4 pb-2 text-micro text-[var(--text-tertiary)]">{API_KEY_LINE}</p>;
}

/** What the menu's Model row says: the model, and how hard it thinks. */
export function ModelNow({ threadId, className }: { threadId?: string; className?: string }) {
  const choice = useModelChoice(threadId);
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      <RuntimeLogo provider={choice.provider} size={13} className="shrink-0" />
      <span className="truncate">{choice.label}</span>
      <span className="shrink-0 text-[var(--text-tertiary)]">{thinkingLabel(choice.level(choice.provider))}</span>
    </span>
  );
}
