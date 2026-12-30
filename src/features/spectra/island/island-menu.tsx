"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SearchField } from "@/components/ui/search-field";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { agentFill, agentInk } from "../agents/agent-identity";
import { ModelNow, ModelPanel } from "../ai/model-panel";
import { moveThrough } from "../ai/panel-list";
import { IslandUnread } from "./island-seal";
import { MenuLine, useIslandRows, type IslandRow } from "./menu-rows";

/*
 * The menu on the island's icon (ISLAND.md, "The menu"): who works (Agent) and
 * which model answers (Model), each with the current choice; then what the page
 * adds (menu-rows.tsx: a code project's branch and permissions), every thread,
 * and how the island rests. A row with more opens a panel in the same place,
 * with one way back. While it is open it is all that stands over the island.
 */

/** An agent the menu offers. */
export type AgentChoice = { agentId: string; title: string; summary?: string; builtin?: boolean };

export type IslandRest = "prism" | "icon" | "edge";

/** What the menu does for the island itself; a page with the composer alone has none of it. */
export type IslandMenuPlace = {
  onThreads: () => void;
  /** Null where how it rests is no choice, as on a phone. */
  rests: IslandRest | null;
  onRest: (where: IslandRest) => void;
  /** Finished threads not looked at yet are marked read, all at once. Null while there are none. */
  onReadAll?: (() => void) | null;
  /** While it is open the island's cards wait behind it. */
  onOpenChange?: (open: boolean) => void;
};

const RESTS: ReadonlyArray<{ value: IslandRest; label: string; short: string }> = [
  { value: "prism", label: "Stays up", short: "Stays up" },
  { value: "icon", label: "Folds into Spectra's icon", short: "Folds into its icon" },
  { value: "edge", label: "Hides below the screen", short: "Hides" },
];

/** A row the page added is known by `page:` and its place among them. */
type View = "menu" | "agent" | "model" | "rest" | `page:${number}`;
const TITLE: Record<"agent" | "rest", string> = { agent: "Agent", rest: "When I'm not using it" };

const rowClass =
  "flex min-h-9 w-full min-w-0 items-center gap-3 rounded-control px-2.5 text-left text-caption text-[var(--text-primary)] outline-none transition-colors hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring-color)]";

export function IslandMenu({
  label,
  agent,
  chosen,
  agents,
  sends,
  working,
  unread,
  threadId,
  place,
  onChoose,
}: {
  label: string;
  threadId?: string;
  working?: boolean;
  unread: number;
  agent: AgentChoice | null;
  /** The chosen agent's id; null is Auto. */
  chosen: string | null;
  agents: AgentChoice[];
  /** Messages sent so far; each one spins the mark once. */
  sends: number;
  place?: IslandMenuPlace;
  onChoose: (agentId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("menu");
  const turned = place?.onOpenChange;
  useEffect(() => {
    if (!open || !turned) return;
    turned(true);
    return () => turned(false);
  }, [open, turned]);
  // Back from a panel, the row that opened it has the keyboard again.
  const [from, setFrom] = useState<View>("menu");
  const back = () => {
    setFrom(view);
    setView("menu");
  };
  const modelBack = useRef<(() => boolean) | null>(null);
  // Auto is Spectra itself: the live prism, which turns toward the pointer and round once for each message sent.
  const face = agent ? (
    <span key={sends} className="composer-mark grid place-items-center" data-sent={sends ? "" : undefined}>
      <span
        className="grid size-6 place-items-center rounded-full"
        style={{
          background: `color-mix(in oklab, ${agentFill(agent.agentId) ?? "var(--text-tertiary)"} 16%, transparent)`,
          color: agentInk(agent.agentId) ?? "var(--text-secondary)",
        }}
      >
        <Icon name="agent" size={15} />
      </span>
    </span>
  ) : (
    <PrismLoader size={24} optics={working ? "working" : "dormant"} interactive turns={sends} />
  );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setView("menu");
          setFrom("menu");
        }
      }}
    >
      <Tooltip label={`${label}. Agent, model and threads`}>
        <PopoverTrigger
          data-agent-switch
          data-island-home
          aria-label={`${label}. Agent, model and threads`}
          className="relative grid size-9 shrink-0 place-items-center rounded-control outline-none hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
        >
          {face}
          <IslandUnread count={unread} />
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        sheet
        align="start"
        side="top"
        sideOffset={18}
        layer="toast"
        aria-label="Agent, model and threads"
        data-island-menu={view}
        className="island-menu"
        onEscapeKeyDown={(event) => {
          if (view === "menu") return;
          event.preventDefault();
          if (!modelBack.current?.()) back();
        }}
      >
        {view.startsWith("page:") ? (
          <PagePanel order={Number(view.slice(5))} onBack={back} />
        ) : view === "menu" ? (
          <MenuRows agentLabel={agent?.title ?? "Auto"} agentId={agent?.agentId ?? null} threadId={threadId} place={place} focus={from} onView={setView} onDone={() => setOpen(false)} />
        ) : (
          <div data-island-panel={view}>
            {/* Models keep theirs on their own rail, and stay as low as they can. */}
            {view === "model" ? null : (
              <button type="button" data-island-back onClick={back} className="island-menu-back">
                <Icon name="chevronLeft" size={14} />
                {view === "agent" ? TITLE.agent : TITLE.rest}
              </button>
            )}
            {view === "agent" ? (
              <AgentPanel
                agents={agents}
                chosen={chosen}
                onChoose={(id) => {
                  onChoose(id);
                  back();
                }}
              />
            ) : view === "model" ? (
              <ModelPanel threadId={threadId} back={modelBack} onBack={back} />
            ) : place?.rests ? (
              <RestPanel
                rests={place.rests}
                onRest={(where) => {
                  setOpen(false);
                  place.onRest(where);
                }}
              />
            ) : null}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** What a row of the page's own opens. Gone with its page, the menu is there again. */
function PagePanel({ order, onBack }: { order: number; onBack: () => void }) {
  const row = useIslandRows().find((one) => one.order === order);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? ref.current?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus(), []);
  const gone = !row;
  useEffect(() => {
    if (gone) onBack();
  }, [gone, onBack]);
  return row ? (
    <div data-island-panel="page">
      <button type="button" data-island-back onClick={onBack} className="island-menu-back">
        <Icon name="chevronLeft" size={14} />
        {row.name}
      </button>
      <div ref={ref} className="grid gap-0.5">{row.panel(onBack)}</div>
    </div>
  ) : null;
}

function MenuRow({ name, value, onClick, focused, children }: { name: string; value: ReactNode; onClick: () => void; focused?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focused) ref.current?.focus();
  }, [focused]);
  return (
    <button ref={ref} type="button" data-island-menu-row={name} onClick={onClick} className={rowClass}>
      <span className="flex-1 whitespace-nowrap font-medium">{children}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-micro text-[var(--text-secondary)]">{value}</span>
    </button>
  );
}

const onward = <Icon name="chevronRight" size={13} className="shrink-0 text-[var(--text-tertiary)]" />;

function MenuRows({ agentLabel, agentId, threadId, place, focus, onView, onDone }: { agentLabel: string; agentId: string | null; threadId?: string; place?: IslandMenuPlace; focus: View; onView: (view: View) => void; onDone: () => void }) {
  const added = useIslandRows();
  const openRow = (row: IslandRow) => {
    row.onOpen?.();
    onView(`page:${row.order}`);
  };
  const rests = place?.rests ? RESTS.find((item) => item.value === place.rests) : undefined;
  return (
    <div className="grid gap-0.5" onKeyDown={rowKeys}>
      <MenuRow
        name="agent"
        focused={focus === "agent"}
        onClick={() => onView("agent")}
        value={
          <>
            {agentId ? <AgentDot agentId={agentId} /> : null}
            <span className="truncate">{agentLabel}</span>
            {onward}
          </>
        }
      >
        Agent
      </MenuRow>
      <MenuRow
        name="model"
        focused={focus === "model"}
        onClick={() => onView("model")}
        value={
          <>
            <ModelNow threadId={threadId} />
            {onward}
          </>
        }
      >
        Model
      </MenuRow>
      {added.length ? <MenuLine /> : null}
      {added.map((row) => (
        <MenuRow
          key={row.id}
          name={`page:${row.order}`}
          focused={focus === `page:${row.order}`}
          onClick={() => openRow(row)}
          value={
            <>
              <span className={cn("truncate", row.loud && "text-[var(--warning)]")}>{row.value}</span>
              {onward}
            </>
          }
        >
          {row.name}
        </MenuRow>
      ))}
      {place ? (
        <>
          <MenuLine />
          <button
            type="button"
            data-island-menu-row="threads"
            data-island-threads
            aria-keyshortcuts="Control+Shift+F"
            onClick={() => {
              onDone();
              place.onThreads();
            }}
            className={rowClass}
          >
            <span className="flex-1 font-medium">Threads</span>
            <kbd className="font-sans text-micro text-[var(--text-tertiary)]">Ctrl Shift F</kbd>
          </button>
          {place.onReadAll ? (
            <button
              type="button"
              data-island-menu-row="read-all"
              onClick={() => {
                onDone();
                place.onReadAll?.();
              }}
              className={rowClass}
            >
              <span className="flex-1 font-medium">Mark all as read</span>
            </button>
          ) : null}
          {rests ? (
            <MenuRow
              name="rest"
              focused={focus === "rest"}
              onClick={() => onView("rest")}
              value={
                <>
                  <span className="truncate">{rests.short}</span>
                  {onward}
                </>
              }
            >
              When I&apos;m not using it
            </MenuRow>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** Up and down move through the rows; right opens one that has more. */
function rowKeys(event: React.KeyboardEvent<HTMLElement>) {
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-island-menu-row]")];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (event.key === "ArrowRight" && at >= 0 && rows[at]!.dataset.islandMenuRow !== "threads" && rows[at]!.dataset.islandMenuRow !== "read-all") {
    event.preventDefault();
    rows[at]!.click();
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  rows[(at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
}

function AgentDot({ agentId }: { agentId: string }) {
  return <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: agentFill(agentId) ?? "var(--text-tertiary)" }} />;
}

/** Auto first, then theirs, then the ones everyone has. */
export function agentGroups(agents: readonly AgentChoice[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (...said: Array<string | undefined>) => words.every((word) => said.some((text) => text?.toLowerCase().includes(word)));
  const found = agents.filter((item) => fits(item.title, item.summary));
  return { auto: fits("Auto", "Spectra picks"), theirs: found.filter((item) => !item.builtin), own: found.filter((item) => item.builtin) };
}

function AgentPanel({ agents, chosen, onChoose }: { agents: AgentChoice[]; chosen: string | null; onChoose: (agentId: string | null) => void }) {
  const [query, setQuery] = useState("");
  const { auto, theirs, own } = useMemo(() => agentGroups(agents, query), [agents, query]);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => searchRef.current?.focus(), []);
  const option = (item: AgentChoice) => (
    <button key={item.agentId} type="button" role="radio" aria-checked={chosen === item.agentId} onClick={() => onChoose(item.agentId)} className={cn(rowClass, "gap-2.5 py-1.5")}>
      <AgentDot agentId={item.agentId} />
      <span className="grid min-w-0 flex-1">
        <span className="truncate font-medium">{item.title}</span>
        {item.summary ? <span className="truncate text-micro text-[var(--text-tertiary)]">{item.summary}</span> : null}
      </span>
      {chosen === item.agentId ? <Icon name="check" size={14} className="shrink-0" /> : null}
    </button>
  );
  return (
    <>
      <SearchField
        ref={searchRef}
        value={query}
        onChange={setQuery}
        label="Search agents"
        className="mb-1 h-8 px-2.5"
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "Enter") return;
          event.preventDefault();
          const first = event.currentTarget.closest("[data-island-panel]")?.querySelector<HTMLElement>('[role="radio"]');
          if (event.key === "Enter") first?.click();
          else first?.focus();
        }}
      />
      <div role="radiogroup" aria-label="Agent" onKeyDown={moveThrough} className="grid max-h-[min(20rem,45dvh)] gap-0.5 overflow-y-auto">
        {auto ? (
          <button type="button" role="radio" aria-checked={chosen === null} onClick={() => onChoose(null)} className={cn(rowClass, "py-1.5")}>
            <span className="grid min-w-0 flex-1">
              <span className="font-medium">Auto</span>
              <span className="text-micro text-[var(--text-tertiary)]">Spectra picks who fits each request</span>
            </span>
            {chosen === null ? <Icon name="check" size={14} className="shrink-0" /> : null}
          </button>
        ) : null}
        {theirs.length ? <p className="island-menu-heading">Yours</p> : null}
        {theirs.map(option)}
        {own.length ? <p className="island-menu-heading">Spectra&apos;s</p> : null}
        {own.map(option)}
        {!auto && !theirs.length && !own.length ? <p className="px-2.5 py-2 text-micro text-[var(--text-tertiary)]">No agent by that name</p> : null}
      </div>
      <Link href="/agents" className="island-menu-link">
        <Icon name="add" size={13} />
        Make an agent
      </Link>
    </>
  );
}

function RestPanel({ rests, onRest }: { rests: IslandRest; onRest: (where: IslandRest) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus(), []);
  return (
    <div ref={ref} role="radiogroup" aria-label="When I'm not using it" data-island-rest onKeyDown={moveThrough} className="grid gap-0.5">
      {RESTS.map((item) => (
        <button key={item.value} type="button" role="radio" aria-checked={rests === item.value} onClick={() => onRest(item.value)} className={rowClass}>
          <span className="flex-1">{item.label}</span>
          {rests === item.value ? <Icon name="check" size={14} className="shrink-0" /> : null}
        </button>
      ))}
    </div>
  );
}
