"use client";

import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cheapest, MAKER_NAME, onPlan, PLAN_MAKERS, readChoice, sameModel, writeChoice, type Choice, type Maker, type ModelSettings } from "../../../../../shared/models";
import { SettingRow } from "./setting-rows";
import { choiceWords, type ChoiceWords } from "../../ai/model-names";
import { RuntimeLogo } from "../../ai/runtime-logo";
import type { ModelsHere } from "../../ai/use-models-here";

/*
 * Who answers, who helps, and what goes on at a limit: four choices, the same
 * in Settings and in Setup (docs/workspace/07-ai.md, "Choosing who answers").
 * A family is chosen and follows its newest version by itself.
 */

export type ModelSettingsPatch = Partial<ModelSettings>;

type Option = ChoiceWords & { value: string };

/** What can be chosen: Spectra AI, and the families of each plan that is connected. */
function groupsOf(models: ModelsHere, current: Choice | null): Array<{ maker: Maker; options: Option[] }> {
  const option = (choice: Choice): Option => ({ value: writeChoice(choice), ...choiceWords(choice, models.modelOf(choice), models.families) });
  const groups = [
    { maker: "spectra" as Maker, options: [option({ maker: "spectra" })] },
    ...PLAN_MAKERS.filter((maker) => models.connected.includes(maker)).map((maker) => ({ maker: maker as Maker, options: models.offered(maker).map((model) => option({ maker, family: model.family })) })),
  ];
  // Chosen before, or by its version: it stays where it can be seen.
  if (current && !groups.some((group) => group.options.some((each) => each.value === writeChoice(current)))) {
    const own = groups.find((group) => group.maker === current.maker);
    if (own) own.options.unshift(option(current));
    else groups.push({ maker: current.maker, options: [option(current)] });
  }
  return groups;
}

function Words({ option, logo }: { option: Pick<Option, "name" | "now"> & { maker?: Maker }; logo?: boolean }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {logo && option.maker ? <RuntimeLogo provider={option.maker} size={14} className="shrink-0" /> : null}
      <span className="truncate">{option.name}</span>
      {option.now ? <span className="shrink-0 text-micro font-normal text-[var(--text-tertiary)]">{option.now}</span> : null}
    </span>
  );
}

function ModelSelect({ label, models, value, special, onChange }: { label: string; models: ModelsHere; value: string | Choice; /** What isn't a model of its own. */ special?: Option; onChange: (value: string) => void }) {
  const current = typeof value === "string" ? null : { ...value, level: undefined };
  const groups = groupsOf(models, current);
  const now = current ? writeChoice(current) : (value as string);
  const shown = special?.value === now ? special : groups.flatMap((group) => group.options).find((option) => option.value === now);
  return (
    <Select value={now} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="max-w-[min(17rem,56vw)]">
        <SelectValue>{shown ? <Words option={shown} logo={shown !== special} /> : null}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {special ? (
          <SelectItem value={special.value}>
            <Words option={special} />
          </SelectItem>
        ) : null}
        {groups.map(({ maker, options }) => (
          <SelectGroup key={maker}>
            {/* Spectra AI is one model: its own name says it. */}
            {onPlan(maker) ? <SelectLabel>{MAKER_NAME[maker]}</SelectLabel> : null}
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                <Words option={option} logo />
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

/* ------------------------------------------------------------ At a limit */

/** Select items cannot carry an empty value, so an empty order is "stop". */
const STOP = "stop";
const makersOf = (order: readonly Choice[]) => order.map((choice) => choice.maker);

/** Who can go on when everything of the main one's maker is used up, in which order. */
export function atLimitOptions(main: Maker, connected: readonly Maker[], current: readonly Choice[]) {
  const others = (["claude", "codex", "spectra"] as const).filter((maker) => maker !== main && (maker === "spectra" || connected.includes(maker)));
  const orders: Maker[][] = [...others.flatMap((first) => others.filter((then) => then !== first).map((then) => [first, then])), ...others.map((maker) => [maker])];
  const own = makersOf(current).filter((maker) => maker !== main);
  // A saved order stays visible after its plan stops being ready.
  if (own.length && !orders.some((order) => order.join() === own.join())) orders.unshift(own);
  return {
    value: own.join() || STOP,
    options: [...orders.map((order) => ({ value: order.join(), label: order.map((maker) => MAKER_NAME[maker]).join(", then ") })), { value: STOP, label: "Stop" }],
  };
}

/** The order as it is kept. The main one's maker stays last in it, for a chat that is on another. */
export function atLimitFrom(value: string, main: Maker, before: readonly Choice[]): Choice[] {
  if (value === STOP) return [];
  const known = (maker: Maker) => before.find((choice) => choice.maker === maker) ?? { maker };
  return [...value.split(",").flatMap((each) => readChoice(each) ?? []).map((choice) => known(choice.maker)), ...before.filter((choice) => choice.maker === main)];
}

/* -------------------------------------------------------------- The rows */

export function ModelRows({ models, value, onChange }: { models: ModelsHere; value: ModelSettings; onChange: (patch: ModelSettingsPatch) => void }) {
  const { main, helpers, simple, atLimit } = value;
  const cheap = models.modelOf(cheapest(main.maker, models.offers, models.families));
  const limit = atLimitOptions(main.maker, models.connected, atLimit);
  const pick = (key: "main" | "helpers" | "simple") => (next: string) => {
    if (next === "same" || next === "cheapest") return onChange({ [key]: next });
    const choice = readChoice(next);
    if (!choice || (key === "main" && sameModel(choice, main))) return;
    onChange({ [key]: choice });
  };
  return (
    <>
      <SettingRow label="Main model" description="Answers every new chat. One already begun keeps its own." control={<ModelSelect label="Main model" models={models} value={main} onChange={pick("main")} />} />
      <SettingRow
        label="Helpers"
        description="Who joins in on a big job."
        control={<ModelSelect label="Helpers" models={models} value={helpers} special={{ value: "same", maker: main.maker, name: "Same as the chat" }} onChange={pick("helpers")} />}
      />
      <SettingRow
        label="Simple helpers"
        description="For plain jobs, like gathering and sorting."
        control={<ModelSelect label="Simple helpers" models={models} value={simple} special={{ value: "cheapest", maker: main.maker, name: "Cheapest", ...(cheap ? { now: `now ${cheap.name}` } : {}) }} onChange={pick("simple")} />}
      />
      <SettingRow
        label="When a limit is reached"
        description={onPlan(main.maker) ? `The next best ${MAKER_NAME[main.maker]} model goes on first. After that:` : "Who goes on when this month's Spectra AI is used up."}
        choices={limit.options.map((option) => option.label)}
        control={
          <Select value={limit.value} onValueChange={(next) => onChange({ atLimit: atLimitFrom(next, main.maker, atLimit) })}>
            <SelectTrigger aria-label="When a limit is reached" className="max-w-[min(17rem,56vw)]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {limit.options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
    </>
  );
}
