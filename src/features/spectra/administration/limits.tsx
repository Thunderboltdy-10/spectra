"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Segmented } from "@/components/ui/segmented";
import { SearchField } from "@/components/ui/search-field";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import { endOfDay, LIMITS, limitFromInput, limitWords, MICROS_PER_DOLLAR, type LimitId, type LimitScope } from "../../../../shared/limits";
import { getAdministration } from "./api";
import type { PlatformPerson } from "./platform-activity";
import {
  AdminButton,
  AdminDialog,
  AdminSectionHeader,
  formatCompact,
  formatDollarsFromMicros,
  InlineLink,
  LoadingPanel,
  PrivacyNotice,
  SelectField,
  TextAreaField,
} from "./shared";

/*
 * Limits (docs/workspace/09-admin.md, "Limits"): AI each month, storage, and
 * how many helpers work at once, each with a default and overrides for
 * everyone, a school or a person: now, or until a day, after which it ends by
 * itself. The superadmin sets them; a school admin sees AI and storage and can
 * ask for more.
 */

const LIMIT_IDS = Object.keys(LIMITS) as LimitId[];
const GB = 1024 ** 3;

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });

/** "until Fri 5 Dec" or "until changed". */
function untilWords(endsAt: number | null | undefined) {
  return endsAt ? `until ${dayFormat.format(new Date(endsAt - 1))}` : "until changed";
}

function relativeDays(at: number) {
  const days = Math.ceil((at - Date.now()) / 86_400_000);
  return days <= 1 ? "ends tonight" : `ends in ${days} days`;
}

const localDay = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;

/** The days an override usually runs to, as the admin would say them. */
function untilChoices() {
  const now = new Date();
  const friday = new Date(now);
  friday.setDate(now.getDate() + ((5 - now.getDay() + 7) % 7));
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return [
    { value: "today", label: "Today", day: localDay(now) },
    { value: "friday", label: "Friday", day: localDay(friday) },
    { value: "month", label: "End of month", day: localDay(monthEnd) },
    { value: "pick", label: "Pick a day", day: "" },
    { value: "never", label: "Until changed", day: "" },
  ] as const;
}

type UntilChoice = ReturnType<typeof untilChoices>[number]["value"];

/** What each kind of limit is typed in, and what is quickly added to it: "+$1", "+1 GB", "+1". */
const UNITS = {
  micros: { label: "Dollars a month", one: MICROS_PER_DOLLAR, before: "$", after: "", round: 100, bumps: [1, 3, 5] },
  bytes: { label: "Gigabytes", one: GB, before: "", after: "GB", round: 10, bumps: [1, 5, 10] },
  count: { label: "At once, up to 20", one: 1, before: "", after: "", round: 1, bumps: [1, 2, 5] },
} as const;
const unitOf = (limit: LimitId) => UNITS[LIMITS[limit].unit];
const bumpWords = (limit: LimitId, amount: number) => `+${unitOf(limit).before}${amount}${unitOf(limit).after ? ` ${unitOf(limit).after}` : ""}`;
const bumpValue = (limit: LimitId, amount: number) => amount * unitOf(limit).one;
const inputWords = (limit: LimitId, value: number) => String(Math.round((value / unitOf(limit).one) * unitOf(limit).round) / unitOf(limit).round);

export type GiveMoreTarget = {
  scope: LimitScope;
  limit?: LimitId;
  schoolId?: string;
  schoolName?: string;
  accountId?: string;
  personName?: string;
  timezone?: string;
  /** A school's request this answers; it is marked done. */
  requestId?: string;
};

type SchoolChoice = { schoolId: string; name: string; status: string; timezone?: string };

/**
 * Sets an override: who it is for, which limit, the new amount (or a bump on
 * what applies now) and until when. What changes is shown before it is set.
 */
export function GiveMoreDialog({ target, onClose }: { target: GiveMoreTarget | null; onClose: () => void }) {
  const add = useMutation(api.limits.add);
  const [scope, setScope] = useState<LimitScope>("person");
  const [limit, setLimit] = useState<LimitId>("ai_month");
  const [schoolId, setSchoolId] = useState("");
  const [person, setPerson] = useState<{ id: string; name: string; schoolId?: string } | null>(null);
  const [amount, setAmount] = useState("");
  const [until, setUntil] = useState<UntilChoice>("friday");
  const [pickedDay, setPickedDay] = useState("");
  const [busy, setBusy] = useState(false);
  const [schools, setSchools] = useState<SchoolChoice[] | null>(null);
  const [people, setPeople] = useState<PlatformPerson[] | null>(null);
  const [search, setSearch] = useState("");
  const open = Boolean(target);

  useEffect(() => {
    if (!target) return;
    setScope(target.scope);
    setLimit(target.limit ?? "ai_month");
    setSchoolId(target.schoolId ?? "");
    setPerson(target.accountId ? { id: target.accountId, name: target.personName ?? "This person", schoolId: target.schoolId } : null);
    setAmount("");
    setUntil(target.scope === "everyone" ? "never" : "friday");
    setPickedDay("");
    setSearch("");
  }, [target]);

  useEffect(() => {
    if (!open || schools) return;
    let live = true;
    void getAdministration<{ schools: SchoolChoice[] }>("schoolDirectory", { search: "" })
      .then((result) => live && setSchools(result.schools.filter((school) => school.status === "active")))
      .catch(() => live && setSchools([]));
    return () => {
      live = false;
    };
  }, [open, schools]);

  useEffect(() => {
    if (!open || scope !== "person" || people) return;
    let live = true;
    void getAdministration<{ people: PlatformPerson[] }>("platformPeople")
      .then((result) => live && setPeople(result.people))
      .catch(() => live && setPeople([]));
    return () => {
      live = false;
    };
  }, [open, people, scope]);

  const targetArgs =
    scope === "person" && person ? { accountId: person.id as Id<"accounts"> } : scope === "school" && schoolId ? { schoolId: schoolId as Id<"schools"> } : scope === "everyone" ? {} : null;
  const current = useQuery(api.limits.forTarget, open && targetArgs ? targetArgs : "skip");
  const now = current?.limits.find((row) => row.limit === limit);
  const value = limitFromInput(limit, amount);
  const schoolOf = (id?: string) => schools?.find((school) => school.schoolId === id);
  const zone = scope === "school" ? schoolOf(schoolId)?.timezone : scope === "person" ? schoolOf(person?.schoolId)?.timezone ?? target?.timezone : undefined;
  const choices = untilChoices();
  const untilDay = until === "pick" ? pickedDay : until === "never" ? "" : choices.find((choice) => choice.value === until)?.day ?? "";
  const endsAt = untilDay ? endOfDay(untilDay, zone) : null;
  const who =
    scope === "everyone" ? "Everyone" : scope === "school" ? (schoolOf(schoolId)?.name ?? target?.schoolName ?? "") : (person?.name ?? "");
  const ready = Boolean(targetArgs) && value !== null && (until === "never" || (endsAt !== null && endsAt > Date.now()));

  const needle = search.trim().toLowerCase();
  const found = useMemo(
    () => (people ?? []).filter((row) => !needle || `${row.name}\n${row.email}\n${row.schoolName}`.toLowerCase().includes(needle)).slice(0, 8),
    [needle, people],
  );

  async function save() {
    if (!ready || value === null) return;
    setBusy(true);
    try {
      await add({
        scope,
        limit,
        value,
        ...(scope === "school" ? { schoolId: schoolId as Id<"schools"> } : {}),
        ...(scope === "person" && person ? { accountId: person.id as Id<"accounts"> } : {}),
        ...(untilDay ? { untilDay } : {}),
        ...(target?.requestId ? { requestId: target.requestId as Id<"schoolRequests"> } : {}),
      });
      toast.success(`${who}: ${limitWords(limit, value)} ${untilWords(endsAt)}.`);
      onClose();
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "The limit didn’t change. Try again." }).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      title="Give more"
      detail="It applies at once. With an end day, it ends by itself at midnight in the school’s time zone."
      footer={
        <>
          <AdminButton onClick={onClose}>Cancel</AdminButton>
          <AdminButton tone="primary" disabled={!ready || busy} onClick={() => void save()}>
            {busy ? "Setting…" : "Set limit"}
          </AdminButton>
        </>
      }
    >
      <div className="limit-form">
        <div className="limit-form-row">
          <span>For</span>
          <Segmented
            label="Who it is for"
            size="compact"
            value={scope}
            onChange={setScope}
            options={[
              { value: "person", label: "A person" },
              { value: "school", label: "A school" },
              { value: "everyone", label: "Everyone" },
            ]}
          />
        </div>
        {scope === "school" ? (
          <SelectField
            label="School"
            value={schoolId}
            onChange={setSchoolId}
            placeholder={schools ? "Choose a school" : "Reading the schools"}
            options={(schools ?? []).map((school) => ({ value: school.schoolId, label: school.name }))}
          />
        ) : null}
        {scope === "person" ? (
          person ? (
            <div className="limit-person">
              <span className="limit-person-face" aria-hidden>
                {person.name.slice(0, 1).toUpperCase()}
              </span>
              <span>
                <strong>{person.name}</strong>
                <small>{schoolOf(person.schoolId)?.name ?? target?.schoolName ?? ""}</small>
              </span>
              <InlineLink onClick={() => setPerson(null)}>Change</InlineLink>
            </div>
          ) : (
            <div className="limit-find">
              <SearchField value={search} onChange={setSearch} label="Find a person" placeholder="Find a person" className="w-full" />
              {people === null ? (
                <LoadingPanel label="Reading the people" face />
              ) : (
                <ul>
                  {found.map((row) => (
                    <li key={row.accountId}>
                      <button type="button" onClick={() => setPerson({ id: row.accountId, name: row.name, schoolId: row.schoolId })}>
                        <strong>{row.name}</strong>
                        <small>{row.schoolName}</small>
                      </button>
                    </li>
                  ))}
                  {found.length ? null : <li className="limit-find-empty">Nobody matches that.</li>}
                </ul>
              )}
            </div>
          )
        ) : null}

        <SelectField
          label="Limit"
          value={limit}
          onChange={(next) => {
            setLimit(next as LimitId);
            setAmount("");
          }}
          options={LIMIT_IDS.map((id) => ({ value: id, label: LIMITS[id].name }))}
        />

        <div className="limit-amount">
          <label>
            <span>{unitOf(limit).label}</span>
            <span className="limit-amount-field">
              {unitOf(limit).before ? <b aria-hidden>{unitOf(limit).before}</b> : null}
              <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder={now ? inputWords(limit, now.value) : ""} />
              {unitOf(limit).after ? <b aria-hidden>{unitOf(limit).after}</b> : null}
            </span>
          </label>
          <div className="limit-bumps" role="group" aria-label="Add to what applies now">
            {unitOf(limit).bumps.map((bump) => (
              <button key={bump} type="button" disabled={!now} onClick={() => now && setAmount(inputWords(limit, now.value + bumpValue(limit, bump)))}>
                {bumpWords(limit, bump)}
              </button>
            ))}
          </div>
        </div>

        <div className="limit-form-row">
          <span>Until</span>
          <Segmented label="Until when" size="compact" value={until} onChange={setUntil} options={choices.map((choice) => ({ value: choice.value, label: choice.label }))} />
        </div>
        {until === "pick" ? <input type="date" className="limit-day" aria-label="Last day" value={pickedDay} min={localDay(new Date())} onChange={(event) => setPickedDay(event.target.value)} /> : null}

        <div className="limit-preview" data-ready={ready ? "" : undefined} aria-live="polite">
          {who && now ? (
            <>
              <span className="limit-preview-who">{who}</span>
              <span className="limit-preview-change">
                <s>{now.words}</s>
                <span className="limit-preview-arrow" aria-hidden />
                <strong key={value ?? "none"}>{value !== null ? limitWords(limit, value) : "…"}</strong>
              </span>
              <span className="limit-preview-when">
                {until === "never"
                  ? "Until changed"
                  : endsAt
                    ? `${untilWords(endsAt)}, ${relativeDays(endsAt)}${zone ? ` (${zone.replaceAll("_", " ")})` : ""}`
                    : "Choose a day"}
              </span>
            </>
          ) : (
            <span className="limit-preview-when">Choose who it is for.</span>
          )}
        </div>
      </div>
    </AdminDialog>
  );
}

/** A spend against its allowance, as a filling line. */
function Gauge({ spent, allowance }: { spent: number; allowance: number }) {
  const share = allowance ? spent / allowance : 1;
  return (
    <span className="limit-gauge" data-over={share >= 1 ? "" : undefined} aria-hidden>
      <span style={{ width: `${Math.min(100, share * 100)}%` }} />
    </span>
  );
}

/** "A $3 allowance would have stopped 2% of people this month", with the spread drawn under the line. */
function WhatIf({ spent, partial }: { spent: number[]; partial: boolean }) {
  const [dollars, setDollars] = useState(LIMITS.ai_month.defaultValue / MICROS_PER_DOLLAR);
  if (!spent.length) return <p className="admin-ledger-empty">Nobody has used AI this month yet.</p>;
  const threshold = dollars * MICROS_PER_DOLLAR;
  const stopped = spent.filter((value) => value >= threshold).length;
  const share = stopped / spent.length;
  const p99 = spent[Math.min(spent.length - 1, Math.floor(spent.length * 0.99))]!;
  const top = Math.max(p99 * 1.25, threshold * 1.4, MICROS_PER_DOLLAR);
  const BUCKETS = 32;
  const counts = new Array<number>(BUCKETS).fill(0);
  for (const value of spent) counts[Math.min(BUCKETS - 1, Math.floor((value / top) * BUCKETS))]! += 1;
  const peak = Math.max(1, ...counts);
  const line = Math.min(100, (threshold / top) * 100);
  return (
    <div className="limit-whatif">
      <p className="limit-whatif-words">
        A <strong>${dollars.toFixed(dollars % 1 ? 2 : 0)}</strong> allowance would have stopped{" "}
        <strong data-tone={share > 0.05 ? "attention" : undefined}>{share < 0.01 && stopped ? "under 1%" : `${Math.round(share * 100)}%`}</strong> of people this month
        <span>
          {" "}
          ({formatCompact(stopped)} of {formatCompact(spent.length)}
          {partial ? ", of the first 5,000 counted" : ""})
        </span>
      </p>
      <div className="limit-whatif-chart" aria-hidden>
        {counts.map((count, index) => (
          <span key={index} data-past={(index + 1) / BUCKETS > threshold / top ? "" : undefined} style={{ height: `${count ? Math.max(4, (count / peak) * 100) : 0}%` }} />
        ))}
        <i style={{ left: `${line}%` }} />
      </div>
      <input
        type="range"
        className="limit-whatif-slider"
        aria-label="Allowance to try, in dollars"
        min={0.5}
        max={Math.max(10, Math.ceil(top / MICROS_PER_DOLLAR))}
        step={0.5}
        value={dollars}
        onChange={(event) => setDollars(Number(event.target.value))}
      />
    </div>
  );
}

/** Superadmin › Limits. */
export function PlatformLimitsSurface({ giveMore }: { giveMore: (target: GiveMoreTarget) => void }) {
  const data = useQuery(api.limits.overview, {});
  const end = useMutation(api.limits.end);
  const [ending, setEnding] = useState<string | null>(null);
  if (data === undefined) return <LoadingPanel label="Reading the limits" />;
  const everyoneNow = (limit: LimitId) => data.running.find((row) => row.scope === "everyone" && row.limit === limit);

  async function stop(id: string) {
    setEnding(id);
    try {
      await end({ overrideId: id as Id<"limitOverrides"> });
      toast.success("Ended. The default applies again.");
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "It didn’t end. Try again." }).message);
    } finally {
      setEnding(null);
    }
  }

  const whoWords = (row: (typeof data.running)[number]) =>
    row.scope === "everyone" ? "Everyone" : row.scope === "school" ? (row.schoolName ?? "A school that has left") : (row.personName ?? "Someone who has left");

  return (
    <div className="admin-page">
      <section>
        <AdminSectionHeader
          title="Limits"
          detail="Each person has their own. The most specific one wins: a person’s, then their school’s, then everyone’s, then the default."
          action={<AdminButton tone="primary" onClick={() => giveMore({ scope: "person" })}>Give more</AdminButton>}
        />
        <div className="limit-defaults">
          {data.defaults.map((row) => {
            const override = everyoneNow(row.limit);
            return (
              <div key={row.limit} className="limit-default">
                <span>{row.name}</span>
                <strong>{override ? override.words : row.words}</strong>
                <small>{override ? `For everyone ${untilWords(override.until)}; the default is ${row.words}` : LIMITS[row.limit].unit === "count" ? "The default. One more waits its turn" : "The default, per person"}</small>
                <InlineLink onClick={() => giveMore({ scope: "everyone", limit: row.limit })}>Change for everyone</InlineLink>
              </div>
            );
          })}
        </div>
      </section>

      <section>
        <AdminSectionHeader title="Running now" count={data.running.length || undefined} />
        {data.running.length ? (
          <ul className="admin-ledger">
            {data.running.map((row) => (
              <li key={row.id} className="admin-line limit-line" data-scope={row.scope}>
                <span className="limit-scope" aria-hidden>
                  {row.scope === "person" ? "Person" : row.scope === "school" ? "School" : "All"}
                </span>
                <span className="admin-line-main">
                  <strong>{whoWords(row)}</strong>
                  <span>
                    {LIMITS[row.limit].name}: {row.words} {untilWords(row.until)}
                    {row.scope === "person" && row.schoolName ? `, ${row.schoolName}` : ""}. Set by {row.setBy ?? "someone who has left"}.
                  </span>
                </span>
                <span className="admin-line-meta">{row.until ? relativeDays(row.until) : "No end"}</span>
                <AdminButton tone="ghost" disabled={ending === row.id} onClick={() => void stop(row.id)}>
                  {ending === row.id ? "Ending…" : "End now"}
                </AdminButton>
              </li>
            ))}
          </ul>
        ) : (
          <p className="admin-ledger-empty">No overrides. Everyone has the defaults.</p>
        )}
      </section>

      <section>
        <AdminSectionHeader title="Near or past their AI allowance" count={data.near.length || undefined} detail="This month, 80% used or more." />
        {data.near.length ? (
          <ul className="admin-ledger">
            {data.near.map((row) => (
              <li key={row.accountId} className="admin-line limit-near">
                <span className="admin-line-main">
                  <strong>{row.name ?? "Someone who has left"}</strong>
                  <span>{row.schoolName ?? "No school"}</span>
                </span>
                <span className="limit-near-gauge">
                  <Gauge spent={row.spent} allowance={row.allowance} />
                  <span>
                    {formatDollarsFromMicros(row.spent)} of {limitWords("ai_month", row.allowance)}
                  </span>
                </span>
                <AdminButton
                  tone="ghost"
                  onClick={() =>
                    giveMore({ scope: "person", limit: "ai_month", accountId: row.accountId, personName: row.name ?? undefined, schoolId: row.schoolId ?? undefined, schoolName: row.schoolName ?? undefined })
                  }
                >
                  Give more
                </AdminButton>
              </li>
            ))}
          </ul>
        ) : (
          <p className="admin-ledger-empty">Nobody is close to their allowance.</p>
        )}
      </section>

      <section>
        <AdminSectionHeader title="Try an allowance" detail="This month’s AI per person, and who a different allowance would have stopped. Nothing changes here." />
        <WhatIf spent={data.aiSpent} partial={data.aiPartial} />
      </section>

      {data.ended.length ? (
        <section>
          <AdminSectionHeader title="Ended" count={data.ended.length} detail="The last 30 days." />
          <ul className="admin-ledger">
            {data.ended.map((row) => (
              <li key={row.id} className="admin-line" data-tone="quiet">
                <span className="admin-line-main">
                  <strong>{whoWords(row)}</strong>
                  <span>
                    {LIMITS[row.limit].name}: {row.words}
                  </span>
                </span>
                <span className="admin-line-meta">{row.endedAt ? `Ended ${dayFormat.format(new Date(row.endedAt))}` : "Ended"}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <PrivacyNotice>Limits read amounts only. Nobody’s work is opened to set or check them.</PrivacyNotice>
    </div>
  );
}

/** School admin › Usage: the school's limits, read-only, and "Ask for more". */
export function SchoolLimits({ operatorSessionId, people }: { operatorSessionId?: string; people: Record<string, string> }) {
  const args = operatorSessionId ? { operatorSessionId: operatorSessionId as Id<"operatorSchoolSessions"> } : {};
  const data = useQuery(api.limits.school, args);
  const ask = useMutation(api.limits.askForMore);
  const [asking, setAsking] = useState<"ai_month" | "storage" | null>(null);
  const [forWho, setForWho] = useState("school");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  if (data === undefined) return null;

  async function send() {
    if (!asking) return;
    setBusy(true);
    try {
      await ask({ limit: asking, why, ...args, ...(forWho !== "school" ? { accountId: forWho as Id<"accounts"> } : {}) });
      toast.success("Asked. The platform team will answer in Requests.");
      setAsking(null);
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "It wasn’t sent. Try again." }).message);
    } finally {
      setBusy(false);
    }
  }

  const sourceWords = (source: string, endsAt: number | null) =>
    source === "default" ? "Spectra’s default" : source === "everyone" ? `Set for every school ${untilWords(endsAt)}` : `Set for this school ${untilWords(endsAt)}`;

  return (
    <section>
      <AdminSectionHeader title="Limits" detail="Each person has their own. New AI requests stop for someone once their month is used; nothing already made is touched." />
      <div className="limit-defaults">
        {data.limits.map((row) => {
          const waiting = data.asked.some((item) => item.limit === row.limit);
          return (
            <div key={row.limit} className="limit-default">
              <span>{row.name}</span>
              <strong>{row.words}</strong>
              <small>{sourceWords(row.source, row.endsAt)}</small>
              {row.people.length ? (
                <ul className="limit-people">
                  {row.people.map((person, index) => (
                    <li key={index}>
                      {person.name ?? "Someone"}: {person.words} {untilWords(person.endsAt)}
                    </li>
                  ))}
                </ul>
              ) : null}
              {waiting ? (
                <span className="limit-asked">Asked, waiting on the platform team</span>
              ) : (
                <InlineLink
                  onClick={() => {
                    setAsking(row.limit);
                    setForWho("school");
                    setWhy("");
                  }}
                >
                  Ask for more
                </InlineLink>
              )}
            </div>
          );
        })}
      </div>
      <AdminDialog
        open={Boolean(asking)}
        onClose={() => setAsking(null)}
        title={`Ask for more ${asking === "storage" ? "storage" : "AI"}`}
        detail="The platform team reads it and answers in Requests."
        footer={
          <>
            <AdminButton onClick={() => setAsking(null)}>Cancel</AdminButton>
            <AdminButton tone="primary" disabled={busy} onClick={() => void send()}>
              {busy ? "Sending…" : "Ask"}
            </AdminButton>
          </>
        }
      >
        <div className="space-y-4">
          <SelectField
            label="For"
            value={forWho}
            onChange={setForWho}
            options={[{ value: "school", label: "The whole school" }, ...Object.entries(people).map(([id, name]) => ({ value: id, label: name }))]}
          />
          <TextAreaField label="Why, in a line or two" value={why} onChange={setWhy} rows={3} />
        </div>
      </AdminDialog>
    </section>
  );
}
