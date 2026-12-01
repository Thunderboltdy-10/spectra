/*
 * Every number an admin or account page shows takes an id from here
 * (docs/workspace/09-admin.md, "The registry and the fixes"): what it
 * measures, its unit, where it comes from and the day it was first measured.
 * Before that day, or with no data, its card says "Not measured yet", never 0.
 * A test fails on an entry no card uses and on a card without an id.
 */

export type MetricScope = "account_private" | "school_aggregate" | "platform_aggregate";
export type MetricUnit = "count" | "percent" | "bytes" | "tokens" | "milliseconds" | "minutes" | "dollars";
export type MetricSource = "Cloudflare telemetry" | "Convex records" | "Convex totals" | "Convex counters";

export type SpectraMetricDefinition = {
  id: string;
  /** What the number is, in a few words. */
  label: string;
  /** How it is counted, in a sentence. */
  measure: string;
  unit: MetricUnit;
  source: MetricSource;
  scope: MetricScope;
  /** YYYY-MM-DD, or "always" for counts read from records that were always kept. */
  firstMeasured: string | "always";
};

/** The day usage meters became log lines summed by the telemetry Worker (06). */
const TELEMETRY_FROM = "2026-11-29";

const records = (id: string, label: string, measure: string, scope: MetricScope, unit: MetricUnit = "count") =>
  ({ id, label, measure, unit, source: "Convex records", scope, firstMeasured: "always" }) as const;

export const SPECTRA_METRIC_REGISTRY = [
  // Analytics (a person's own)
  records("account.work_created", "Artifacts made", "Artifacts the person created in the range, not counting deleted ones.", "account_private"),
  records("account.active_workspaces", "Workspaces in use", "Active workspaces with something changed in the range.", "account_private"),
  records("account.ai_runs", "Asked Spectra", "AI requests the person started in the range.", "account_private"),
  records("account.ai_completion_rate", "Finished", "Requests that completed, of those that ended.", "account_private", "percent"),
  { id: "account.model_tokens", label: "AI use", measure: "Tokens read and written by the person's AI, by calendar month.", unit: "tokens", source: "Convex totals", scope: "account_private", firstMeasured: TELEMETRY_FROM },
  { id: "account.collaboration_bytes", label: "Live editing", measure: "Bytes the collaboration service passed for the person.", unit: "bytes", source: "Cloudflare telemetry", scope: "account_private", firstMeasured: TELEMETRY_FROM },

  // School admin
  records("school.members", "Members", "Active members whose account is active.", "school_aggregate"),
  records("school.invitations", "Waiting to join", "Invitations not accepted yet.", "school_aggregate"),
  records("school.class_workspaces", "Classes", "Class workspaces from ManageBac.", "school_aggregate"),
  records("school.feedback_new", "New feedback", "Feedback reports nobody has read.", "school_aggregate"),
  records("school.stored_artifacts", "Artifacts", "Artifacts the school holds now, counted up to a cap.", "school_aggregate"),
  records("school.stored_tasks", "Tasks", "Tasks the school holds now, counted up to a cap.", "school_aggregate"),
  { id: "school.stored_files", label: "Files", measure: "The running balance of the school's uploads, imported originals and pictures.", unit: "bytes", source: "Convex totals", scope: "school_aggregate", firstMeasured: "always" },
  records("school.shared_agents", "Shared agents", "Agents shared with the school.", "school_aggregate"),
  records("school.agent_uses", "Times used", "Times the school's agents were used in the last 30 days.", "school_aggregate"),
  records("school.agent_ratings", "Ratings given", "Ratings given to the school's agents.", "school_aggregate"),
  records("school.agent_checks", "Checks passed", "Evaluations the agents' makers wrote that passed.", "school_aggregate"),

  // Usage meters, for one school or every school (USAGE_METERS)
  { id: "meter.model_input_tokens", label: "AI reading", measure: "Tokens the AI read to answer.", unit: "tokens", source: "Cloudflare telemetry", scope: "school_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "meter.model_output_tokens", label: "AI writing", measure: "Tokens the AI wrote back.", unit: "tokens", source: "Cloudflare telemetry", scope: "school_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "meter.storage_bytes", label: "Files added", measure: "Bytes of uploads and imports added, less files removed.", unit: "bytes", source: "Cloudflare telemetry", scope: "school_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "meter.bandwidth_bytes", label: "Files sent", measure: "Bytes of files opened, downloaded and shared.", unit: "bytes", source: "Cloudflare telemetry", scope: "school_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "meter.collaboration_bytes", label: "Live editing", measure: "Bytes passed between people editing together.", unit: "bytes", source: "Cloudflare telemetry", scope: "school_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "meter.render_milliseconds", label: "Previews and exports", measure: "Time spent building previews and exported files.", unit: "milliseconds", source: "Cloudflare telemetry", scope: "school_aggregate", firstMeasured: TELEMETRY_FROM },

  // Superadmin
  { id: "platform.files_kept", label: "Files kept", measure: "Every school's running file balance, now.", unit: "bytes", source: "Convex totals", scope: "platform_aggregate", firstMeasured: "always" },
  records("platform.open_incidents", "Open incidents", "Incidents not marked fixed.", "platform_aggregate"),
  records("platform.integration_problems", "ManageBac problems", "Schools whose ManageBac connection is stopped or partly working.", "platform_aggregate"),
  { id: "platform.failed_runs_24h", label: "Failed AI turns", measure: "AI turns that failed in the last 24 hours.", unit: "count", source: "Convex counters", scope: "platform_aggregate", firstMeasured: "always" },
  records("platform.open_requests", "Waiting schools", "School requests not answered.", "platform_aggregate"),

  // Superadmin › Activity (one person's week, packed per day in accountActivity)
  records("activity.here_now", "Online now", "People seen in the last few minutes.", "platform_aggregate"),
  records("activity.today", "Today", "People seen today.", "platform_aggregate"),
  records("activity.this_week", "This week", "People seen in the last seven days.", "platform_aggregate"),
  records("activity.came_back", "Came back", "Of last week's people, those here this week too.", "platform_aggregate", "percent"),
  records("activity.time_each", "Time each", "A person's week in Spectra, on average.", "platform_aggregate", "minutes"),
  records("activity.waiting_to_join", "Waiting to join", "Invitations not accepted yet.", "platform_aggregate"),
  records("activity.teachers", "Teachers", "Teachers here this week, of all teachers.", "platform_aggregate"),
  { id: "activity.answers_worked", label: "Answers that worked", measure: "AI turns in the last 30 days that did not fail.", unit: "percent", source: "Convex counters", scope: "platform_aggregate", firstMeasured: "always" },

  // Superadmin › a school's page
  records("school_detail.people", "People", "Active members of the school.", "platform_aggregate"),
  records("school_detail.active_month", "Active this month", "Members seen this month.", "platform_aggregate"),
  records("school_detail.waiting_to_join", "Waiting to join", "The school's pending invitations.", "platform_aggregate"),
  records("school_detail.messages_month", "School messages", "Messages the school sent this month.", "platform_aggregate"),

  // Superadmin › Costs
  { id: "costs.month_so_far", label: "This month so far", measure: "Spectra's measured cost in the month, every service together.", unit: "dollars", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "costs.month_end", label: "By the month's end", measure: "The month so far at its pace, to the month's last day.", unit: "dollars", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "costs.per_person", label: "Per active person", measure: "The month's cost divided by the people measured in it.", unit: "dollars", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "costs.own_subscriptions", label: "Own AI subscriptions", measure: "What people's own AI subscriptions would have cost Spectra; never counted above.", unit: "dollars", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },

  // Superadmin › Costs, the spread and the projections
  { id: "costs.person_median", label: "Half cost less than", measure: "The middle person's measured cost in the range.", unit: "dollars", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "costs.person_p90", label: "Nine in ten cost less than", measure: "The 90th percentile of a person's measured cost in the range.", unit: "dollars", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "costs.person_p99", label: "Almost everyone costs less than", measure: "The 99th percentile of a person's measured cost in the range.", unit: "dollars", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "costs.at_1000", label: "At 1,000 people", measure: "The month's pace per person, times a thousand people.", unit: "dollars", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "costs.at_10000", label: "At 10,000 people", measure: "The month's pace per person, times ten thousand people.", unit: "dollars", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },

  // Superadmin › Speed
  { id: "speed.functions", label: "Functions measured", measure: "Convex functions that ran in the range, from Convex's log stream.", unit: "count", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "speed.room_time", label: "Live editing rooms", measure: "Time collaboration rooms were open, summed.", unit: "minutes", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },
  { id: "speed.room_cost", label: "Live editing cost", measure: "What the open rooms and their bytes cost.", unit: "dollars", source: "Cloudflare telemetry", scope: "platform_aggregate", firstMeasured: TELEMETRY_FROM },
] as const satisfies readonly SpectraMetricDefinition[];

export type MetricId = (typeof SPECTRA_METRIC_REGISTRY)[number]["id"];

const BY_ID = new Map<string, SpectraMetricDefinition>(SPECTRA_METRIC_REGISTRY.map((metric) => [metric.id, metric]));

export function metricDefinition(id: MetricId | string): SpectraMetricDefinition {
  const definition = BY_ID.get(id);
  if (!definition) throw new Error(`Unregistered displayed metric: ${id}`);
  return definition;
}

/** A range ending before the metric's first day has nothing to show. */
export function measuredBy(definition: SpectraMetricDefinition, asOf: string | undefined) {
  return definition.firstMeasured === "always" || !asOf || asOf >= definition.firstMeasured;
}
