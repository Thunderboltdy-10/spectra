"use client";

import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { ArrowLeft } from "@/components/icons/glyph-icons";
import { Segmented } from "@/components/ui/segmented";
import { useTelemetryAccess, useTelemetryRead, type MeterSeries } from "@/features/spectra/telemetry/access";
import type { UsageSeriesPoint } from "./api";
import { AdminSectionHeader, MetricCard, TallySheet } from "./shared";
import { formatMeter, MeterChoice, UsageDayChart, USAGE_METERS, type PickOrigin, type UsageMeter } from "./usage-chart";

/*
 * Usage at any scope (docs/workspace/09-admin.md, "The admin pattern"): the
 * platform starts at everyone, a school admin at their school. "Split by"
 * divides the chart one level down (schools, then people), pressing one of
 * them opens it, and Back returns to the chart exactly as it was left: the
 * same meter, split and view. The next view grows out of the series pressed.
 */

type Place =
  | { kind: "everyone" }
  | { kind: "school"; id: string; name: string }
  | { kind: "person"; id: string; name: string; schoolId: string };

type Look = { split: boolean; table: boolean; meter: UsageMeter["key"] };
type Step = { place: Place; look: Look; origin?: PickOrigin };

type Span = "7d" | "28d" | "month" | "3m" | "custom";

const DAY_MS = 86_400_000;
const isoDay = (at: number) => new Date(at).toISOString().slice(0, 10);
const dayAt = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** The first and last day a span covers, ending on `through`. */
function spanDays(span: Span, through: string, custom: { from: string; to: string }) {
  if (span === "custom") return custom.from && custom.to && custom.from <= custom.to ? custom : { from: through, to: through };
  if (span === "month") return { from: `${through.slice(0, 7)}-01`, to: through };
  const days = span === "7d" ? 7 : span === "28d" ? 28 : 91;
  return { from: isoDay(dayAt(through) - (days - 1) * DAY_MS), to: through };
}

function spanWords(from: string, to: string) {
  const format = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
  return from === to ? format.format(dayAt(from)) : `${format.format(dayAt(from))} to ${format.format(dayAt(to))}`;
}

/** Each part's totals over the range, every meter. */
function partTotals(series: UsageSeriesPoint[]) {
  const totals = new Map<string, Record<string, number>>();
  for (const point of series)
    for (const [meter, byPart] of Object.entries(point.parts ?? {}))
      for (const [id, value] of Object.entries(byPart)) {
        const row = totals.get(id) ?? {};
        row[meter] = (row[meter] ?? 0) + value;
        totals.set(id, row);
      }
  return totals;
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function ScopedUsage({
  through,
  school,
  tokenScope,
  peopleNames,
  cards,
  footer,
}: {
  /** The last fully counted day, YYYY-MM-DD. */
  through: string;
  /** A school admin's school; without it the view starts at every school (superadmin). */
  school?: { id: string; name: string };
  tokenScope: { schoolId?: string; operatorSessionId?: string };
  /** Names a school admin may see (their own people); the platform asks Convex. */
  peopleNames?: Record<string, string>;
  /** More counts for the top level only, such as files kept. */
  cards?: ReactNode;
  footer?: ReactNode;
}) {
  const platform = !school;
  const first: Step = {
    place: school ? { kind: "school", id: school.id, name: school.name } : { kind: "everyone" },
    look: { split: Boolean(school), table: false, meter: "model_input_tokens" },
  };
  const [steps, setSteps] = useState<Step[]>([first]);
  const [motion, setMotion] = useState<{ way: "in" | "out"; origin: PickOrigin | null; key: number }>({ way: "in", origin: null, key: 0 });
  const [span, setSpan] = useState<Span>("28d");
  const [custom, setCustom] = useState({ from: isoDay(dayAt(through) - 27 * DAY_MS), to: through });
  const stage = useRef<HTMLDivElement>(null);

  const step = steps[steps.length - 1]!;
  const { place, look } = step;
  const canSplit = place.kind !== "person";
  const split = canSplit && look.split;
  const { from, to } = spanDays(span, through, custom);

  const { access, failed } = useTelemetryAccess(tokenScope);
  const schoolParam = place.kind === "school" ? place.id : place.kind === "person" ? place.schoolId : null;
  const query = new URLSearchParams({ from, to, ...(schoolParam ? { school: schoolParam } : {}), ...(place.kind === "person" ? { person: place.id } : {}) });
  const { data: meters, error } = useTelemetryRead<MeterSeries>(access, `/meters?${query.toString()}`);
  const series = useMemo(() => meters?.series ?? [], [meters]);
  const totals = meters?.totals ?? {};
  const parts = useMemo(() => partTotals(series), [series]);

  // Names for whatever the chart is split by: schools at the top, people within a school.
  const ids = [...parts.keys()].filter((id) => id !== "school").slice(0, 60);
  const schoolNames = useQuery(api.telemetry.schools, platform && place.kind === "everyone" && ids.length ? { ids } : "skip");
  const personNames = useQuery(api.telemetry.people, platform && place.kind === "school" && ids.length ? { ids } : "skip");
  const names: Record<string, string> = useMemo(() => {
    if (!platform) return peopleNames ?? {};
    const rows = place.kind === "everyone" ? schoolNames : personNames;
    return Object.fromEntries((rows ?? []).map((row) => [row.id, row.name]));
  }, [platform, peopleNames, place.kind, schoolNames, personNames]);
  const splitNoun = place.kind === "everyone" ? "school" : "person";
  const unknownName = place.kind === "everyone" ? "A school that has left" : "Former member";

  const setLook = (next: Partial<Look>) => setSteps((all) => [...all.slice(0, -1), { ...step, look: { ...look, ...next } }]);

  function originIn(pick: PickOrigin | null | undefined) {
    const box = stage.current?.getBoundingClientRect();
    if (!pick || !box) return null;
    return { ...pick, x: pick.x - box.left, y: pick.y - box.top };
  }

  function open(id: string, name: string, origin: PickOrigin) {
    if (!canSplit) return;
    const next: Place =
      place.kind === "everyone" ? { kind: "school", id, name } : { kind: "person", id, name, schoolId: place.kind === "school" ? place.id : "" };
    const at = originIn(origin);
    setSteps((all) => [...all, { place: next, look: { split: next.kind === "school", table: look.table, meter: look.meter }, origin: at ?? undefined }]);
    setMotion((current) => ({ way: "in", origin: at, key: current.key + 1 }));
    stage.current?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  }

  function backTo(index: number) {
    if (index >= steps.length - 1) return;
    // The view closes back into the series it came from.
    const leaving = steps[index + 1];
    setSteps((all) => all.slice(0, index + 1));
    setMotion((current) => ({ way: "out", origin: leaving?.origin ?? null, key: current.key + 1 }));
  }

  const where = place.kind === "everyone" ? "Every school" : place.name;
  const sorted = [...parts.entries()]
    .filter(([id]) => id !== "school" || place.kind !== "everyone")
    .sort((a, b) => (b[1][look.meter] ?? 0) - (a[1][look.meter] ?? 0));
  const days = [...series].reverse();

  return (
    <section className="scoped-usage" aria-label="Usage">
      <div className="scoped-usage-bar">
        <nav className="scoped-usage-trail" aria-label="Where you are">
          {steps.length > 1 ? (
            <button type="button" className="scoped-usage-back" onClick={() => backTo(steps.length - 2)}>
              <ArrowLeft size={14} aria-hidden />
              Back
            </button>
          ) : null}
          <ol>
            {steps.map((entry, index) => {
              const label = entry.place.kind === "everyone" ? "Everyone" : entry.place.name;
              const current = index === steps.length - 1;
              return (
                <li key={`${entry.place.kind}:${"id" in entry.place ? entry.place.id : ""}`} data-new={current && index > 0 ? "" : undefined}>
                  {current ? (
                    <span aria-current="page">{label}</span>
                  ) : (
                    <button type="button" onClick={() => backTo(index)}>
                      {label}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
        <div className="scoped-usage-tools">
          <Segmented
            label="Which days"
            size="compact"
            value={span}
            onChange={setSpan}
            options={[
              { value: "7d", label: "7 days" },
              { value: "28d", label: "28 days" },
              { value: "month", label: "This month" },
              { value: "3m", label: "3 months" },
              { value: "custom", label: "Pick days" },
            ]}
          />
          {span === "custom" ? (
            <span className="scoped-usage-days">
              <input type="date" aria-label="From" value={custom.from} max={custom.to || through} onChange={(event) => setCustom((value) => ({ ...value, from: event.target.value }))} />
              <span aria-hidden>to</span>
              <input type="date" aria-label="To" value={custom.to} min={custom.from} max={through} onChange={(event) => setCustom((value) => ({ ...value, to: event.target.value }))} />
            </span>
          ) : null}
        </div>
      </div>

      <div
        ref={stage}
        key={motion.key}
        className="scoped-usage-stage"
        data-motion={motion.key ? motion.way : undefined}
        style={
          motion.origin
            ? ({ "--drill-x": `${motion.origin.x}px`, "--drill-y": `${motion.origin.y}px`, "--drill-slot": `var(--person-${motion.origin.slot ?? "rest"})` } as CSSProperties)
            : undefined
        }
      >
        {motion.key && motion.origin ? <span className="scoped-usage-ripple" aria-hidden /> : null}
        <AdminSectionHeader title={where} detail={`${spanWords(from, to)}, counted up to ${through}. Nobody’s work is read to count it.`} />
        <TallySheet>
          {USAGE_METERS.map((item) => (
            <MetricCard key={item.key} metric={item.metric} asOf={to} label={item.label} value={formatMeter(totals[item.key], item.unit)} detail={item.detail} />
          ))}
          {steps.length === 1 ? cards : null}
        </TallySheet>

        <div className="scoped-usage-view">
          <div className="scoped-usage-view-head">
            <MeterChoice meter={look.meter} onMeter={(meter) => setLook({ meter })} />
            <div className="scoped-usage-view-tools">
              {canSplit ? (
                <label className="scoped-usage-split">
                  <input type="checkbox" checked={look.split} onChange={(event) => setLook({ split: event.target.checked })} />
                  <span>Split by {splitNoun}</span>
                </label>
              ) : null}
              <Segmented
                label="Show as"
                size="compact"
                value={look.table ? "table" : "chart"}
                onChange={(value) => setLook({ table: value === "table" })}
                options={[
                  { value: "chart", label: "Chart" },
                  { value: "table", label: "Table" },
                ]}
              />
            </div>
          </div>
          {failed || error ? <p className="admin-footnote">The numbers could not be read: {failed ?? error}</p> : null}
          {access === null ? <p className="admin-footnote">Usage isn’t measured where Spectra runs now.</p> : null}
          {look.table ? (
            split ? (
              <UsageTable
                caption={`${where}, by ${splitNoun}`}
                first={splitNoun === "school" ? "School" : "Person"}
                meter={look.meter}
                rows={sorted.map(([id, values]) => ({
                  id,
                  name: id === "school" ? "Not one person" : (names[id] ?? unknownName),
                  values,
                  open: id === "school" ? undefined : () => open(id, names[id] ?? unknownName, { x: 0, y: 0, slot: null }),
                }))}
              />
            ) : (
              <UsageTable
                caption={`${where}, day by day`}
                first="Day"
                meter={look.meter}
                rows={days.map((point) => ({ id: point.day, name: spanWords(point.day, point.day), values: point.values }))}
              />
            )
          ) : (
            <UsageDayChart
              series={series}
              through={to}
              meter={look.meter}
              people={split ? names : undefined}
              onPick={canSplit ? open : undefined}
              splitNoun={splitNoun}
              unknownName={unknownName}
            />
          )}
        </div>
      </div>
      {footer}
    </section>
  );
}

function UsageTable({
  caption,
  first,
  meter,
  rows,
}: {
  caption: string;
  first: string;
  meter: UsageMeter["key"];
  rows: Array<{ id: string; name: string; values: Record<string, number>; open?: () => void }>;
}) {
  if (!rows.length) return <p className="admin-ledger-empty">Nothing counted on these days.</p>;
  return (
    <div className="scoped-usage-table">
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{first}</th>
            {USAGE_METERS.map((item) => (
              <th key={item.key} scope="col" data-chosen={item.key === meter ? "" : undefined}>
                {item.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row">
                {row.open ? (
                  <button type="button" onClick={row.open}>
                    {row.name}
                  </button>
                ) : (
                  row.name
                )}
              </th>
              {USAGE_METERS.map((item) => (
                <td key={item.key} data-chosen={item.key === meter ? "" : undefined}>
                  {row.values[item.key] === undefined ? "—" : formatMeter(row.values[item.key], item.unit)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
