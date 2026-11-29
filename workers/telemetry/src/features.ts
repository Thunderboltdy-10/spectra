/*
 * Which feature a Convex function serves, from its module (09, "Costs": by
 * feature). Coarse on purpose: Phase 9 refines it with the feature view.
 */

const FEATURES: Array<[RegExp, string]> = [
  [/^(spectraRuns|spectraRunContinuations|spectraThreads|spectraOperations|spectraAi|aiCost|memory|nativeAi)/, "ai_chat"],
  [/^(collaboration|artifactLive|spectraArtifact|artifact|changeGroups|replica)/, "editing"],
  [/^(bridge|cloudSync|cloudConnections|deviceMoves|deviceWorks|fileCatchUp|nativeReconciliation|syncPolicy|payload)/, "sync"],
  [/^(mail|inbox|email)/i, "mail"],
  [/^(calendar|planner|timetable|schedule)/i, "calendar"],
  [/^(orgTree|orgNode|library)/, "library"],
  [/^(managebac|school)/i, "school"],
  [/^(administration|analytics|costCanary|sweeper|crons|retention|platform)/, "platform"],
];

export function featureOf(path: string) {
  const module = path.replace(/^(GET|POST|PUT|PATCH|DELETE|OPTIONS) /, "").split(/[:/]/)[0] ?? "";
  for (const [pattern, feature] of FEATURES) if (pattern.test(module)) return feature;
  return "other";
}
