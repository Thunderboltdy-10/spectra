"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { cheapest, MAKER_NAME, sameModel, type Choice, type Maker } from "../../../../shared/models";
import { atLimitFrom, atLimitOptions } from "../settings/ui/model-rows";
import { moveThrough, panelRow } from "./panel-list";
import { RuntimeLogo } from "./runtime-logo";
import { useModelsHere, type ModelsHere } from "./use-models-here";

/*
 * Behind the gear of the model menu (ISLAND.md, "The menu"): who helps in this
 * chat or work, and what every new one begins with. The second part is the same
 * choice as Settings, Models, kept in the same place. Each row opens its list
 * where it stands, so nothing opens over the menu.
 */

export type SetupRow = "here:helpers" | "here:simple" | "all:main" | "all:helpers" | "all:simple" | "all:atLimit";
export const SETUP_ROW: Record<SetupRow, string> = {
  "here:helpers": "Helpers",
  "here:simple": "Simple helpers",
  "all:main": "Main model",
  "all:helpers": "Helpers",
  "all:simple": "Simple helpers",
  "all:atLimit": "At a limit",
};
const ABOUT: Record<SetupRow, string> = {
  "here:helpers": "Who joins in on a big job here.",
  "here:simple": "For plain jobs here, like gathering and sorting.",
  "all:main": "Answers every new chat. One already begun keeps its own.",
  "all:helpers": "Who joins in on a big job.",
  "all:simple": "For plain jobs, like gathering and sorting.",
  "all:atLimit": "Who goes on when a plan is used up.",
};

const nameOf = (models: ModelsHere, choice: Choice) => models.modelOf(choice)?.name ?? MAKER_NAME[choice.maker];

export function ModelSetup({ threadId, from, onOpen }: { threadId?: string; /** The row just come back from has the keyboard again. */ from?: SetupRow; onOpen: (row: SetupRow) => void }) {
  const models = useModelsHere(threadId);
  const ref = useRef<HTMLDivElement>(null);
  const { here, connected, settings } = models;
  // With Spectra AI alone nobody else can help.
  const helped = Boolean(here && connected.length);
  useEffect(() => {
    (ref.current?.querySelector<HTMLElement>(from ? `[data-setup-row="${from}"]` : "[data-setup-row]") ?? ref.current?.querySelector<HTMLElement>("a"))?.focus();
  }, [from, helped]);
  const said = (value: "same" | "cheapest" | Choice | undefined) => (value === undefined ? "As usual" : value === "same" ? "Same as the chat" : value === "cheapest" ? "Cheapest" : nameOf(models, value));
  const row = (key: SetupRow, value: string) => (
    <button key={key} type="button" data-setup-row={key} onClick={() => onOpen(key)} className={panelRow}>
      <span className="flex-1 whitespace-nowrap">{SETUP_ROW[key]}</span>
      <span className="min-w-0 truncate text-micro text-[var(--text-secondary)]">{value}</span>
      <Icon name="chevronRight" size={13} className="shrink-0 text-[var(--text-tertiary)]" />
    </button>
  );
  const limit = atLimitOptions(settings.main.maker, connected, settings.atLimit);
  return (
    <div ref={ref} className="grid" onKeyDown={rowKeys}>
      {helped ? (
        <div role="group" aria-label={here === "work" ? "This work" : "This chat"}>
          <p className="model-panel-heading">{here === "work" ? "This work" : "This chat"}</p>
          {row("here:helpers", said(models.chat.helpers))}
          {row("here:simple", said(models.chat.simple))}
        </div>
      ) : null}
      {connected.length ? (
        <div role="group" aria-label="Every new chat">
          <p className="model-panel-heading">Every new chat</p>
          {row("all:main", nameOf(models, settings.main))}
          {row("all:helpers", said(settings.helpers))}
          {row("all:simple", said(settings.simple))}
          {row("all:atLimit", limit.options.find((option) => option.value === limit.value)?.label ?? "Stop")}
        </div>
      ) : (
        <p className="px-2.5 py-2 text-micro leading-[18px] text-[var(--text-tertiary)]">Connect Claude or ChatGPT to choose who answers and who helps.</p>
      )}
      <Link href="/settings/ai" className="island-menu-link">
        All AI settings
      </Link>
    </div>
  );
}

/** Up and down move through the rows, right opens one. */
function rowKeys(event: React.KeyboardEvent<HTMLElement>) {
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-setup-row], a")];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  if (event.key === "ArrowRight" && rows[at]!.dataset.setupRow) {
    event.preventDefault();
    rows[at]!.click();
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  rows[(at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
}

/** What one of those rows can be. */
export function ModelSetupList({ threadId, row, onDone }: { threadId?: string; row: SetupRow; onDone: () => void }) {
  const models = useModelsHere(threadId);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus(), []);
  const { settings, chat, choice: main } = models;
  const item = (key: string, on: boolean, pick: () => unknown, name: string, about?: string, maker?: Maker) => (
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={on}
      onClick={() => {
        pick();
        onDone();
      }}
      className={panelRow}
    >
      {maker ? <RuntimeLogo provider={maker} size={14} className="shrink-0" /> : null}
      <span className="min-w-0 truncate">{name}</span>
      <span className="min-w-0 flex-1 truncate text-micro text-[var(--text-tertiary)]">{about}</span>
      {on ? <Icon name="check" size={14} className="shrink-0" /> : null}
    </button>
  );
  const list = () => {
    if (row === "all:atLimit") {
      const limit = atLimitOptions(settings.main.maker, models.connected, settings.atLimit);
      return limit.options.map((option) => item(option.value, option.value === limit.value, () => models.setDefaults({ atLimit: atLimitFrom(option.value, settings.main.maker, settings.atLimit) }), option.label));
    }
    const here = row.startsWith("here:");
    const role = row.slice(row.indexOf(":") + 1) as "main" | "helpers" | "simple";
    const own = role === "main" ? settings.main : here ? chat[role] : settings[role];
    const chosen = own && typeof own !== "string" ? own : null;
    const set = (value: "same" | "cheapest" | Choice | null) => (here ? models.set({ [role]: value }) : models.setDefaults({ [role]: value }));
    const model = (choice: Choice, name: string) => item(`${choice.maker}:${choice.family ?? ""}`, Boolean(chosen && sameModel(chosen, choice)), () => set(choice), name, undefined, choice.maker);
    const listed = chosen && ((chosen.maker === "spectra") || models.connected.some((maker) => maker === chosen.maker && models.offered(maker).some((each) => !chosen.model && each.family === chosen.family)));
    const usual = role === "main" ? null : settings[role];
    const from = here ? main : settings.main;
    return (
      <>
        {here ? item("settings", own === undefined, () => set(null), "As usual", usual === "same" ? "Same as the chat" : usual === "cheapest" ? "Cheapest" : usual ? nameOf(models, usual) : undefined) : null}
        {role === "helpers" ? item("same", own === "same", () => set("same"), "Same as the chat", here ? nameOf(models, from) : undefined) : null}
        {role === "simple" ? item("cheapest", own === "cheapest", () => set("cheapest"), "Cheapest", nameOf(models, cheapest(from.maker, models.offers, models.families))) : null}
        {/* Chosen before, or by its version: it stays where it can be seen. */}
        {chosen && !listed ? item("own", true, () => undefined, nameOf(models, chosen), chosen.model ? "Only this version" : "Its maker's usual", chosen.maker) : null}
        {model({ maker: "spectra" }, MAKER_NAME.spectra)}
        {models.connected.map((maker) => models.offered(maker).map((each) => model({ maker, family: each.family }, each.name)))}
      </>
    );
  };
  return (
    <div ref={ref} role="radiogroup" aria-label={SETUP_ROW[row]} onKeyDown={moveThrough} className="grid">
      <p className="px-2.5 pb-1 text-micro leading-[18px] text-[var(--text-tertiary)]">{ABOUT[row]}</p>
      {list()}
    </div>
  );
}
