"use client";

import "../../../styles/spectra-activity.css";
import { useMutation } from "convex/react";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { projectColor, TouchingBars, type Bar, type BarSeries } from "@/components/charts/touching-bars";
import { Segmented } from "@/components/ui/segmented";
import { api } from "../../../../convex/_generated/api";
import { countedSince, ownDay, summariseCounts, type ActivitySummary } from "../../../../shared/activity-counts";
import { shortCount, USAGE_PARTS, type UsageHour } from "../../../../shared/code-usage";
import { barMark, barName, SPAN_NAMES } from "../code/projects/home/usage-words";
import { useAuthedArgs } from "../data/use-authed-args";
import { useSideQuery } from "../data/use-kept-query";
import { useWorkUnits } from "../work-units/use-work-units";
import { finishedOn } from "../work-units/done-words";
import { ACTIVITY_SPANS, busiestHours, countedFrom, depthOf, PART_NAMES, shelfOf, spanStart, tokensByPart, weeksOf, type ActivitySpan } from "./activity-model";
import { passportWorks } from "./passport-works-model";

/*
 * Your activity (docs/product/ACTIVITY.md): the tokens used through all of
 * Spectra first, then what came of it in the same days, then everything there
 * has been: what they made, as spines on a shelf, and when they were here.
 */

const DAY_MS = 86_400_000;
const NONE: readonly UsageHour[] = [];
const SPINES = 96;
/** The widest one, with the gap beside it: a few stand together at the left. */
const SPINE_WIDE = 22;
const WEEKS = 26;

const dayName = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" });
const hourName = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const atHour = (hour: number) => hourName.format(hour * 3_600_000);
const amount = (count: number) => count.toLocaleString();
const some = (count: number, one: string, many: string) => `${amount(count)} ${count === 1 ? one : many}`;

export function ActivityPage() {
  const [span, setSpan] = useState<ActivitySpan>("month");
  // The days move on while the page stays open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5 * 60_000);
    return () => clearInterval(timer);
  }, []);
  // From whole days, so the question stays the same while the page is open.
  const [since] = useState(() => Math.floor((Date.now() - 91 * DAY_MS) / DAY_MS) * DAY_MS);
  const usage = useSideQuery(api.aiUsage.mine, useAuthedArgs({ since }));
  const counts = useSideQuery(api.activityCounts.mine, useAuthedArgs({}));
  const told = useSideQuery(api.finishedWorks.list, useAuthedArgs({}));
  const units = useWorkUnits();
  const begin = useMutation(api.activityCounts.begin);
  const begun = !counts || counts.since !== null;
  useEffect(() => {
    if (!begun) void begin().catch(() => undefined);
  }, [begin, begun]);

  const from = spanStart(span, now);
  const works = useMemo(() => {
    if (!units || !told) return undefined;
    const { going, months } = passportWorks(units, told.works);
    return { going: going.length, finished: months.flatMap((month) => month.works).filter((work) => work.finishedAt >= from).length };
  }, [from, told, units]);
  const lately = useMemo(() => (counts ? countedSince(counts.days, from) : undefined), [counts, from]);
  const summary = useMemo(() => (counts ? summariseCounts(counts.days, now) : undefined), [counts, now]);

  return (
    <div className="activity">
      <Tokens hours={usage} span={span} onSpan={setSpan} now={now} />
      <dl className="activity-figures" aria-label={`The last ${SPAN_NAMES[span]}`}>
        <Figure count={works?.finished} name={works?.finished === 1 ? "work finished" : "works finished"} />
        <Figure count={works?.going} name={works?.going === 1 ? "work going on now" : "works going on now"} />
        <Figure count={lately?.made} name={lately?.made === 1 ? "artifact made" : "artifacts made"} />
        <Figure count={lately?.helpers} name={lately?.helpers === 1 ? "helper started" : "helpers started"} note={counts?.since && counts.since > from ? `since ${finishedOn(counts.since, now)}` : undefined} />
      </dl>
      <Shelf summary={summary} reading={counts?.ready === false} />
      <div className="activity-when">
        <Days summary={summary} now={now} />
        <Clock summary={summary} since={counts?.since ?? null} now={now} />
      </div>
    </div>
  );
}

function Tokens({ hours, span, onSpan, now }: { hours: readonly UsageHour[] | undefined; span: ActivitySpan; onSpan: (span: ActivitySpan) => void; now: number }) {
  const used = useMemo(() => tokensByPart(hours ?? NONE, span, now), [hours, now, span]);
  const first = useMemo(() => countedFrom(hours ?? NONE, span, now), [hours, now, span]);
  const series = useMemo<BarSeries[]>(
    () => used.parts.map((part) => (part ? { key: part, name: PART_NAMES[part], color: projectColor(USAGE_PARTS.indexOf(part)) } : { key: "", name: "Everything else", color: "var(--project-rest)", quiet: true })),
    [used.parts],
  );
  const bars = useMemo<Bar[]>(() => used.starts.map((at, index) => ({ key: at, name: barName(at, span), mark: barMark(at, span), values: used.bars[index]! })), [span, used]);
  return (
    <section className="activity-tokens" aria-label="Tokens">
      <header>
        <p className="activity-total" data-waiting={hours ? undefined : ""}>
          <b>{hours ? shortCount(used.total) : "0"}</b>
          <span>
            tokens in the last {SPAN_NAMES[span]}
            {first ? <em>Counted since {finishedOn(first, now)}</em> : null}
          </span>
        </p>
        <Segmented size="compact" label="Time" value={span} onChange={onSpan} options={ACTIVITY_SPANS.map((value) => ({ value, label: SPAN_NAMES[value] }))} />
      </header>
      <TouchingBars label="Tokens by where they were used" series={series} bars={bars} write={shortCount} height={168} />
      {hours && !used.total ? <p className="activity-none">Nothing was used in this time.</p> : null}
    </section>
  );
}

function Figure({ count, name, note }: { count: number | undefined; name: string; note?: string }) {
  return (
    <div data-waiting={count === undefined ? "" : undefined}>
      <dt>
        {name}
        {note ? <em>{note}</em> : null}
      </dt>
      <dd>{amount(count ?? 0)}</dd>
    </div>
  );
}

function Shelf({ summary, reading }: { summary: ActivitySummary | undefined; reading: boolean }) {
  const [only, setOnly] = useState<string | null>(null);
  const parts = useMemo(() => shelfOf(summary?.made ?? [], SPINES), [summary]);
  const whole = parts.reduce((sum, part) => sum + part.count, 0);
  return (
    <section className="activity-shelf" aria-labelledby="activity-shelf">
      <Heading id="activity-shelf" title="What you’ve made" aside={whole ? `${some(whole, "artifact", "artifacts")} in all` : undefined} />
      <div className="activity-spines" aria-hidden data-only={only ? "" : undefined} onPointerLeave={() => setOnly(null)}>
        {parts.map((part) => (
          <span key={part.label} data-kind={part.key} data-here={part.label === only ? "" : undefined} style={{ "--kind": part.color, flexGrow: part.spines, maxWidth: part.spines * SPINE_WIDE } as CSSProperties} onPointerEnter={() => setOnly(part.label)}>
            {Array.from({ length: part.spines }, (_, index) => <i key={index} />)}
          </span>
        ))}
      </div>
      {parts.length ? (
        <ul className="activity-kinds" onPointerLeave={() => setOnly(null)}>
          {parts.map((part) => (
            <li key={part.label} data-here={part.label === only ? "" : undefined} style={{ "--kind": part.color } as CSSProperties} onPointerEnter={() => setOnly(part.label)}>
              <Icon name={part.glyph} size={17} aria-hidden />
              <span>{part.label}</span>
              <b>{amount(part.count)}</b>
            </li>
          ))}
        </ul>
      ) : summary ? (
        <p className="activity-none">{reading ? "Counting what you made before." : "What you make stands here, each kind in its own colour."}</p>
      ) : null}
    </section>
  );
}

function Days({ summary, now }: { summary: ActivitySummary | undefined; now: number }) {
  const weeks = useMemo(() => weeksOf(summary?.days ?? new Map(), now, WEEKS), [now, summary]);
  const total = summary?.days.size ?? 0;
  const today = ownDay(now);
  return (
    <section className="activity-days" aria-labelledby="activity-days">
      <Heading id="activity-days" title="Days here" aside={total ? `${some(total, "day", "days")} in all` : undefined} />
      <div className="activity-calendar" role="img" aria-label={summary ? `Here on ${some(total, "day", "days")} in all. ${runWords(summary)}` : "Days here"}>
        {weeks.map((week, index) => {
          const month = monthName.format(week[0]!.day * DAY_MS);
          // A month is named over its first whole week, and not in the last corner, where it wouldn't fit.
          const begins = index > 0 && index < weeks.length - 1 && month !== monthName.format(weeks[index - 1]![0]!.day * DAY_MS);
          return (
            <div key={week[0]!.day}>
              <small>{begins ? month : ""}</small>
              {week.map(({ day, hours, ahead }) => (
                <i key={day} data-depth={ahead ? undefined : depthOf(hours)} data-today={day === today ? "" : undefined} title={ahead ? undefined : `${dayName.format(day * DAY_MS)}: ${hours === null ? "not here" : hours ? `here in ${some(hours, "hour", "hours")}` : "here"}`} />
              ))}
            </div>
          );
        })}
      </div>
      {summary && total ? <p className="activity-note">{runWords(summary)}</p> : null}
    </section>
  );
}

function runWords({ longest, current }: ActivitySummary) {
  if (longest < 2) return "Two days in a row make a run.";
  if (current === longest) return `${some(longest, "day", "days")} in a row, your longest run so far.`;
  return `Longest run: ${some(longest, "day", "days")} in a row.${current > 1 ? ` Now: ${amount(current)}.` : ""}`;
}

function Clock({ summary, since, now }: { summary: ActivitySummary | undefined; since: number | null; now: number }) {
  const clock = summary?.clock ?? [];
  const most = Math.max(1, ...clock);
  const busiest = busiestHours(clock);
  const words = busiest ? `Mostly from ${atHour(busiest.from)} to ${atHour(busiest.to)}.` : null;
  return (
    <section className="activity-clock" aria-labelledby="activity-clock">
      <Heading id="activity-clock" title="Time of day" aside={since ? `since ${finishedOn(since, now)}` : undefined} />
      <div className="activity-hours" role="img" aria-label={words ?? "The hours of the day you are here"}>
        {Array.from({ length: 24 }, (_, hour) => (
          <span key={hour} title={`${atHour(hour)}: ${clock[hour] ? some(clock[hour]!, "day", "days") : "not here"}`}>
            <i data-none={clock[hour] ? undefined : ""} style={{ height: `${((clock[hour] ?? 0) / most) * 100}%` }} />
          </span>
        ))}
      </div>
      <p className="activity-hour-marks" aria-hidden>
        {[0, 6, 12, 18].map((hour) => <span key={hour}>{atHour(hour)}</span>)}
      </p>
      {words ? <p className="activity-note">{words}</p> : null}
    </section>
  );
}

function Heading({ id, title, aside }: { id: string; title: string; aside?: ReactNode }) {
  return (
    <header className="activity-heading">
      <h2 id={id}>{title}</h2>
      {aside ? <span>{aside}</span> : null}
    </header>
  );
}
