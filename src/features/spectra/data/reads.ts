/*
 * What each read of /api/spectra asks Convex for, and the shape it answers in.
 * Both sides use it: the browser asks Convex itself (data/direct-reads.ts), and
 * the route (src/app/api/spectra/route.ts) answers whoever can't.
 */

export type Ask = <Result = unknown>(name: string, args: Record<string, unknown>) => Promise<Result>;
type Params = Pick<URLSearchParams, "get" | "has">;
type Read = (params: Params, ask: Ask) => Promise<unknown>;

/** A request that can't be answered as asked: the caller's to correct. */
export class BadRead extends Error {}

const RESOURCE_TYPES = new Set(["workspace", "artifact", "agent", "folder", "work"]);
const MEMORY_STATUSES = ["proposed", "active", "disputed", "superseded", "expired"];
const MEMORY_SCOPES = ["private_global", "private_school", "workspace", "shared_artifact", "system"];

export function requireString(value: unknown, name: string) {
  if (typeof value !== "string" || value.trim().length === 0) {
    const label =
      name === "workspaceId"
        ? "Choose a space first."
        : name === "artifactId"
          ? "Choose a document or other artifact first."
          : name === "threadId"
            ? "Choose a thread first."
            : name === "action"
              ? "Choose an available Spectra action."
              : "A required selection is missing.";
    throw new Error(label);
  }
  return value.trim();
}

export function requireResourceType(value: unknown) {
  const type = requireString(value, "resourceType");
  if (!RESOURCE_TYPES.has(type)) throw new Error("Choose a shareable Spectra item.");
  return type;
}

export function isFunctionPathNotFound(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("FunctionPathNotFound") || message.includes("Could not find public function");
}

const text = (params: Params, key: string) => params.get(key) ?? undefined;
const flag = (params: Params, key: string) => params.get(key) === "true";
const number = (params: Params, key: string) => (params.has(key) ? Number(params.get(key)) : undefined);
const id = (params: Params, key: string) => requireString(params.get(key), key);
const listed = (params: Params, key: string, known: string[]) => (known.includes(params.get(key) ?? "") ? params.get(key)! : undefined);

function pageSize(params: Params, most?: number) {
  const limit = number(params, "limit");
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > (most ?? Infinity)))
    throw new BadRead(most ? `Choose a page size between 1 and ${most}.` : "Choose a positive whole-number page size.");
  return limit;
}

type GraphStep = { items: unknown[]; isDone: boolean; continueCursor: string | null };

/**
 * A catalog page can take several empty steps before it has anything to show
 * (Convex allows one paginated read per query, and owned work, each kind of
 * share and the final check are separate steps). They are taken here, so a page
 * gets the first rows, the end, or where a long scan got to.
 */
async function scanGraph(ask: Ask, name: string, args: Record<string, unknown>) {
  const started = Date.now();
  let page = await ask<GraphStep>(name, args);
  for (let step = 1; step < 12 && !page.items.length && !page.isDone && page.continueCursor && Date.now() - started < 2_500; step++)
    page = await ask<GraphStep>(name, { ...args, cursor: page.continueCursor });
  return page;
}

const notifications = (name: string): Read => async (params, ask) => ({
  notifications: await ask(name, { unreadOnly: flag(params, "unreadOnly"), limit: number(params, "limit") }),
});

export const READS: Readonly<Record<string, Read>> = {
  workspaceMetadata: (params, ask) => ask("catalogGraph:workspaceMetadata", { workspaceId: id(params, "workspaceId") }),
  agentGraphPage: (params, ask) => scanGraph(ask, "catalogGraph:listAgents", { cursor: text(params, "cursor") }),
  artifactGraphPage: async (params, ask) =>
    scanGraph(ask, "catalogGraph:listArtifacts", {
      cursor: text(params, "cursor"),
      limit: pageSize(params, 24),
      search: text(params, "search"),
      status: text(params, "status"),
      blueprintKey: text(params, "blueprintKey"),
      placement: params.get("placement") ?? "all",
    }),
  workspaceGraphPage: async (params, ask) =>
    scanGraph(ask, "catalogGraph:listWorkspaces", {
      cursor: text(params, "cursor"),
      limit: pageSize(params, 24),
      search: text(params, "search"),
      includeArchived: flag(params, "includeArchived"),
    }),
  artifactPage: async (params, ask) => {
    const scope = params.get("scope") ?? "school";
    if (scope !== "school" && scope !== "owned") throw new BadRead("Choose Your artifact or the school catalog.");
    return ask("spectraArtifacts:listPage", {
      limit: pageSize(params),
      cursor: text(params, "cursor"),
      search: text(params, "search"),
      scope,
      status: text(params, "status"),
      blueprintKey: text(params, "blueprintKey"),
      placement: params.get("placement") ?? "all",
    });
  },
  workspacePage: async (params, ask) =>
    ask("spectraWorkspaces:listPage", {
      limit: pageSize(params),
      cursor: text(params, "cursor"),
      search: text(params, "search"),
      includeArchived: flag(params, "includeArchived"),
    }),
  workspaces: async (params, ask) => ({ workspaces: await ask("spectraWorkspaces:list", { includeArchived: flag(params, "includeArchived") }) }),
  exportWorkspaceManifest: async (params, ask) => ask("spectraWorkspaces:exportPortableManifest", { workspaceId: id(params, "workspaceId") }),
  artifacts: async (params, ask) => ({
    artifacts: await ask("spectraArtifacts:list", {
      status: text(params, "status"),
      blueprintKey: text(params, "blueprintKey"),
      placement: params.get("placement") ?? "all",
      search: text(params, "search"),
      limit: number(params, "limit"),
    }),
  }),
  flashcardStudy: async (params, ask) => ask("flashcardStudy:list", { artifactId: id(params, "artifactId") }),
  quizPracticeAttempts: async (params, ask) => ({
    attempts: await ask("quizPractice:listMine", { artifactId: id(params, "artifactId"), limit: number(params, "limit") }),
  }),
  quizResponseSummary: async (params, ask) => ask("quizPractice:aggregateForOwner", { artifactId: id(params, "artifactId") }),
  artifactUserState: async (params, ask) => ask("artifactUserStates:get", { artifactId: id(params, "artifactId"), kind: "timetable" }),
  shareInvitations: async (_params, ask) => ({ invitations: await ask("authority:listIncomingInvitations", {}) }),
  notificationCenter: (params, ask) => ask("notificationCenter:listMine", { unreadOnly: flag(params, "unreadOnly"), limit: number(params, "limit") ?? 30 }),
  schoolMembers: async (params, ask) => ({
    members: await ask("memberships:searchSchoolMembers", { search: params.get("search") ?? "", limit: number(params, "limit") }),
  }),
  shareState: async (params, ask) => ({
    shares: await ask("authority:shareState", { resourceType: requireResourceType(params.get("resourceType")), resourceId: id(params, "resourceId") }),
  }),
  publicLinks: async (params, ask) => ({
    publicLinks: await ask("authority:listPublicLinks", { resourceType: requireResourceType(params.get("resourceType")), resourceId: id(params, "resourceId") }),
  }),
  artifactInheritedAudience: async (params, ask) => ({ audience: await ask("authority:artifactInheritedAudience", { artifactId: id(params, "artifactId") }) }),
  artifactAccessRequests: async (params, ask) => ({
    requests: await ask("artifactAccessRequests:listForSource", { sourceArtifactId: id(params, "artifactId") }),
  }),
  regionClaims: async (params, ask) => ({
    claims: await ask("regionClaims:listForArtifact", { artifactId: id(params, "artifactId"), includeResolved: flag(params, "includeResolved") }),
  }),
  artifactComments: async (params, ask) => ({
    comments: await ask("artifactComments:list", {
      artifactId: id(params, "artifactId"),
      includeResolved: flag(params, "includeResolved"),
      limit: number(params, "limit"),
    }),
  }),
  artifactCommentPreference: async (params, ask) => ask("artifactComments:notificationPreference", { artifactId: id(params, "artifactId") }),
  artifactCommentNotifications: notifications("artifactComments:listNotifications"),
  plannerReminderNotifications: notifications("plannerReminders:listMine"),
  timetableReminderNotifications: notifications("timetableReminders:listMine"),
  /* With the stamp of the copy the reader holds (data/kept-bodies.ts), an unchanged
     artifact answers `same` and no body. The stamp is written first, where it is read. */
  artifact: async (params, ask) => {
    const have = text(params, "have");
    if (!have && !params.has("stamped")) return { artifact: await ask("spectraArtifacts:get", { artifactId: id(params, "artifactId") }) };
    const { stamp, artifact } = await ask<{ stamp: string; artifact: unknown }>("spectraArtifacts:getUnlessSame", { artifactId: id(params, "artifactId"), have });
    return artifact === null ? { stamp, same: true } : { stamp, artifact };
  },
  workspace: async (params, ask) => {
    const workspaceId = params.get("workspaceId");
    if (!workspaceId) throw new BadRead("Choose a space first.");
    const workspace = await ask("orgTree:listWorkspaceContentsPublic", { workspaceId, includeDetails: false });
    if (!workspace) throw new BadRead("Space not found");
    return { workspace };
  },
  resultCards: async (params, ask) => ({
    resultCards: await ask("spectraRuns:listResultCards", {
      surface: text(params, "surface"),
      workspaceId: text(params, "workspaceId"),
      artifactId: text(params, "artifactId"),
      includeHidden: flag(params, "includeHidden"),
      limit: number(params, "limit"),
    }).catch((error) => {
      if (isFunctionPathNotFound(error)) return [];
      throw error;
    }),
  }),
  runTabs: async (params, ask) => ({
    runTabs: await ask("spectraRuns:listTabs", {
      includeHidden: flag(params, "includeHidden"),
      limit: number(params, "limit"),
      threadId: text(params, "threadId"),
      workspaceId: text(params, "workspaceId"),
      artifactId: text(params, "artifactId"),
      surface: text(params, "surface"),
      since: number(params, "since"),
    }),
  }),
  runEvents: async (params, ask) => ({ events: await ask("spectraRuns:listEvents", { runId: id(params, "runId"), after: number(params, "after") }) }),
  runDetail: async (params, ask) => ask("spectraRuns:get", { runId: id(params, "runId") }),
  artifactVersions: async (params, ask) =>
    ask("spectraArtifacts:listVersions", { artifactId: id(params, "artifactId"), limit: pageSize(params), cursor: text(params, "cursor") }),
  artifactVersion: async (params, ask) => ({
    version: await ask("spectraArtifacts:getVersion", { artifactId: id(params, "artifactId"), versionId: id(params, "versionId") }),
  }),
  agentReleases: async (params, ask) => ({ releases: await ask("spectraArtifacts:listAgentReleases", { agentId: id(params, "agentId") }) }),
  agentEvalRuns: async (params, ask) => ask("agents:evalRuns", { agentId: id(params, "agentId"), limit: number(params, "limit") }),
  agentBench: async (params, ask) => {
    const agentId = id(params, "agentId");
    const [cases, runs, release, history] = await Promise.all([
      ask("agents:benchCases", { agentId }),
      ask("agents:benchRuns", { agentId }),
      ask("spectraArtifacts:agentBenchRelease", { agentId }),
      ask<Array<{ releaseNumber: number; status: string; rollout?: string; publishedAt: number }>>("spectraArtifacts:listAgentReleases", { agentId }),
    ]);
    // Every release the draft can be compared with, newest first, without
    // the ids and notes the bench has no use for.
    const releases = (history ?? []).map((entry) => ({
      releaseNumber: entry.releaseNumber,
      status: entry.status,
      ...(entry.rollout ? { rollout: entry.rollout } : {}),
      publishedAt: entry.publishedAt,
    }));
    return { cases, runs, release, releases };
  },
  agentResourceHealth: async (params, ask) => ({ resources: await ask("spectraArtifacts:agentResourceHealth", { agentId: id(params, "agentId") }) }),
  agentAnalytics: async (params, ask) => ({ analytics: await ask("agents:analytics", { agentId: id(params, "agentId") }) }),
  installedAgents: async (_params, ask) => ({ agents: await ask("spectraArtifacts:listInstalledAgents", {}) }),
  publicAgents: async (params, ask) => ({
    agents: await ask("spectraArtifacts:listPublicAgents", { search: params.get("search")?.trim() || undefined, limit: number(params, "limit") }),
  }),
  artifactLinks: async (params, ask) => ({
    links: await ask("spectraArtifactLinks:listForArtifact", { artifactId: id(params, "artifactId"), limit: 24 }),
  }),
  artifactEmbed: async (params, ask) => ({ embed: await ask("artifactEmbeds:getProjection", { embedId: id(params, "embedId") }) }),
  search: async (params, ask) => {
    const search = id(params, "search").slice(0, 160);
    const [artifacts, workspaces] = await Promise.all([
      ask("spectraArtifacts:list", { placement: "all", search, limit: 30 }),
      ask<Array<{ title?: string; description?: string }>>("spectraWorkspaces:list", { includeArchived: false, limit: 60 }),
    ]);
    const needle = search.toLowerCase();
    return {
      artifacts,
      workspaces: workspaces
        .filter((workspace) => `${workspace.title ?? ""} ${workspace.description ?? ""}`.toLowerCase().includes(needle))
        .slice(0, 12),
    };
  },
  threads: (params, ask) =>
    ask("spectraThreads:list", {
      includeArchived: flag(params, "includeArchived"),
      limit: number(params, "limit"),
      cursor: params.get("cursor") || undefined,
      brief: flag(params, "brief") || undefined,
    }),
  threadsAboutWork: async (params, ask) => ask("spectraThreads:aboutWork", { artifactId: id(params, "artifactId") }),
  thread: async (params, ask) => ask("spectraThreads:get", { threadId: id(params, "threadId") }),
  threadActiveExecution: async (params, ask) => ({
    activeExecution: await ask("spectraThreads:getActiveExecution", { threadId: id(params, "threadId") }),
  }),
  threadMessages: async (params, ask) =>
    ask("spectraThreads:listMessages", { threadId: id(params, "threadId"), before: params.get("before") || undefined, limit: number(params, "limit") }),
  threadRunTrace: async (params, ask) =>
    ask("spectraThreads:getRunTrace", {
      threadId: id(params, "threadId"),
      runId: id(params, "runId"),
      family: params.get("family") || undefined,
      eventAfter: number(params, "eventAfter"),
      operationsBefore: params.get("operationsBefore") || undefined,
      cardsBefore: params.get("cardsBefore") || undefined,
      eventsCursor: params.get("eventsCursor") || undefined,
      skipOperations: flag(params, "skipOperations") || undefined,
      skipCards: flag(params, "skipCards") || undefined,
      skipEvents: flag(params, "skipEvents") || undefined,
      includeArtifacts: flag(params, "includeArtifacts") || undefined,
      limit: number(params, "limit"),
    }),
  memory: (params, ask) =>
    ask("memory:listMine", {
      search: params.get("search")?.trim() || undefined,
      status: listed(params, "status", MEMORY_STATUSES),
      scope: listed(params, "scope", MEMORY_SCOPES),
      claimType: params.get("claimType")?.trim() || undefined,
      limit: number(params, "limit"),
    }),
  memoryExport: async (_params, ask) => {
    const [notes, earlier] = await Promise.all([ask("spectraMemory:exportFiles", {}), ask("memory:exportMine", {})]);
    return { notes, earlier };
  },
  memoryFiles: (_params, ask) => ask("spectraMemory:head", {}),
  memoryTopic: (params, ask) => ask("spectraMemory:readTopic", { slug: params.get("slug") ?? "" }),
  profile: async (_params, ask) => {
    // Who the person is, as Spectra tells its AI: the profile page shows exactly that.
    const [me, workspaces] = await Promise.all([
      ask("identity:profile", {}),
      ask<Array<Record<string, unknown>>>("spectraWorkspaces:list", { includeArchived: false, limit: 60 }).catch(() => []),
    ]);
    const places = (Array.isArray(workspaces) ? workspaces : [])
      .filter((workspace) => workspace.accessLevel === undefined || workspace.accessLevel === "modify")
      .map((workspace) => ({
        id: String(workspace._id),
        title: typeof workspace.title === "string" && workspace.title.trim() ? workspace.title.trim().slice(0, 120) : "Untitled",
        isClass: typeof workspace.isClass === "boolean" ? workspace.isClass : workspace.starterKey === "managebac-class",
      }));
    return { me, places };
  },
  overview: async (params, ask) => {
    const asked = text(params, "workspaceId");
    const includeCatalog = Boolean(asked) || params.get("includeCatalog") !== "false";
    const includeRuns = params.get("includeRuns") !== "false";
    const opening = asked ? ask<{ workspace: { _id: string } } | null>("orgTree:listWorkspaceContentsPublic", { workspaceId: asked, includeDetails: false }) : null;
    // An address can name a workspace that is gone; its cards are only asked for once it is found.
    const cards = async () => {
      const found = await opening;
      return ask("spectraRuns:listResultCards", { workspaceId: found ? String(found.workspace._id) : undefined, includeHidden: false, limit: 20 }).catch((error) => {
        if (isFunctionPathNotFound(error)) return [];
        throw error;
      });
    };
    const [workspaces, workspace, artifacts, runs, resultCards] = await Promise.all([
      includeCatalog ? ask("spectraWorkspaces:list", { includeArchived: false, limit: 30 }) : [],
      opening,
      includeCatalog ? ask("spectraArtifacts:list", { placement: "all", limit: 60 }) : [],
      includeRuns ? ask("spectraRuns:listRecent", { limit: 12 }) : [],
      includeRuns ? cards() : [],
    ]);
    return { workspaces, selectedWorkspaceId: workspace ? String(workspace.workspace._id) : undefined, workspace, artifacts, runs, resultCards };
  },
};
