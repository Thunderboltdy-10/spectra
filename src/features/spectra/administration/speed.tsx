"use client";

import { useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { useTelemetryAccess, useTelemetryRead } from "@/features/spectra/telemetry/access";
import { AdminSectionHeader, ErrorPanel, formatBytes, formatCompact, formatDollarsFromMicros, LoadingPanel, MetricCard, PrivacyNotice, TallySheet } from "./shared";

/*
 * Superadmin › Speed (docs/workspace/09-admin.md, "Speed"): which functions
 * run most, move the most data and take longest each time, each with what it
 * costs; how fast pages open and answer; and what live editing rooms cost.
 * Read from the telemetry Worker, like Costs.
 */

type FunctionRow = { path: string; calls: number; dbReadBytes: number; dbWriteBytes: number; executionMs: number; micros: number; msPerCall: number };
type PageRow = { page: string; device: string; views: number; loadP50: number; loadP95: number; inpP50: number; inpP95: number; slowRenders: number };
type SpeedReport = {
  from: string;
  to: string;
  mostCalls: FunctionRow[];
  mostBytes: FunctionRow[];
  slowest: FunctionRow[];
  functionCount: number;
  pages: PageRow[];
  rooms: { roomMs: number; bytes: number; micros: number };
};

type List = "mostCalls" | "mostBytes" | "slowest";

const LISTS: Record<List, { label: string; score: (row: FunctionRow) => number; words: (row: FunctionRow) => string }> = {
  mostCalls: { label: "Most calls", score: (row) => row.calls, words: (row) => `${formatCompact(row.calls)} calls` },
  mostBytes: { label: "Most data", score: (row) => row.dbReadBytes + row.dbWriteBytes, words: (row) => `${formatBytes(row.dbReadBytes)} read, ${formatBytes(row.dbWriteBytes)} written` },
  slowest: { label: "Slowest each time", score: (row) => row.msPerCall, words: (row) => `${milliseconds(row.msPerCall)} a call` },
};

const DAY_MS = 86_400_000;
const isoDay = (at: number) => new Date(at).toISOString().slice(0, 10);

function milliseconds(value: number) {
  return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`;
}

/** Load under 2.5 s is quick and over 4 s slow; answering under 200 ms is quick and over 500 ms slow. */
function pace(value: number, quick: number, slow: number) {
  return value <= quick ? "quick" : value >= slow ? "slow" : "fair";
}

/** "query:list" → module and function, so the module reads quietly before the name. */
function FunctionName({ path }: { path: string }) {
  const at = path.lastIndexOf(":");
  return (
    <code className="speed-fn">
      {at > 0 ? <span>{path.slice(0, at + 1)}</span> : null}
      {path.slice(at + 1)}
    </code>
  );
}

export function PlatformSpeedSurface() {
  const [days, setDays] = useState<"1" | "7" | "28">("7");
  const [list, setList] = useState<List>("slowest");
  const { access, failed, renew } = useTelemetryAccess();
  const to = isoDay(Date.now());
  const from = isoDay(Date.now() - (Number(days) - 1) * DAY_MS);
  const { data, error } = useTelemetryRead<SpeedReport>(access, `/speed?from=${from}&to=${to}`);

  if (access === null)
    return (
      <div className="admin-page">
        <p className="admin-ledger-empty">Speed isn’t measured where Spectra runs now. It needs the telemetry Worker.</p>
      </div>
    );
  if (failed || error) return <ErrorPanel message={failed ?? error ?? ""} retry={renew} />;
  if (!data) return <LoadingPanel label="Reading the speed" />;

  const rows = data[list];
  const peak = Math.max(1, ...rows.map(LISTS[list].score));
  const pages = [...data.pages].sort((a, b) => b.loadP95 - a.loadP95);
  const measured = data.functionCount > 0;

  return (
    <div className="admin-page">
      <section>
        <AdminSectionHeader
          title="Speed"
          detail="Where Spectra is slow, and what that costs."
          action={
            <Segmented
              label="Which days"
              size="compact"
              value={days}
              onChange={setDays}
              options={[
                { value: "1", label: "Today" },
                { value: "7", label: "7 days" },
                { value: "28", label: "28 days" },
              ]}
            />
          }
        />
        <TallySheet>
          <MetricCard metric="speed.functions" asOf={data.to} label="Functions measured" value={measured ? formatCompact(data.functionCount) : "Not measured yet"} detail="Convex functions that ran" />
          <MetricCard
            metric="speed.room_time"
            asOf={data.to}
            label="Live editing rooms"
            value={data.rooms.roomMs ? `${formatCompact(Math.round(data.rooms.roomMs / 3_600_000))} h` : "Not measured yet"}
            detail={data.rooms.bytes ? `${formatBytes(data.rooms.bytes)} passed between people` : "Rooms open, summed"}
          />
          <MetricCard metric="speed.room_cost" asOf={data.to} label="Live editing cost" value={data.rooms.roomMs ? formatDollarsFromMicros(data.rooms.micros) : "Not measured yet"} />
        </TallySheet>
      </section>

      <section>
        <AdminSectionHeader
          title="Functions"
          action={<Segmented label="Which functions" size="compact" value={list} onChange={setList} options={(Object.keys(LISTS) as List[]).map((id) => ({ value: id, label: LISTS[id].label }))} />}
          detail={list === "slowest" ? "Average time a call, of functions called at least 20 times." : undefined}
        />
        {rows.length ? (
          <ol className="speed-list" key={list}>
            {rows.map((row, index) => (
              <li key={row.path} style={{ ["--i" as string]: index }}>
                <span className="speed-bar" aria-hidden style={{ width: `${(LISTS[list].score(row) / peak) * 100}%` }} />
                <FunctionName path={row.path} />
                <span className="speed-words">{LISTS[list].words(row)}</span>
                <span className="speed-cost">{formatDollarsFromMicros(row.micros)}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="admin-ledger-empty">Not measured yet.</p>
        )}
      </section>

      <section>
        <AdminSectionHeader title="Pages" detail="How long pages take to open, and to answer a click or a key, for most visits and for the slowest one in twenty." />
        {pages.length ? (
          <div className="scoped-usage-table">
            <table>
              <caption className="sr-only">How fast each page opens and answers</caption>
              <thead>
                <tr>
                  <th scope="col">Page</th>
                  <th scope="col">Visits</th>
                  <th scope="col">Opens in</th>
                  <th scope="col">Slowest opening</th>
                  <th scope="col">Answers in</th>
                  <th scope="col">Slowest answer</th>
                  <th scope="col">Slow frames</th>
                </tr>
              </thead>
              <tbody>
                {pages.map((row) => (
                  <tr key={`${row.page}-${row.device}`}>
                    <th scope="row">
                      {row.page}
                      <small className="speed-device">{row.device === "low" ? "Slower computers" : row.device === "high" ? "Faster computers" : "Most computers"}</small>
                    </th>
                    <td>{formatCompact(row.views)}</td>
                    <td>{milliseconds(row.loadP50)}</td>
                    <td data-pace={pace(row.loadP95, 2500, 4000)}>{milliseconds(row.loadP95)}</td>
                    <td>{milliseconds(row.inpP50)}</td>
                    <td data-pace={pace(row.inpP95, 200, 500)}>{milliseconds(row.inpP95)}</td>
                    <td>{formatCompact(row.slowRenders)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="admin-ledger-empty">No page has been timed in these days. Pages are timed for people who allow it.</p>
        )}
      </section>
      <PrivacyNotice>Timings and amounts only. Nothing anyone made or typed is read.</PrivacyNotice>
    </div>
  );
}
