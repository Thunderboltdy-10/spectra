"use client";

import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { AdminSectionHeader } from "./shared";

const number = new Intl.NumberFormat(undefined);

function dayLabel(day: string) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

/**
 * Yesterday's cost canary: computers and accounts that used ten times the
 * median or more. Empty is the usual answer.
 */
export function CostCanary() {
  const report = useQuery(api.costCanary.reportFor, useAuthedArgs({}, "account"));
  if (!report) return null;
  const detail = report.day
    ? `${dayLabel(report.day)}: ${number.format(report.computers)} computers and ${number.format(report.accounts)} accounts measured.`
    : "The first report arrives tomorrow morning.";
  return (
    <section aria-label="Unusual use">
      <AdminSectionHeader title="Unusual use" count={report.lines.length || undefined} detail={detail} />
      {report.day && !report.lines.length ? (
        <p className="text-caption text-[var(--text-secondary)]">Nobody used ten times the median or more.</p>
      ) : (
        <ul className="emergency-stop-list">
          {report.lines.map((line, index) => (
            <li key={`${line.accountId}-${line.deviceId ?? "account"}-${index}`} className="emergency-stop-row" data-stopped>
              <div className="min-w-0">
                <p className="text-ui font-medium text-[var(--text-primary)]">{line.device ?? line.account}</p>
                <p className="text-caption text-[var(--text-secondary)]">
                  {line.device ? `${line.account}. ` : ""}
                  {number.format(line.quantity)} {line.kind === "bridge_calls" ? "calls to Spectra" : line.kind === "connector_sends" ? "Notion and Google syncs" : "model tokens"}, against a median of{" "}
                  {number.format(Math.round(line.median))}.
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
