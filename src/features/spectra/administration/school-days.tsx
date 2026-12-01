"use client";

import { useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Icon } from "@/components/icons";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import { cycleWeeks } from "../../../../shared/school-days";
import { layerInk } from "../calendar/data/use-calendar-layers";
import { AdminButton, AdminSectionHeader, InlineLink } from "./shared";

/*
 * School days (docs/workspace/09-admin.md, ManageBac tab; 04, "Lessons and the
 * Week 1 / Week 2 rhythm"). The year as one ribbon: terms filled in, days off
 * cut out of them, today marked. Below it, what decides which week it is:
 * "This week is Week 2", what happens after a break, the days in a cycle, and
 * the terms and days off themselves. Every lesson after a change moves at once.
 */

type Range = { startsOn: string; endsOn?: string; name?: string };
type DayOff = Range & { from?: "calendar" | "admin" };
type Term = { startsOn: string; endsOn: string };

const DAY_MS = 86_400_000;
const shortDay = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" });

const at = (day: string) => Date.parse(`${day}T00:00:00.000Z`);
const today = () => new Date().toISOString().slice(0, 10);

function rangeWords(range: Range) {
  const from = shortDay.format(at(range.startsOn));
  return range.endsOn && range.endsOn !== range.startsOn ? `${from} to ${shortDay.format(at(range.endsOn))}` : from;
}

/** The year from its first to its last day, terms as bands and days off as gaps. */
function YearRibbon({ startsOn, endsOn, terms, daysOff }: { startsOn: string; endsOn: string; terms: Term[]; daysOff: DayOff[] }) {
  const from = at(startsOn);
  const span = Math.max(DAY_MS, at(endsOn) + DAY_MS - from);
  const place = (start: string, end?: string): CSSProperties => {
    const left = Math.min(1, Math.max(0, (at(start) - from) / span));
    const right = Math.min(1, Math.max(0, (at(end ?? start) + DAY_MS - from) / span));
    return { left: `${left * 100}%`, width: `${Math.max(0.25, (right - left) * 100)}%` };
  };
  const months = useMemo(() => {
    const out: Array<{ key: string; left: number; label: string }> = [];
    const first = new Date(from);
    const cursor = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + (first.getUTCDate() > 1 ? 1 : 0), 1);
    for (let month = cursor; month < from + span; month = Date.UTC(new Date(month).getUTCFullYear(), new Date(month).getUTCMonth() + 1, 1))
      out.push({ key: String(month), left: ((month - from) / span) * 100, label: monthName.format(month) });
    return out;
  }, [from, span]);
  const now = at(today());
  const nowLeft = now >= from && now < from + span ? ((now - from) / span) * 100 : null;
  const bands = terms.length ? terms : [{ startsOn, endsOn }];

  return (
    <div className="days-ribbon" role="img" aria-label={`School year ${rangeWords({ startsOn, endsOn })}: ${terms.length || "no"} terms, ${daysOff.length} days off`}>
      <div className="days-ribbon-track">
        {bands.map((term, index) => (
          <span key={`${term.startsOn}-${index}`} className="days-ribbon-term" data-assumed={terms.length ? undefined : true} style={{ ...place(term.startsOn, term.endsOn), animationDelay: `${index * 90}ms` }} title={terms.length ? `Term ${index + 1}: ${rangeWords(term)}` : "No term dates: every weekday counts"} />
        ))}
        {daysOff.map((day, index) => (
          <span key={`${day.startsOn}-${index}`} className="days-ribbon-off" data-from={day.from} style={place(day.startsOn, day.endsOn)} title={`${day.name ? `${day.name}, ` : ""}${rangeWords(day)}`} />
        ))}
        {nowLeft === null ? null : <span className="days-ribbon-now" style={{ left: `${nowLeft}%` }} aria-hidden />}
      </div>
      <div className="days-ribbon-months" aria-hidden>
        {months.map((month) => (
          <span key={month.key} style={{ left: `${month.left}%` }}>
            {month.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A heading inside the School days card: smaller than the card's own. */
function SubHead({ title, count, detail, action }: { title: string; count?: number; detail?: string; action?: ReactNode }) {
  return (
    <header className="days-subhead">
      <h3>
        {title}
        {count ? <span>{count}</span> : null}
      </h3>
      {action}
      {detail ? <p>{detail}</p> : null}
    </header>
  );
}

/** The cycle as its days, grouped into weeks, with this week lit. */
function CycleStrip({ length, thisWeek }: { length: number; thisWeek: number | null }) {
  const weeks = cycleWeeks(length);
  return (
    <div className="days-cycle" aria-hidden>
      {Array.from({ length: weeks }, (_, week) => (
        <span key={week} className="days-cycle-week" data-now={thisWeek === week + 1 || undefined}>
          {Array.from({ length: Math.min(5, length - week * 5) }, (_, day) => (
            <i key={day} style={{ animationDelay: `${(week * 5 + day) * 30}ms` }}>{week * 5 + day + 1}</i>
          ))}
        </span>
      ))}
    </div>
  );
}

export function SchoolDaysCard() {
  const data = useQuery(api.lessons.schoolYear, {});
  const save = useMutation(api.lessons.setSchoolDays);
  const correct = useMutation(api.lessons.correctWeek);
  const [terms, setTerms] = useState<Term[]>([]);
  const [own, setOwn] = useState<Range[]>([]);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!data || editing) return;
    setTerms(data.terms);
    setOwn(data.daysOff.filter((day) => day.from !== "calendar").map(({ startsOn, endsOn, name }) => ({ startsOn, endsOn, name })));
  }, [data, editing]);

  // Not a school admin of this school (an operator inspecting): nothing to set here.
  if (!data) return null;

  const weeks = cycleWeeks(data.cycleLength);
  const thisWeek = data.thisWeek ? Number(data.thisWeek.replace(/\D/g, "")) || null : null;
  const fromCalendar = data.daysOff.filter((day) => day.from === "calendar");
  const shownOff: DayOff[] = editing ? [...fromCalendar, ...own.filter((day) => day.startsOn).map((day) => ({ ...day, from: "admin" as const }))] : data.daysOff;

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await work();
      toast.success(done);
      return true;
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "That didn’t save. Try again." }).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const cleanTerms = terms.filter((term) => term.startsOn && term.endsOn);
  const cleanOwn = own.filter((day) => day.startsOn).map((day) => ({ startsOn: day.startsOn, ...(day.endsOn && day.endsOn !== day.startsOn ? { endsOn: day.endsOn } : {}), ...(day.name?.trim() ? { name: day.name.trim() } : {}) }));
  const invalid = [...cleanTerms, ...cleanOwn].some((range) => range.endsOn && range.endsOn < range.startsOn) || terms.some((term) => Boolean(term.startsOn) !== Boolean(term.endsOn));

  return (
    <section className="days-card">
      <AdminSectionHeader
        title="School days"
        detail="Which days are school days, and which week of the timetable it is. Lessons in everyone’s calendar follow it."
      />
      <YearRibbon startsOn={data.yearStartsOn} endsOn={data.yearEndsOn} terms={editing ? cleanTerms : data.terms} daysOff={shownOff} />
      <div className="days-legend" aria-hidden>
        {(editing ? cleanTerms : data.terms).length ? <span data-key="term">Term</span> : <span data-key="assumed">No term dates, so every weekday counts</span>}
        <span data-key="off">Day off</span>
        {fromCalendar.length ? <span data-key="calendar">From the school calendar</span> : null}
        <span data-key="now">Today</span>
      </div>

      <div className="days-settings">
        {weeks >= 2 ? (
          <div className="days-setting">
            <span>This week is</span>
            <Segmented
              label="This week is"
              value={thisWeek ? `${thisWeek}` : ""}
              disabled={busy}
              options={Array.from({ length: weeks }, (_, index) => ({ value: `${index + 1}`, label: `Week ${index + 1}` }))}
              onChange={(value) => void run(() => correct({ week: Number(value) }), `This week is Week ${value}. Lessons from today on follow it.`)}
              command="calendar.school_days"
            />
          </div>
        ) : null}
        <div className="days-setting">
          <span>Days in a cycle</span>
          <div className="days-stepper">
            <button type="button" aria-label="One day fewer" disabled={busy || data.cycleLength <= 1} onClick={() => void run(() => save({ cycleLength: data.cycleLength - 1 }), `A cycle is ${data.cycleLength - 1} days.`)}>
              <Icon name="remove" size={14} />
            </button>
            <CycleStrip length={data.cycleLength} thisWeek={weeks >= 2 ? thisWeek : null} />
            <button type="button" aria-label="One day more" disabled={busy || data.cycleLength >= 20} onClick={() => void run(() => save({ cycleLength: data.cycleLength + 1 }), `A cycle is ${data.cycleLength + 1} days.`)}>
              <Icon name="add" size={14} />
            </button>
            <span className="days-stepper-count">{data.cycleLength} days</span>
          </div>
        </div>
        <div className="days-setting">
          <span>After a break</span>
          <Segmented
            label="After a break"
            value={data.breakRule}
            disabled={busy}
            options={[
              { value: "continue", label: "Continue the cycle" },
              { value: "restart", label: "Start again at Week 1" },
            ]}
            onChange={(value) => void run(() => save({ breakRule: value }), value === "restart" ? "After a break, lessons start again at Week 1." : "After a break, the cycle carries on.")}
            command="calendar.school_days"
          />
        </div>
        <p className="admin-footnote">When ManageBac names the cycle day itself, its day wins.</p>
      </div>

      <div className="days-lists">
        <div>
          <SubHead title="Terms" count={data.terms.length} action={editing ? undefined : <InlineLink onClick={() => setEditing(true)}>Change</InlineLink>} />
          {editing ? (
            <ul className="days-rows">
              {terms.map((term, index) => (
                <li key={index} className="days-row">
                  <span className="days-row-name">Term {index + 1}</span>
                  <input type="date" aria-label={`Term ${index + 1} starts`} value={term.startsOn} min={data.yearStartsOn} max={data.yearEndsOn} onChange={(event) => setTerms((list) => list.map((item, at) => (at === index ? { ...item, startsOn: event.target.value } : item)))} />
                  <span aria-hidden>to</span>
                  <input type="date" aria-label={`Term ${index + 1} ends`} value={term.endsOn} min={term.startsOn || data.yearStartsOn} max={data.yearEndsOn} onChange={(event) => setTerms((list) => list.map((item, at) => (at === index ? { ...item, endsOn: event.target.value } : item)))} />
                  <button type="button" className="days-row-remove" aria-label={`Remove term ${index + 1}`} onClick={() => setTerms((list) => list.filter((_, at) => at !== index))}>
                    <Icon name="close" size={13} />
                  </button>
                </li>
              ))}
              {terms.length < 8 ? (
                <li>
                  <InlineLink onClick={() => setTerms((list) => [...list, { startsOn: "", endsOn: "" }])}>Add a term</InlineLink>
                </li>
              ) : null}
            </ul>
          ) : data.terms.length ? (
            <ul className="days-rows">
              {data.terms.map((term, index) => (
                <li key={term.startsOn} className="days-row" data-still>
                  <span className="days-row-name">Term {index + 1}</span>
                  <span>{rangeWords(term)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="admin-ledger-empty">No term dates yet, so every weekday of the year counts as a school day.</p>
          )}
        </div>

        <div>
          <SubHead title="Days off" count={data.daysOff.length} action={editing ? undefined : <InlineLink onClick={() => setEditing(true)}>Change</InlineLink>} />
          <ul className="days-rows">
            {fromCalendar.map((day, index) => (
              <li key={`calendar-${day.startsOn}-${index}`} className="days-row" data-still data-from="calendar">
                <span className="days-row-name">{day.name ?? "Holiday"}</span>
                <span>{rangeWords(day)}</span>
                <span className="days-row-tag">School calendar</span>
              </li>
            ))}
            {editing
              ? own.map((day, index) => (
                  <li key={index} className="days-row">
                    <input className="days-row-input" aria-label="Name" placeholder="Name" value={day.name ?? ""} onChange={(event) => setOwn((list) => list.map((item, at) => (at === index ? { ...item, name: event.target.value } : item)))} />
                    <input type="date" aria-label="From" value={day.startsOn} min={data.yearStartsOn} max={data.yearEndsOn} onChange={(event) => setOwn((list) => list.map((item, at) => (at === index ? { ...item, startsOn: event.target.value } : item)))} />
                    <span aria-hidden>to</span>
                    <input type="date" aria-label="To, if more than one day" value={day.endsOn ?? ""} min={day.startsOn || data.yearStartsOn} max={data.yearEndsOn} onChange={(event) => setOwn((list) => list.map((item, at) => (at === index ? { ...item, endsOn: event.target.value || undefined } : item)))} />
                    <button type="button" className="days-row-remove" aria-label="Remove this day off" onClick={() => setOwn((list) => list.filter((_, at) => at !== index))}>
                      <Icon name="close" size={13} />
                    </button>
                  </li>
                ))
              : own.map((day, index) => (
                  <li key={`own-${day.startsOn}-${index}`} className="days-row" data-still>
                    <span className="days-row-name">{day.name ?? "Day off"}</span>
                    <span>{rangeWords(day)}</span>
                  </li>
                ))}
            {editing && own.length < 80 ? (
              <li>
                <InlineLink onClick={() => setOwn((list) => [...list, { startsOn: "" }])}>Add a day off</InlineLink>
              </li>
            ) : null}
            {!editing && !data.daysOff.length ? <li className="admin-ledger-empty">No days off yet. Holidays in a school calendar appear here by themselves.</li> : null}
          </ul>
        </div>
      </div>

      {editing ? (
        <div className="days-actions">
          <AdminButton tone="ghost" disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </AdminButton>
          <AdminButton
            tone="primary"
            disabled={busy || invalid}
            onClick={() =>
              void run(() => save({ terms: cleanTerms, daysOff: cleanOwn }), "Saved. Lessons follow the new dates.").then((ok) => {
                if (ok) setEditing(false);
              })
            }
          >
            Save dates
          </AdminButton>
        </div>
      ) : null}

      <SchoolCalendars />
    </section>
  );
}

/** The school's calendar links: each becomes School · Calendar for every member, and its holidays become days off. */
function SchoolCalendars() {
  const layers = useQuery(api.calendarLayers.schoolCalendars, {});
  const add = useMutation(api.calendarLayers.addLink);
  const remove = useMutation(api.calendarLayers.remove);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  if (!layers) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    try {
      const result = await add({ url: url.trim(), forSchool: true });
      toast.success(result.existed ? "That calendar is already here." : "Added. Everyone sees it as School · Calendar.");
      setUrl("");
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "That calendar wasn’t added. Check the address and try again." }).message);
    } finally {
      setBusy(false);
    }
  }

  async function drop(layerId: Id<"calendarLayers">, name: string) {
    try {
      await remove({ layerId });
      toast.success(`${name} is gone from everyone’s calendar.`);
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "It wasn’t removed. Try again." }).message);
    }
  }

  return (
    <div>
      <SubHead
        title="School calendars"
        count={layers.length}
        detail="Paste a calendar link (.ics) with term dates or school events. Everyone sees it in their Calendar and can hide it; its holidays become days off."
      />
      <ul className="days-rows">
        {layers.map((layer) => (
          <li key={layer.id} className="days-row" data-still>
            <span className="days-cal-dot" data-state={layer.state} style={{ background: layer.state === "ready" || layer.state === "syncing" ? layerInk(layer.colour) : undefined }} aria-hidden />
            <span className="days-row-name">{layer.name}</span>
            <span className="days-row-tag">
              {layer.state === "syncing" ? "Reading…" : layer.state === "ready" ? `${layer.itemCount} events` : "Can’t be read"}
            </span>
            <button type="button" className="days-row-remove" aria-label={`Remove ${layer.name}`} onClick={() => void drop(layer.id, layer.name)}>
              <Icon name="close" size={13} />
            </button>
          </li>
        ))}
      </ul>
      <form className="days-cal-add" onSubmit={(event) => void submit(event)}>
        <input type="url" inputMode="url" aria-label="Calendar link" placeholder="https:// or webcal://" value={url} onChange={(event) => setUrl(event.target.value)} />
        <AdminButton type="submit" disabled={busy || !url.trim()}>
          Add calendar
        </AdminButton>
      </form>
    </div>
  );
}
