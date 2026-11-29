"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import {
  AdminButton,
  AdminSectionHeader,
  ErrorPanel,
  formatBytes,
  formatCompact,
  formatDollarsFromMicros,
  LoadingPanel,
  MetricCard,
  SelectField,
  TallySheet,
  TextField,
} from "./shared";
import { useTelemetryAccess, useTelemetryRead } from "@/features/spectra/telemetry/access";

/*
 * Superadmin › Costs, first version (docs/workspace/09-admin.md, "Costs";
 * Phase 9 completes it). What Spectra costs, measured: by service and by
 * person, in dollars or in amounts, and the monthly check against the bills.
 * The numbers come from the telemetry Worker with a short-lived read token.
 */

type Service = "convex" | "ai" | "ai_own" | "fly";
type Amounts = {
  calls: number;
  dbReadBytes: number;
  dbWriteBytes: number;
  actionMbMs: number;
  egressBytes: number;
  micros: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  reportedMicros: number;
  roomMs: number;
  gatewayBytes: number;
};
type Report = {
  from: string;
  to: string;
  services: Array<{ service: Service; amounts: Amounts }>;
  people: Array<{ person: string; school: string; micros: number; byService: Partial<Record<Service, number>> }>;
  callers: Array<{ caller: string; micros: number; calls: number }>;
  bills: Array<{ month: string; service: string; micros: number; enteredAt: number }>;
  measuredFrom: string | null;
  peopleCount: number;
};

const SERVICE_NAMES: Record<Service, string> = {
  convex: "Convex",
  ai: "AI",
  ai_own: "Own AI subscriptions",
  fly: "Rooms (Fly)",
};

/** What a bill can be entered for; the measured services first. */
const BILLED = [
  { id: "convex", name: "Convex" },
  { id: "ai", name: "AI (OpenRouter)" },
  { id: "fly", name: "Fly" },
  { id: "workers", name: "Cloudflare" },
  { id: "vercel", name: "Vercel" },
  { id: "r2", name: "R2" },
  { id: "resend", name: "Resend" },
] as const;

const CALLER_WORDS: Record<string, { name: string; detail: string }> = {
  spectra: { name: "Spectra itself", detail: "Scheduled work: the sweeper, syncs, reminders" },
  cached: { name: "Cached reads", detail: "Answered from Convex's cache, so no person is named" },
  "signed-out": { name: "Signed-out visits", detail: "Pages before anyone signs in" },
  unresolved: { name: "Signed in, not matched", detail: "A sign-in without a Spectra account yet" },
  unattributed: { name: "Unattributed", detail: "Calls whose person never arrived; above 5% is a bug" },
};

const UNATTRIBUTED_LIMIT = 0.05;

function monthRange(offset: number, now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  const today = now.toISOString().slice(0, 10);
  const last = end.toISOString().slice(0, 10);
  return {
    month: start.toISOString().slice(0, 7),
    from: start.toISOString().slice(0, 10),
    to: last < today ? last : today,
    days: end.getUTCDate(),
    label: start.toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" }),
  };
}


const tokens = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

/** A service's amounts in words: what was used, not what it cost. */
function amountWords(service: Service, amounts: Amounts) {
  if (service === "convex")
    return `${formatCompact(amounts.calls)} calls · ${formatBytes(amounts.dbReadBytes + amounts.dbWriteBytes)} database I/O · ${formatBytes(amounts.egressBytes)} sent`;
  if (service === "fly") return `${formatBytes(amounts.gatewayBytes)} sent · ${formatCompact(Math.round(amounts.roomMs / 60_000))} room minutes`;
  return `${tokens.format(amounts.inputTokens)} input, ${tokens.format(amounts.cachedInputTokens)} cached, ${tokens.format(amounts.outputTokens)} output tokens`;
}

export function PlatformCostsSurface() {
  const [offset, setOffset] = useState(0);
  const [showing, setShowing] = useState<"dollars" | "amounts">("dollars");
  const [version, setVersion] = useState(0);
  const range = useMemo(() => monthRange(offset), [offset]);
  const { access, failed, renew } = useTelemetryAccess();
  // `v` only makes a saved bill read the report again.
  const { data: report, error } = useTelemetryRead<Report>(access, `/costs?from=${range.from}&to=${range.to}&v=${version}`);

  if (failed) return <ErrorPanel message={failed} retry={renew} />;
  if (access === null)
    return (
      <section className="admin-page">
        <AdminSectionHeader title="Costs" detail="Not measured yet: this deployment has no telemetry Worker. Set TELEMETRY_URL and TELEMETRY_READ_SECRET in Convex." />
      </section>
    );
  if (error) return <ErrorPanel message={error} retry={() => setVersion((value) => value + 1)} />;
  if (!report) return <LoadingPanel label="Reading costs" />;

  return (
    <div className="admin-page">
      <div className="admin-chart-choice" role="group" aria-label="Which month">
        {[0, -1].map((value) => (
          <button key={value} type="button" aria-pressed={offset === value} onClick={() => setOffset(value)}>
            {monthRange(value).label}
          </button>
        ))}
      </div>
      <CostsTotals report={report} days={range.days} current={offset === 0} />
      <div className="admin-chart-choice" role="group" aria-label="What the numbers show">
        <button type="button" aria-pressed={showing === "dollars"} onClick={() => setShowing("dollars")}>
          Dollars
        </button>
        <button type="button" aria-pressed={showing === "amounts"} onClick={() => setShowing("amounts")}>
          Amounts
        </button>
      </div>
      <div className="admin-columns">
        <CostsByService report={report} showing={showing} />
        <CostsByCaller report={report} />
      </div>
      <CostsByPerson report={report} />
      <MonthlyCheck report={report} month={range.month} access={access ?? null} onSaved={() => setVersion((value) => value + 1)} />
    </div>
  );
}

const spectraMicros = (report: Report) =>
  report.services.filter((row) => row.service !== "ai_own").reduce((sum, row) => sum + row.amounts.micros, 0);

function CostsTotals({ report, days, current }: { report: Report; days: number; current: boolean }) {
  const measured = Boolean(report.measuredFrom);
  const total = spectraMicros(report);
  const elapsed = Math.max(1, Number(report.to.slice(8, 10)) - Number(report.from.slice(8, 10)) + 1);
  const own = report.services.find((row) => row.service === "ai_own")?.amounts.micros ?? 0;
  const perPerson = report.peopleCount ? total / report.peopleCount : undefined;
  return (
    <TallySheet>
      <MetricCard
        metric="costs.month_so_far"
        label={current ? "This month so far" : "That month"}
        value={measured ? formatDollarsFromMicros(total) : "Not measured yet"}
        detail={measured ? `Measured since ${report.measuredFrom}` : "Usage arrives once the log stream reaches the Worker"}
      />
      <MetricCard
        metric="costs.month_end"
        label="By the month's end"
        value={measured && current ? formatDollarsFromMicros((total / elapsed) * days) : "Not measured yet"}
        detail={current ? "At this month's pace so far" : "Shown for the current month"}
      />
      <MetricCard
        metric="costs.per_person"
        label="Per active person"
        value={perPerson !== undefined ? formatDollarsFromMicros(perPerson) : "Not measured yet"}
        detail={report.peopleCount ? `${formatCompact(report.peopleCount)} ${report.peopleCount === 1 ? "person" : "people"} measured` : undefined}
      />
      <MetricCard
        metric="costs.own_subscriptions"
        label="Own AI subscriptions"
        value={measured ? formatDollarsFromMicros(own) : "Not measured yet"}
        detail="What it would cost Spectra; never counted above"
      />
    </TallySheet>
  );
}

function CostsByService({ report, showing }: { report: Report; showing: "dollars" | "amounts" }) {
  const rows = (["convex", "ai", "fly", "ai_own"] as const).map((service) => ({
    service,
    amounts: report.services.find((row) => row.service === service)?.amounts,
  }));
  return (
    <section>
      <AdminSectionHeader title="By service" detail="Vercel, Cloudflare, R2 and Resend are their bills, below." />
      <ul className="admin-ledger">
        {rows.map(({ service, amounts }) => (
          <li key={service} className="admin-line">
            <span className="admin-line-main">
              <strong>{SERVICE_NAMES[service]}</strong>
              <span>
                {!amounts
                  ? "Not measured yet"
                  : service === "ai" && amounts.reportedMicros
                    ? `OpenRouter reported ${formatDollarsFromMicros(amounts.reportedMicros)}`
                    : showing === "dollars"
                      ? amountWords(service, amounts)
                      : formatDollarsFromMicros(amounts.micros)}
              </span>
            </span>
            <span className="admin-line-meta">
              {!amounts ? "—" : showing === "dollars" ? formatDollarsFromMicros(amounts.micros) : amountWords(service, amounts)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CostsByCaller({ report }: { report: Report }) {
  const total = spectraMicros(report);
  return (
    <section>
      <AdminSectionHeader title="Not for one person" detail="Convex calls that no person made." />
      {report.callers.length ? (
        <ul className="admin-ledger">
          {report.callers.map((row) => {
            const words = CALLER_WORDS[row.caller] ?? { name: row.caller, detail: "" };
            const share = total ? row.micros / total : 0;
            const tone = row.caller === "unattributed" && share > UNATTRIBUTED_LIMIT ? "danger" : undefined;
            return (
              <li key={row.caller} className="admin-line">
                <span className="admin-line-main">
                  <strong>{words.name}</strong>
                  <span>
                    {words.detail} · {formatCompact(row.calls)} calls
                  </span>
                </span>
                <span className="admin-line-meta" data-tone={tone}>
                  {formatDollarsFromMicros(row.micros)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="admin-ledger-empty">Not measured yet.</p>
      )}
    </section>
  );
}

function CostsByPerson({ report }: { report: Report }) {
  const ids = report.people.map((row) => row.person);
  const schoolIds = [...new Set(report.people.map((row) => row.school).filter(Boolean))];
  const names = useQuery(api.telemetry.people, ids.length ? { ids } : "skip");
  const schools = useQuery(api.telemetry.schools, schoolIds.length ? { ids: schoolIds } : "skip");
  const nameOf = new Map((names ?? []).map((row) => [row.id, row.name]));
  const schoolOf = new Map((schools ?? []).map((row) => [row.id, row.name]));
  return (
    <section>
      <AdminSectionHeader
        title="By person"
        count={report.peopleCount ? formatCompact(report.peopleCount) : undefined}
        detail="The 50 who cost the most. Costs and amounts only, never what anyone made."
      />
      {report.people.length ? (
        <ul className="admin-ledger">
          {report.people.map((row) => (
            <li key={row.person} className="admin-line">
              <span className="admin-line-main">
                <strong>{nameOf.get(row.person) ?? "Someone who has left"}</strong>
                <span>
                  {[
                    schoolOf.get(row.school),
                    ...(["convex", "ai", "fly"] as const).flatMap((service) =>
                      row.byService[service] ? [`${SERVICE_NAMES[service]} ${formatDollarsFromMicros(row.byService[service])}`] : [],
                    ),
                    row.byService.ai_own ? `own AI ${formatDollarsFromMicros(row.byService.ai_own)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="admin-line-meta">{formatDollarsFromMicros(row.micros)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="admin-ledger-empty">Not measured yet.</p>
      )}
    </section>
  );
}

/** The monthly check (06): what was measured against what was billed. */
function MonthlyCheck({
  report,
  month,
  access,
  onSaved,
}: {
  report: Report;
  month: string;
  access: { url: string; token: string } | null;
  onSaved: () => void;
}) {
  const [service, setService] = useState<(typeof BILLED)[number]["id"]>("convex");
  const [dollars, setDollars] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const billed = new Map(report.bills.filter((bill) => bill.month === month).map((bill) => [bill.service, bill.micros]));
  const measured = (id: string) => report.services.find((row) => row.service === id)?.amounts.micros;

  async function save(event: FormEvent) {
    event.preventDefault();
    const amount = Number(dollars);
    if (!access || !Number.isFinite(amount) || amount < 0) {
      setProblem("Write the bill in dollars, like 25 or 31.40.");
      return;
    }
    setSaving(true);
    setProblem(null);
    try {
      const response = await fetch(`${access.url}/bills`, {
        method: "POST",
        headers: { Authorization: `Bearer ${access.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ month, service, dollars: amount }),
      });
      if (!response.ok) throw new Error();
      setDollars("");
      onSaved();
    } catch {
      setProblem("The bill wasn't saved. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section>
      <AdminSectionHeader
        title="Against the bills"
        detail="Enter each service's bill once a month. The gap between the bill and what was measured is Unattributed; above 5% it is a bug to fix."
      />
      <ul className="admin-ledger">
        {BILLED.map((row) => {
          const bill = billed.get(row.id);
          const seen = measured(row.id);
          const gap = bill !== undefined && seen !== undefined ? bill - seen : undefined;
          const share = gap !== undefined && bill ? gap / bill : undefined;
          return (
            <li key={row.id} className="admin-line">
              <span className="admin-line-main">
                <strong>{row.name}</strong>
                <span>
                  {bill === undefined
                    ? "No bill entered"
                    : seen === undefined
                      ? `Billed ${formatDollarsFromMicros(bill)}; a fixed fee, divided by people for cost per person`
                      : `Billed ${formatDollarsFromMicros(bill)}, measured ${formatDollarsFromMicros(seen)}`}
                </span>
              </span>
              <span className="admin-line-meta" data-tone={share !== undefined && Math.abs(share) > UNATTRIBUTED_LIMIT ? "danger" : undefined}>
                {share === undefined ? "—" : `Unattributed ${formatDollarsFromMicros(Math.max(0, gap!))} (${Math.round(share * 100)}%)`}
              </span>
            </li>
          );
        })}
      </ul>
      <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={save}>
        <SelectField
          label="Service"
          value={service}
          onChange={(value) => setService(value as typeof service)}
          options={BILLED.map((row) => ({ value: row.id, label: row.name }))}
        />
        <TextField label={`Bill for ${month}, in dollars`} type="number" value={dollars} onChange={setDollars} required />
        <AdminButton type="submit" disabled={saving || !dollars}>
          {saving ? "Saving" : "Save bill"}
        </AdminButton>
      </form>
      {problem ? <p className="mt-2 text-caption text-[var(--danger)]">{problem}</p> : null}
    </section>
  );
}
