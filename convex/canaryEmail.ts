import { EMAIL_INK, EMAIL_SANS, emailPage, escapeHtml } from "../shared/email-layout";

/**
 * The cost canary's email, sent when a day had something unexpected, drawn from real numbers, on the page every
 * Spectra email uses. Mail clients drop SVG, scripts and most CSS, so every
 * chart is a table of sized cells with inline styles; it reads the same in
 * Gmail, Outlook and Apple Mail.
 */

export type DigestLine = { who: string; text: string; kind: string };
export type CanaryDigest = {
  day: string;
  lines: DigestLine[];
  /** Bridge calls by day, oldest first, ending with the report's day. */
  days: Array<{ day: string; calls: number; computers: number }>;
  /** The report day's busiest computers: calls against what their work explains. */
  computers: Array<{ name: string; calls: number; expected: number }>;
  /** The report day's busiest background jobs. */
  jobs: Array<{ name: string; runs: number; failures: number }>;
  aiMonthMicros: number;
  connectorSends: number;
  jobsFlagged: number;
  adminUrl: string;
};

const INK = EMAIL_INK.ink;
const SOFT = EMAIL_INK.secondary;
const RULE = EMAIL_INK.rule;
const TILE = EMAIL_INK.page;
const SERIES = EMAIL_INK.violet;
const SERIES_QUIET = "#cdc4f7";
const CRITICAL = "#d4483b";
const FONT = EMAIL_SANS;

const n = (value: number) => Math.round(value).toLocaleString("en");
const esc = escapeHtml;
const shortDay = (day: string) => {
  const date = new Date(`${day}T00:00:00Z`);
  return `${date.getUTCDate()} ${date.toLocaleString("en", { month: "short", timeZone: "UTC" })}`;
};

function tile(value: string, label: string, note?: string) {
  return `<td valign="top" style="padding:14px 16px;background:${TILE};border-radius:12px;width:25%">
    <div style="font:600 22px/1.2 ${FONT};color:${INK}">${value}</div>
    <div style="font:400 13px/1.4 ${FONT};color:${SOFT};margin-top:4px">${label}</div>
    ${note ? `<div style="font:400 12px/1.4 ${FONT};color:${SOFT};margin-top:2px">${note}</div>` : ""}
  </td>`;
}

function section(title: string, subtitle: string, body: string) {
  return `<tr><td style="padding:28px 0 0">
    <div style="font:600 16px/1.3 ${FONT};color:${INK}">${title}</div>
    <div style="font:400 13px/1.5 ${FONT};color:${SOFT};margin:2px 0 12px">${subtitle}</div>
    ${body}
  </td></tr>`;
}

/** Columns for calls per day; the report's day is the one in full colour. */
function callsByDay(days: CanaryDigest["days"]) {
  const height = 120;
  const max = Math.max(1, ...days.map((day) => day.calls));
  const peak = days.reduce((best, day) => (day.calls > best.calls ? day : best), days[0] ?? { day: "", calls: 0, computers: 0 });
  const last = days.length - 1;
  // Fixed widths, or a run of empty days would collapse and widen the rest.
  const width = `${(100 / Math.max(1, days.length)).toFixed(2)}%`;
  const columns = days
    .map((day, index) => {
      const bar = day.calls > 0 ? Math.max(3, Math.round((day.calls / max) * height)) : 0;
      const labelled = index === last || (day === peak && day.calls > 0);
      const label = labelled ? `<div style="font:600 11px/1.2 ${FONT};color:${INK};padding-bottom:3px">${n(day.calls)}</div>` : "";
      const fill = index === last ? SERIES : SERIES_QUIET;
      return `<td valign="bottom" align="center" width="${width}" style="height:${height + 18}px;padding:0 1px">
        ${label}<div style="height:${bar}px;background:${fill};border-radius:4px 4px 0 0;line-height:${bar}px;font-size:1px">&nbsp;</div>
      </td>`;
    })
    .join("");
  const labels = days
    .map((day, index) => `<td align="center" width="${width}" style="font:400 11px/1.3 ${FONT};color:${SOFT};padding-top:6px">${index % 2 === last % 2 ? shortDay(day.day) : ""}</td>`)
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-bottom:1px solid ${RULE}">
    <tr>${columns}</tr></table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>${labels}</tr></table>`;
}

/** One horizontal bar per row: the explained part in blue, anything over in red. */
function barRows(rows: Array<{ label: string; value: number; within: number; note: string }>) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${rows
    .map((row) => {
      const within = Math.min(row.value, row.within);
      const over = row.value - within;
      const blue = Math.round((within / max) * 100);
      const red = over > 0 ? Math.max(1, Math.round((over / max) * 100)) : 0;
      const rest = Math.max(0, 100 - blue - red);
      const cell = (width: number, colour: string, radius: string) =>
        width > 0 ? `<td width="${width}%" style="background:${colour};height:12px;border-radius:${radius};font-size:1px;line-height:12px">&nbsp;</td>` : "";
      const bar = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:2px 0"><tr>
        ${cell(blue, SERIES, red ? "4px 0 0 4px" : "4px")}${cell(red, CRITICAL, blue ? "0 4px 4px 0" : "4px")}${rest ? `<td width="${rest}%" style="font-size:1px">&nbsp;</td>` : ""}
      </tr></table>`;
      return `<tr>
        <td width="32%" style="font:400 13px/1.4 ${FONT};color:${INK};padding:6px 12px 6px 0;word-break:break-word">${esc(row.label)}</td>
        <td width="50%" style="padding:6px 0">${bar}</td>
        <td width="18%" align="right" style="font:400 12px/1.4 ${FONT};color:${SOFT};padding:6px 0 6px 12px;white-space:nowrap">${row.note}</td>
      </tr>`;
    })
    .join("")}</table>`;
}

function legend(items: Array<[string, string]>) {
  return `<div style="margin-top:10px;font:400 12px/1.4 ${FONT};color:${SOFT}">${items
    .map(([colour, label]) => `<span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${colour};vertical-align:-1px;margin-right:6px"></span><span style="margin-right:16px">${label}</span>`)
    .join("")}</div>`;
}

export function canarySubject(digest: CanaryDigest) {
  return digest.lines.length
    ? `Spectra cost canary: ${digest.lines.length} to look at on ${digest.day}`
    : `Spectra cost canary: nothing to look at on ${digest.day}`;
}

export function renderCanaryEmail(digest: CanaryDigest) {
  const yesterday = digest.days.at(-1);
  const before = digest.days.slice(-8, -1).filter((day) => day.calls > 0);
  const average = before.length ? before.reduce((sum, day) => sum + day.calls, 0) / before.length : 0;
  const change = average && yesterday ? Math.round(((yesterday.calls - average) / average) * 100) : null;
  const verdict = digest.lines.length
    ? `${digest.lines.length} ${digest.lines.length === 1 ? "thing" : "things"} used more than their own work explains, or ran like a loop.`
    : "Everyone's use matched their own work, and no background job ran like a loop.";

  const tiles = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:8px 0;margin:0 -8px"><tr>
    ${tile(n(yesterday?.calls ?? 0), "Bridge calls", change === null ? undefined : `${change >= 0 ? "+" : "−"}${Math.abs(change)}% on the week's average`)}
    ${tile(String(yesterday?.computers ?? 0), "Computers syncing")}
    ${tile(`$${(digest.aiMonthMicros / 1_000_000).toFixed(2)}`, "AI spend this month")}
    ${tile(n(digest.connectorSends), "Notion and Google syncs", digest.jobsFlagged ? `${digest.jobsFlagged} job${digest.jobsFlagged === 1 ? "" : "s"} like a loop` : undefined)}
  </tr></table>`;

  const flagged = digest.lines.length
    ? section(
        "To look at",
        "Each one is also listed in Superadmin, under Costs.",
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${digest.lines
          .map(
            (line) => `<tr><td style="padding:10px 0;border-top:1px solid ${RULE}">
              <div style="font:600 13px/1.4 ${FONT};color:${INK}">${esc(line.who)}</div>
              <div style="font:400 13px/1.5 ${FONT};color:${SOFT}">${esc(line.text)}</div>
            </td></tr>`,
          )
          .join("")}</table>`,
      )
    : "";

  const computers = digest.computers.length
    ? section(
        "Busiest computers",
        "Calls to Spectra on the day, against what the files each one moved explain.",
        barRows(
          digest.computers.map((row) => ({
            label: row.name,
            value: row.calls,
            within: row.expected,
            note: row.calls > row.expected ? `${n(row.calls)} of ${n(row.expected)}` : n(row.calls),
          })),
        ) + legend([[SERIES, "Explained by its work"], [CRITICAL, "More than its work explains"]]),
      )
    : "";

  const jobs = digest.jobs.length
    ? section(
        "Busiest background jobs",
        "Runs in the last day. A job that failed says how often.",
        barRows(
          digest.jobs.map((job) => ({
            label: job.name,
            value: job.runs,
            within: job.runs - job.failures,
            note: job.failures ? `${n(job.runs)}, ${n(job.failures)} failed` : n(job.runs),
          })),
        ) + (digest.jobs.some((job) => job.failures) ? legend([[SERIES, "Succeeded"], [CRITICAL, "Failed"]]) : ""),
      )
    : "";

  const body = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr><td style="font:400 14px/1.5 ${FONT};color:${SOFT};padding:0 0 18px">Cost canary for ${shortDay(digest.day)}.</td></tr>
      <tr><td>${tiles}</td></tr>
      ${flagged}
      ${section("Bridge calls, last two weeks", "Every computer's calls to Spectra, by day. The day this report covers is in full colour.", callsByDay(digest.days))}
      ${computers}
      ${jobs}
      <tr><td style="padding:26px 0 8px;font:400 14px/1.5 ${FONT}">
        <a href="${esc(digest.adminUrl)}" style="color:${SERIES};font-weight:600;text-decoration:none">Open Costs in Superadmin</a>
      </td></tr>
    </table>`;
  return emailPage({
    preheader: verdict,
    title: verdict,
    body,
    footer: "Sent to Spectra's superadmins only when a day has something unexpected.",
    origin: digest.adminUrl,
    width: 640,
  });
}
