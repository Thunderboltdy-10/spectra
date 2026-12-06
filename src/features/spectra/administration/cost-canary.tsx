"use client";

import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { AdminSectionHeader } from "./shared";

const number = new Intl.NumberFormat(undefined);

type Line = {
  kind: "bridge_calls" | "model_tokens" | "connector_sends" | "job_runs";
  quantity: number;
  failures?: number;
  lastError?: string;
  expected?: number;
  work?: number;
  callsByPath?: Array<{ path: string; calls: number }>;
  median?: number;
};

/** What the line says happened, against what the person's own use explains. */
export function lineText(line: Line) {
  if (line.expected === undefined) return `${number.format(line.quantity)}, against a median of ${number.format(Math.round(line.median ?? 0))}.`;
  if (line.kind === "model_tokens")
    return `Used ${Math.round((line.quantity / Math.max(1, line.expected)) * 100)}% of this month's AI allowance.`;
  if (line.kind === "connector_sends")
    return `${number.format(line.quantity)} Notion and Google syncs, the whole daily budget.`;
  if (line.kind === "job_runs")
    return [
      `Ran ${number.format(line.quantity)} times in a day`,
      line.failures ? `; ${number.format(line.failures)} failed` : "",
      line.lastError ? `. Last error: ${line.lastError}` : "",
      ".",
    ].join("");
  const calls = `${number.format(line.quantity)} calls to Spectra`;
  const top = line.callsByPath?.slice(0, 3).map((entry) => `${entry.path} (${number.format(entry.calls)})`).join(", ");
  return [
    line.work === undefined
      ? `${calls}. This version does not say what it moved, so anything over ${number.format(line.expected)} is listed.`
      : `${calls} for ${number.format(line.work)} files moved; about ${number.format(line.expected)} would explain that.`,
    top ? ` Most: ${top}.` : "",
  ].join("");
}

function dayLabel(day: string) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

/**
 * Yesterday's cost canary: computers whose calls the files they moved do not
 * explain, accounts at their AI allowance or their daily sync budget. Empty is
 * the usual answer.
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
        <p className="text-caption text-[var(--text-secondary)]">Everyone&rsquo;s use matched their own work.</p>
      ) : (
        <ul className="emergency-stop-list">
          {report.lines.map((line, index) => (
            <li key={`${line.job ?? line.accountId}-${line.deviceId ?? "account"}-${index}`} className="emergency-stop-row" data-stopped>
              <div className="min-w-0">
                <p className="text-ui font-medium text-[var(--text-primary)]">{line.device ?? line.account}</p>
                <p className="text-caption text-[var(--text-secondary)]">
                  {line.device ? `${line.account}. ` : ""}
                  {lineText(line)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
