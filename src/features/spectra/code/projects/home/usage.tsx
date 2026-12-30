"use client";

import { useEffect, useMemo, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { projectColor, TouchingBars, type Bar, type BarSeries } from "@/components/charts/touching-bars";
import { dollars, modelTitle, shortCount, summariseUsage, tonesFor, usageByProject, USAGE_SPANS, type UsageHour, type UsageSpan, type UsageSummary } from "../../../../../../shared/code-usage";
import { RuntimeLogo } from "../../../ai/runtime-logo";
import type { CodeCard } from "../use-code";
import { barMark, barName, PROVIDER_NAMES, pointName, shareWord, SPAN_NAMES, type UsageMeasure } from "./usage-words";
import { useUsage, type ComputerUsage } from "./use-usage";

/*
 * The usage on the home of Code (docs/workspace/12-code.md, "Usage"): how much
 * was used and when, a colour for each project, as tokens or as what they
 * would have cost.
 */

const CHOICE = "spectra:code:usage";
type Choice = { measure: UsageMeasure; span: UsageSpan };
const FIRST: Choice = { measure: "tokens", span: "month" };

function readChoice(): Choice {
  try {
    const kept = JSON.parse(localStorage.getItem(CHOICE) ?? "{}") as Partial<Choice>;
    return { measure: kept.measure === "cost" ? "cost" : "tokens", span: USAGE_SPANS.find((span) => span === kept.span) ?? FIRST.span };
  } catch {
    return FIRST;
  }
}

/** Everything the page says about usage, from one reading. */
export function useCodeUsage(here: boolean, cards: readonly CodeCard[], elsewhere: string | null = null) {
  const usage = useUsage(here, elsewhere);
  const [choice, setChoice] = useState(FIRST);
  useEffect(() => setChoice(readChoice()), []);
  const choose = (next: Partial<Choice>) => {
    const now = { ...choice, ...next };
    setChoice(now);
    try {
      localStorage.setItem(CHOICE, JSON.stringify(now));
    } catch {
      // Kept for this visit only.
    }
  };
  // The days move on while the page stays open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5 * 60_000);
    return () => clearInterval(timer);
  }, []);
  const summary = useMemo(() => summariseUsage(usage.hours, usage.prices, choice.span, now), [usage.hours, usage.prices, choice.span, now]);
  const projects = useMemo(() => usageByProject(usage.hours, usage.prices, choice.span, now, ownersOf(cards)), [cards, usage.hours, usage.prices, choice.span, now]);
  return { ...usage, ...choice, choose, summary, projects };
}

/** Every project in the order they were begun, which gives each its colour. */
export const inOrder = (cards: readonly CodeCard[]) => [...cards].sort((a, b) => (a.begunAt ?? a.changedAt) - (b.begunAt ?? b.changedAt)).map((card) => card.artifactId);

/** Whose an hour is: one of the projects here, or a folder that Codex or Claude Code was used in by itself. */
function ownersOf(cards: readonly CodeCard[]) {
  const named = new Map(cards.map((card) => [card.artifactId, { key: card.artifactId, name: card.title }]));
  const placed = new Map(cards.flatMap((card) => (card.projectId ? [[card.projectId, named.get(card.artifactId)!] as const] : [])));
  return (row: UsageHour) => (row.project ? named.get(row.project) : row.place ? placed.get(row.place) : undefined) ?? (row.folder ? { key: `folder ${row.folder}`, name: row.folder } : null);
}
export type CodeUsage = ReturnType<typeof useCodeUsage>;

export function UsageOverview({ usage, order }: { usage: CodeUsage; /** Every project, for its colour. */ order: readonly string[] }) {
  const { summary, projects, measure, span, choose } = usage;
  const { totals } = summary;
  const cost = measure === "cost";
  const series = useMemo<BarSeries[]>(() => {
    const keys = projects.series.flatMap((one) => (one.owner ? [one.owner.key] : []));
    const tones = tonesFor(keys, order);
    return projects.series.map((one, index) => (one.owner ? { key: one.owner.key, name: one.owner.name, color: projectColor(tones[index]!) } : { key: "", name: "Everything else", color: "var(--project-rest)", quiet: true }));
  }, [order, projects.series]);
  const bars = useMemo<Bar[]>(
    () => projects.starts.map((at, index) => ({ key: at, name: barName(at, span), mark: barMark(at, span), values: projects.bars[index]!.map((amount) => (cost ? amount.micros : amount.tokens)) })),
    [cost, projects, span],
  );
  // Before anything was used there is nothing to draw, only what will be here.
  if (usage.ready && !usage.hours.length)
    return (
      <section className="code-usage" aria-label="Tokens and cost" data-spectra-section="usage">
        <p className="code-usage-none">What your projects use shows up here, by day and by project.</p>
        <ThisComputer computer={usage.computer} />
      </section>
    );
  return (
    <section className="code-usage" aria-label="Tokens and cost" data-spectra-section="usage">
      <header>
        <p className="code-usage-total">
          <b>{cost ? dollars(totals.micros, { round: true }) : shortCount(totals.tokens)}</b>
          <span>{cost ? "What this would cost with an API key" : `tokens for code in the last ${SPAN_NAMES[span]}`}</span>
        </p>
        <div className="code-usage-choices">
          <Segmented size="compact" label="Count" value={measure} onChange={(next) => choose({ measure: next })} options={[{ value: "tokens", label: "Tokens" }, { value: "cost", label: "Cost" }]} />
          <Spans usage={usage} />
        </div>
      </header>
      <TouchingBars label={cost ? "Cost by project" : "Tokens by project"} series={series} bars={bars} write={cost ? dollars : shortCount} height={92} />
      {usage.ready && !totals.tokens ? <p className="code-usage-none">Nothing was used in this time.</p> : null}
      {cost && summary.unpriced ? <p className="code-usage-none">Some models have no known price, so the cost is without them.</p> : null}
    </section>
  );
}

function Spans({ usage: { span, choose } }: { usage: CodeUsage }) {
  return <Segmented size="compact" label="Time" value={span} onChange={(next) => choose({ span: next })} options={USAGE_SPANS.map((value) => ({ value, label: SPAN_NAMES[value] }))} />;
}

function Totals({ totals }: { totals: UsageSummary["totals"] }) {
  const rows = [
    ["Read, new", shortCount(totals.input)],
    ["Read from cache", shortCount(totals.cachedInput)],
    ["Written", shortCount(totals.output)],
    ["Saved by the cache", dollars(totals.saved, { round: true })],
  ] as const;
  return (
    <div className="code-usage-totals">
      <dl>
        {rows.map(([name, amount]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{amount}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Everything else Codex and Claude did here. It asks before it reads anything. */
export function ThisComputer({ computer }: { computer: ComputerUsage }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (computer.on === null) return null;
  const turn = async (on: boolean) => {
    setBusy(true);
    await computer.turn(on).catch((error: unknown) => toast.error("That couldn’t be changed", { description: error instanceof Error ? error.message : undefined }));
    setBusy(false);
    setAsking(false);
  };
  return (
    <div className="code-usage-computer">
      <Switch id="code-usage-computer" checked={computer.on} disabled={busy} onCheckedChange={(on) => (on ? setAsking(true) : void turn(false))} aria-label="Include everything on this computer" />
      <label htmlFor="code-usage-computer">Include everything on this computer</label>
      {computer.reading !== null ? <span role="status">Reading it now, {Math.floor(computer.reading * 100)}% done</span> : null}
      <ConfirmDialog
        open={asking}
        title="Count everything on this computer?"
        detail="Codex and Claude Code keep their own histories here. Spectra for desktop reads how many tokens were used, when, by which model and in which folder. It never reads your words, and the numbers stay on this computer."
        confirmLabel="Count it"
        pending={busy}
        onCancel={() => setAsking(false)}
        onConfirm={() => void turn(true)}
      />
    </div>
  );
}

const MODELS_SHOWN = 6;

/** The same numbers as a table: by model, the most used first, or by day. */
export function UsageTable({ usage, alone }: { usage: CodeUsage; /** Without the bars on the page, which have the choice of time. */ alone: boolean }) {
  const [by, setBy] = useState<"model" | "day">("model");
  const [all, setAll] = useState(false);
  const { summary, measure, span } = usage;
  const { models, points, totals } = summary;
  if (!models.length && !alone) return null;
  const cost = measure === "cost";
  const ranked = cost ? [...models].sort((a, b) => (b.micros ?? -1) - (a.micros ?? -1) || b.tokens - a.tokens) : models;
  const share = (row: { tokens: number; micros: number | null }) => (cost ? [row.micros ?? 0, totals.micros] : [row.tokens, totals.tokens]) as [number, number];
  const most = Math.max(...ranked.map((row) => share(row)[0]), 1);
  const days = points
    .map((point) => ({ at: point.at, tokens: Object.values(point.by).reduce((sum, one) => sum + one.tokens, 0), micros: Object.values(point.by).reduce((sum, one) => sum + one.micros, 0) }))
    .filter((row) => row.tokens)
    .reverse();
  const count = by === "model" ? ranked.length : days.length;
  const shown = all ? count : MODELS_SHOWN;
  return (
    <section className="code-usage-table" aria-labelledby="code-usage-table" data-spectra-section="models">
      <header>
        <h2 id="code-usage-table" className="code-heading">What was used</h2>
        {alone ? <Spans usage={usage} /> : null}
        <Segmented size="compact" label="List" value={by} onChange={setBy} options={[{ value: "model", label: "By model" }, { value: "day", label: span === "day" ? "By hour" : "By day" }]} />
      </header>
      {models.length ? <Totals totals={totals} /> : <p className="code-usage-none">Nothing was used in this time.</p>}
      <table hidden={!models.length}>
        <thead>
          <tr>
            <th scope="col">{by === "model" ? "Model" : span === "day" ? "Hour" : "Day"}</th>
            <th scope="col" className="code-usage-share">Share</th>
            <th scope="col">Tokens</th>
            <th scope="col">Cost</th>
          </tr>
        </thead>
        <tbody>
          {by === "model"
            ? ranked.slice(0, shown).map((row) => (
                <tr key={row.key} data-provider={row.provider}>
                  <th scope="row">
                    <RuntimeLogo provider={row.provider} size={15} />
                    <span>{row.model === "default" ? `${PROVIDER_NAMES[row.provider]}, its usual model` : modelTitle(row.model)}</span>
                    <i aria-hidden style={{ width: `${(share(row)[0] / most) * 100}%` }} />
                  </th>
                  <td className="code-usage-share">{shareWord(...share(row))}</td>
                  <td>{shortCount(row.tokens)}</td>
                  <td>{row.micros === null ? "No price" : dollars(row.micros)}</td>
                </tr>
              ))
            : days.slice(0, shown).map((row) => (
                <tr key={row.at}>
                  <th scope="row"><span>{pointName(row.at, span)}</span></th>
                  <td className="code-usage-share">{shareWord(...share(row))}</td>
                  <td>{shortCount(row.tokens)}</td>
                  <td>{dollars(row.micros)}</td>
                </tr>
              ))}
        </tbody>
      </table>
      {count > MODELS_SHOWN ? (
        <button type="button" className="code-more" aria-expanded={all} onClick={() => setAll((now) => !now)}>
          {all ? "Show fewer" : `Show all ${count}`}
        </button>
      ) : null}
      <ThisComputer computer={usage.computer} />
    </section>
  );
}
