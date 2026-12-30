"use client";

import { useEffect, useMemo, useState } from "react";
import { SearchField } from "@/components/ui/search-field";
import { describeFailure } from "@/components/ui/truthful-state";
import {
  ACTIVITY_AREAS,
  ACTIVITY_AREA_LABELS,
  ACTIVITY_DAYS,
  ACTIVITY_HABITS,
  ACTIVITY_NOW_MS,
  activityDayStart,
  sumActivity,
  type ActivityHabit,
  type SchoolActivity,
} from "../../../../shared/activity";
import { getAdministration } from "./api";
import { AdminSectionHeader, ErrorPanel, formatCompact, formatRelative, InlineLink, LoadingPanel, MetricCard, SelectField, TallySheet } from "./shared";

/*
 * Whether the schools use Spectra: who is here, how many came each day, who
 * keeps coming and which parts they use. Counts only; the rows behind them
 * hold minutes and areas, never what anyone read or wrote.
 */

export type SchoolActivityRow = SchoolActivity & { schoolId: string; name: string };
export type PlatformActivity = { computedAt: number; day: number; schools: SchoolActivityRow[] };

const HERE_EVERY_MS = 60_000;

/** The activity behind every platform tab: read when the page opens or is refreshed. */
export function usePlatformActivity(refreshKey: number) {
  const [activity, setActivity] = useState<PlatformActivity | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    void Promise.resolve(getAdministration<PlatformActivity>("platformActivity"))
      .then((result) => live && result?.schools && setActivity(result))
      .catch((cause) => live && setError(describeFailure(cause, { fallback: "Couldn’t read who is using Spectra." }).message));
    return () => {
      live = false;
    };
  }, [refreshKey, attempt]);
  return { activity, error, retry: () => setAttempt((value) => value + 1) };
}

/** Who is here this minute, by school, kept current while the page is looked at. */
function useHere(activity: PlatformActivity | null) {
  const [here, setHere] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    if (!activity) return;
    setHere(null);
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void Promise.resolve(getAdministration<{ schools: Record<string, number> }>("platformHere"))
        .then((result) => result?.schools && setHere(result.schools))
        .catch(() => undefined);
    }, HERE_EVERY_MS);
    return () => clearInterval(timer);
  }, [activity]);
  return (school: SchoolActivityRow) => (here ? (here[school.schoolId] ?? 0) : school.now);
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "None yet");
const peopleWords = (count: number) => `${formatCompact(count)} ${count === 1 ? "person" : "people"}`;

function minutesWords(minutes: number) {
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = minutes / 60;
  return `${hours < 10 ? hours.toFixed(1).replace(/\.0$/, "") : Math.round(hours)} h`;
}

/** This week's people at a school, or at all of them. */
export const weekPeople = (school: SchoolActivity) => school.weeks.at(-1)?.people ?? 0;

const dayName = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const dayShort = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

const SERIES = [
  { key: "people", label: "People", words: (value: number) => peopleWords(value) },
  { key: "minutes", label: "Time", words: minutesWords },
  { key: "asked", label: "Asked Spectra", words: (value: number) => peopleWords(value) },
] as const;

function DayBars({ scope, day }: { scope: SchoolActivity; day: number }) {
  const [shown, setShown] = useState<(typeof SERIES)[number]["key"]>("people");
  const [pointed, setPointed] = useState<number | null>(null);
  const series = SERIES.find((item) => item.key === shown)!;
  const values = scope[shown];
  const peak = Math.ceil(Math.max(...values, shown === "minutes" ? 60 : 4) / 2) * 2;
  const at = (index: number) => activityDayStart(day - (ACTIVITY_DAYS - 1 - index));
  const weekend = (index: number) => [0, 6].includes(new Date(at(index)).getUTCDay());
  return (
    <>
      <div className="admin-chart-choice" role="group" aria-label="What the chart shows">
        {SERIES.map((item) => (
          <button key={item.key} type="button" aria-pressed={item.key === shown} onClick={() => setShown(item.key)}>
            {item.label}
          </button>
        ))}
      </div>
      <figure className="admin-chart" aria-label={`${series.label} each day, the last eight weeks`}>
        <div className="admin-chart-scale" aria-hidden>
          <span>{shown === "minutes" ? minutesWords(peak) : formatCompact(peak)}</span>
          <span>{shown === "minutes" ? minutesWords(peak / 2) : formatCompact(peak / 2)}</span>
          <span>0</span>
        </div>
        <div className="admin-chart-bars admin-activity-bars" onPointerLeave={() => setPointed(null)}>
          {values.map((value, index) => (
            <span
              key={index}
              className="admin-activity-day"
              tabIndex={0}
              role="img"
              aria-label={`${dayName.format(at(index))}: ${series.words(value)}`}
              data-weekend={weekend(index) || undefined}
              data-pointed={pointed === index || undefined}
              onPointerEnter={() => setPointed(index)}
              onFocus={() => setPointed(index)}
              onBlur={() => setPointed(null)}
            >
              <i style={{ height: value ? `${Math.max(1.5, (value / peak) * 100)}%` : 0 }} />
            </span>
          ))}
          {pointed !== null ? (
            <div
              className="admin-chart-tip"
              aria-hidden
              data-side={pointed >= values.length / 2 ? "left" : "right"}
              style={{ left: `${((pointed + 0.5) / values.length) * 100}%`, minWidth: 150 }}
            >
              <p style={{ marginBottom: 0 }}>
                <span>{dayName.format(at(pointed))}</span>
                <strong>{series.words(values[pointed] ?? 0)}</strong>
              </p>
            </div>
          ) : null}
        </div>
        <div className="admin-chart-days" aria-hidden>
          {[0, 14, 28, 42, 55].map((index) => (
            <span key={index}>{index === 55 ? "Today" : dayShort.format(at(index))}</span>
          ))}
        </div>
      </figure>
    </>
  );
}

const HABITS: Record<ActivityHabit, { label: string; detail: string }> = {
  most: { label: "Most days", detail: "four days or more this week" },
  some: { label: "Some days", detail: "one to three days this week" },
  slipping: { label: "Slipping away", detail: "this month, but not this week" },
  gone: { label: "Gone", detail: "not in the last four weeks" },
  never: { label: "Not yet", detail: "joined and has not opened Spectra since counting began" },
};

function Habits({ scope }: { scope: SchoolActivity }) {
  return (
    <>
      <div className="admin-habit-bar" aria-hidden>
        {ACTIVITY_HABITS.map((habit) =>
          scope.habits[habit] ? <span key={habit} data-habit={habit} style={{ flexGrow: scope.habits[habit] }} /> : null,
        )}
      </div>
      <dl className="admin-facts">
        {ACTIVITY_HABITS.map((habit) => (
          <div key={habit}>
            <dt className="admin-habit" title={HABITS[habit].detail}>
              <i data-habit={habit} aria-hidden />
              {HABITS[habit].label}
              <small>{HABITS[habit].detail}</small>
            </dt>
            <dd>{formatCompact(scope.habits[habit])}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function Parts({ scope }: { scope: SchoolActivity }) {
  const week = weekPeople(scope);
  const parts = ACTIVITY_AREAS.map((area, index) => ({ area, people: scope.areas[index] ?? 0 })).sort((left, right) => right.people - left.people);
  return week ? (
    <ul className="admin-parts">
      {parts.map((part) => (
        <li key={part.area}>
          <span>{ACTIVITY_AREA_LABELS[part.area]}</span>
          <span className="admin-parts-track" aria-hidden>
            <i style={{ width: `${(part.people / week) * 100}%` }} />
          </span>
          <span title={peopleWords(part.people)}>{Math.round((part.people / week) * 100)}%</span>
        </li>
      ))}
    </ul>
  ) : (
    <p className="admin-ledger-empty">Nobody has been here this week.</p>
  );
}

function Weeks({ scope, day }: { scope: SchoolActivity; day: number }) {
  const peak = Math.max(1, ...scope.weeks.map((week) => week.people));
  const last = scope.weeks.length - 1;
  return (
    <>
      <ul className="admin-weeks" aria-label="People each week">
        {scope.weeks.map((week, index) => {
          const from = activityDayStart(day - (last - index) * 7 - 6);
          const words = `${index === last ? "The last seven days" : `The week from ${dayShort.format(from)}`}: ${peopleWords(week.people)}, ${formatCompact(week.back)} of them also the week before`;
          return (
            <li key={index} title={words}>
              <span className="admin-weeks-stack" role="img" aria-label={words} tabIndex={0}>
                <i data-part="new" style={{ height: `${((week.people - week.back) / peak) * 100}%` }} />
                <i data-part="back" style={{ height: `${(week.back / peak) * 100}%` }} />
              </span>
              <strong>{formatCompact(week.people)}</strong>
              <span>{index === last ? "Now" : dayShort.format(from)}</span>
            </li>
          );
        })}
      </ul>
      <p className="admin-weeks-key">
        <i data-part="back" aria-hidden /> Came the week before too
        <i data-part="new" aria-hidden /> New, or back after a gap
      </p>
    </>
  );
}

/** Four weeks as small bars: a school's pulse at a glance. */
export function ActivityPulse({ values, label }: { values: readonly number[]; label: string }) {
  const last = values.slice(-28);
  const peak = Math.max(1, ...last);
  return (
    <span className="admin-pulse" role="img" aria-label={label} title={label}>
      {last.map((value, index) => (
        <i key={index} style={{ height: value ? `${Math.max(14, (value / peak) * 100)}%` : undefined }} data-on={value ? "" : undefined} />
      ))}
    </span>
  );
}

export function HereNow({ count }: { count: number }) {
  return (
    <span className="admin-here" data-on={count ? "" : undefined}>
      {count ? `${formatCompact(count)} here now` : "Nobody here now"}
    </span>
  );
}

export function PlatformActivityOverview({
  activity,
  error,
  retry,
  answers,
  onSchool,
}: {
  activity: PlatformActivity | null;
  error: string;
  retry: () => void;
  answers: { started: number | null; failed: number | null };
  onSchool: (school: { schoolId: string; name: string }) => void;
}) {
  const [schoolId, setSchoolId] = useState("all");
  const here = useHere(activity);
  const chosen = activity?.schools.find((school) => school.schoolId === schoolId);
  const scope = useMemo(() => (activity ? (chosen ?? sumActivity(activity.schools)) : null), [activity, chosen]);
  if (error && !activity) return <ErrorPanel message={error} retry={retry} />;
  if (!activity || !scope) return <LoadingPanel label="Reading who is using Spectra" />;
  const now = chosen ? here(chosen) : sum(activity.schools.map(here));
  const week = weekPeople(scope);
  const before = scope.weeks.at(-2)?.people ?? 0;
  const back = scope.weeks.at(-1)?.back ?? 0;
  const weekMinutes = sum(scope.minutes.slice(-7));
  const schools = [...activity.schools].sort((left, right) => weekPeople(right) - weekPeople(left) || right.members - left.members);
  return (
    <>
      <section>
        <AdminSectionHeader
          title="Who is using Spectra"
          action={
            activity.schools.length > 1 ? (
              <div className="max-w-56">
                <SelectField
                  label=""
                  ariaLabel="School"
                  value={schoolId}
                  onChange={setSchoolId}
                  options={[{ value: "all", label: "Every school" }, ...activity.schools.map((school) => ({ value: school.schoolId, label: school.name }))]}
                />
              </div>
            ) : undefined
          }
        />
        <TallySheet>
          <MetricCard metric="activity.here_now" label="Online now" value={formatCompact(now)} detail={scope.lastSeenAt && !now ? `Last one ${formatRelative(scope.lastSeenAt).toLowerCase()}` : "In the last few minutes"} />
          <MetricCard metric="activity.today" label="Today" value={formatCompact(scope.people.at(-1) ?? 0)} detail={`${formatCompact(scope.people.at(-8) ?? 0)} on the same day last week`} />
          <MetricCard
            metric="activity.this_week"
            label="This week"
            value={formatCompact(week)}
            detail={`${percent(week, scope.members)} of ${peopleWords(scope.members)}${before ? `, ${week === before ? "as last week" : `${formatCompact(Math.abs(week - before))} ${week > before ? "more" : "fewer"} than the week before`}` : ""}`}
          />
          <MetricCard metric="activity.came_back" label="Came back" value={before ? percent(back, before) : "None yet"} detail="Of last week’s people, here this week too" />
          <MetricCard metric="activity.time_each" label="Time each" value={week ? minutesWords(weekMinutes / week) : "None yet"} detail="A person’s week in Spectra, on average" />
          <MetricCard
            metric="activity.waiting_to_join"
            label="Waiting to join"
            value={formatCompact(scope.invited)}
            detail={scope.joinedThisWeek ? `${formatCompact(scope.joinedThisWeek)} joined this week` : "Nobody joined this week"}
          />
          <MetricCard
            metric="activity.teachers"
            label="Teachers"
            value={formatCompact(scope.roleWeek.teacher)}
            detail={`Here this week, of ${formatCompact(scope.roles.teacher)}. Students: ${formatCompact(scope.roleWeek.student)} of ${formatCompact(scope.roles.student)}`}
          />
          {answers.started !== null && !chosen ? (
            <MetricCard
              metric="activity.answers_worked"
              label="Answers that worked"
              value={answers.started ? `${(((answers.started - (answers.failed ?? 0)) / answers.started) * 100).toFixed(1).replace(/\.0$/, "")}%` : "None yet"}
              detail={`${formatCompact(answers.started)} in 30 days, ${formatCompact(answers.failed ?? 0)} failed`}
              attention={Boolean(answers.started && (answers.failed ?? 0) / answers.started > 0.05)}
            />
          ) : null}
        </TallySheet>
      </section>

      <section>
        <AdminSectionHeader title="Day by day" detail="Weekends are paler." />
        <DayBars scope={scope} day={activity.day} />
      </section>

      <div className="admin-columns">
        <section>
          <AdminSectionHeader title="How often people come" />
          <Habits scope={scope} />
        </section>
        <section>
          <AdminSectionHeader title="What they used this week" detail="Share of this week’s people." />
          <Parts scope={scope} />
        </section>
      </div>

      <section>
        <AdminSectionHeader title="Week by week" />
        <Weeks scope={scope} day={activity.day} />
      </section>

      {chosen ? null : (
        <section>
          <AdminSectionHeader title="Schools" count={schools.length} detail="Busiest this week first, with the last four weeks." />
          <ul className="admin-ledger">
            {schools.map((school) => (
              <li key={school.schoolId}>
                <button type="button" className="admin-line" onClick={() => onSchool(school)}>
                  <span className="admin-line-main">
                    <strong>{school.name}</strong>
                    <span>
                      {formatCompact(weekPeople(school))} of {formatCompact(school.members)} this week
                      {school.lastSeenAt && !here(school) ? `, last ${formatRelative(school.lastSeenAt).toLowerCase()}` : ""}
                    </span>
                  </span>
                  <ActivityPulse values={school.people} label={`${school.name}, people each day for four weeks`} />
                  <HereNow count={here(school)} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export type PlatformPerson = {
  accountId: string;
  name: string;
  email: string;
  role: "student" | "teacher" | "school_admin";
  schoolId: string;
  schoolName: string;
  seenAt?: number;
  days?: number[];
  /** The AI apps they use, as they said on their passport. */
  aiApps?: string[];
};

export const ROLE_WORDS: Record<PlatformPerson["role"], string> = { student: "Student", teacher: "Teacher", school_admin: "Admin" };

/** A school's people and whether they come: the last four weeks of each. */
export function SchoolPeople({ schoolId }: { schoolId: string }) {
  const [people, setPeople] = useState<{ at: number; list: PlatformPerson[] } | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    setError("");
    void getAdministration<{ computedAt: number; people: PlatformPerson[] }>("platformPeople", { schoolId })
      .then((result) => live && setPeople({ at: result.computedAt, list: result.people }))
      .catch((cause) => live && setError(describeFailure(cause, { fallback: "Couldn’t read this school’s people." }).message));
    return () => {
      live = false;
    };
  }, [schoolId, attempt]);
  const needle = search.trim().toLowerCase();
  const list = (people?.list ?? [])
    .filter((person) => !needle || `${person.name}\n${person.email}`.toLowerCase().includes(needle))
    .sort((left, right) => (right.seenAt ?? 0) - (left.seenAt ?? 0) || left.name.localeCompare(right.name));
  const shown = all || needle ? list : list.slice(0, 12);
  return (
    <section>
      <h3 className="mb-2 text-caption font-semibold">People</h3>
      {error ? (
        <ErrorPanel message={error} retry={() => setAttempt((value) => value + 1)} />
      ) : !people ? (
        <LoadingPanel label="Reading its people" />
      ) : people.list.length ? (
        <>
          {people.list.length > 12 ? <SearchField value={search} onChange={setSearch} label="Find a person" placeholder="Find a person" className="mb-2" /> : null}
          <ul className="admin-ledger">
            {shown.map((person) => {
              const here = Boolean(person.seenAt && people.at - person.seenAt <= ACTIVITY_NOW_MS);
              const days = person.days ?? [];
              const count = days.filter((value) => value > 0).length;
              return (
                <li key={person.accountId} className="admin-line">
                  <span className="admin-line-main">
                    <strong>{person.name}</strong>
                    <span>
                      {ROLE_WORDS[person.role]}
                      {count ? `, ${count === 1 ? "one day" : `${count} days`} of the last 28` : ""}
                      {person.aiApps?.length ? `, uses ${person.aiApps.join(", ")}` : ""}
                    </span>
                  </span>
                  <ActivityPulse values={days.length ? days : Array.from({ length: 28 }, () => 0)} label={`${person.name}: ${minutesWords(sum(days))} in four weeks`} />
                  <span className="admin-line-meta w-24">{here ? <span className="admin-here" data-on="">Online now</span> : person.seenAt ? formatRelative(person.seenAt) : "Not yet"}</span>
                </li>
              );
            })}
          </ul>
          {shown.length < list.length ? (
            <p className="mt-2">
              <InlineLink onClick={() => setAll(true)}>Show all {formatCompact(list.length)}</InlineLink>
            </p>
          ) : null}
        </>
      ) : (
        <p className="admin-ledger-empty">Nobody has joined this school yet.</p>
      )}
    </section>
  );
}
