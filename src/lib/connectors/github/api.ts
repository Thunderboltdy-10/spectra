import "server-only";

import { GITHUB_ENDED, GITHUB_NOT_CONNECTED, githubOf, headersFor, type GitHubHold } from "./sign-in";

/*
 * What Spectra asks GitHub for a person. Everything here runs on the server
 * with the person's own key, so GitHub itself decides what they may do.
 */

const API = "https://api.github.com";
const TIMEOUT_MS = 25_000;
const NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

export const isRepository = (name: unknown): name is string => typeof name === "string" && NAME.test(name) && !/\/\.{1,2}$/.test(name);
const at = (repository: string) => {
  if (!isRepository(repository)) throw new Error("GITHUB_CONFLICT: That isn’t the name of a repository.");
  return `/repos/${repository}`;
};

export class GitHubError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** GitHub's own reason, made into a sentence a person can act on. */
function why(status: number, said: { message?: string; errors?: Array<{ message?: string; field?: string; code?: string }> }, headers: Headers) {
  if (status === 403 && headers.get("x-ratelimit-remaining") === "0") return "GITHUB_UNAVAILABLE: GitHub wants a pause. Try again in a few minutes.";
  if (status === 403) return "GITHUB_FORBIDDEN: Spectra may not do that there. Choose the repository for Spectra at GitHub, then try again.";
  if (status === 404) return "GITHUB_NOT_FOUND: GitHub doesn’t show that to Spectra. Choose the repository for Spectra at GitHub, then try again.";
  const first = said.errors?.find((error) => error.message)?.message;
  return `GITHUB_CONFLICT: GitHub said no: ${(first ?? said.message ?? "it gave no reason").slice(0, 300)}`;
}

export function githubClient(hold: GitHubHold) {
  async function request<T>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown, raw = false): Promise<T> {
    let key = await hold.key();
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(`${API}${path}`, {
        method,
        headers: { ...headersFor(key), ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }).catch(() => null);
      if (!response) {
        // Only a question is safe to ask again: what was sent may have arrived.
        if (method === "GET" && attempt === 0) continue;
        throw new Error("GITHUB_UNAVAILABLE: GitHub couldn’t be reached. Try again.");
      }
      if (response.ok) return (raw ? await response.text() : response.status === 204 ? null : await response.json()) as T;
      if (response.status === 401) {
        if (attempt > 0) throw new Error(GITHUB_ENDED);
        key = await hold.refused();
        continue;
      }
      if (response.status >= 500 && method === "GET" && attempt === 0) continue;
      throw new GitHubError(response.status, why(response.status, (await response.json().catch(() => ({}))) as { message?: string }, response.headers));
    }
  }
  return { request, person: hold.person };
}
export type GitHubClient = ReturnType<typeof githubClient>;

export async function ownGitHub(accountId: string): Promise<GitHubClient> {
  const hold = await githubOf(accountId);
  if (!hold) throw new Error(GITHUB_NOT_CONNECTED);
  return githubClient(hold);
}

type RawRepo = { full_name: string; private: boolean; description: string | null; default_branch: string; pushed_at: string | null; updated_at: string; html_url: string; archived?: boolean };
export type Repository = { name: string; private: boolean; description: string | null; branch: string; updatedAt: number; url: string };
const repositoryOf = (raw: RawRepo): Repository => ({ name: raw.full_name, private: raw.private, description: raw.description, branch: raw.default_branch, updatedAt: Date.parse(raw.pushed_at ?? raw.updated_at) || 0, url: raw.html_url });

const PAGE = 100;
const PAGES = 5;

/** The repositories the person chose for Spectra, the last changed first. */
export async function repositories(github: GitHubClient): Promise<Repository[]> {
  const { installations } = await github.request<{ installations: Array<{ id: number }> }>("GET", `/user/installations?per_page=${PAGE}`);
  const lists = await Promise.all(installations.slice(0, 20).map(async ({ id }) => {
    const found: RawRepo[] = [];
    for (let page = 1; page <= PAGES; page += 1) {
      const got = await github.request<{ total_count: number; repositories: RawRepo[] }>("GET", `/user/installations/${id}/repositories?per_page=${PAGE}&page=${page}`);
      found.push(...got.repositories);
      if (got.repositories.length < PAGE) break;
    }
    return found;
  }));
  return lists.flat().filter((raw) => !raw.archived).map(repositoryOf).sort((a, b) => b.updatedAt - a.updatedAt);
}

export const readRepository = async (github: GitHubClient, name: string) => repositoryOf(await github.request<RawRepo>("GET", at(name)));

/** Private unless the person said otherwise, on a card or in the dialog. */
export const createRepository = async (github: GitHubClient, input: { name: string; private: boolean; description?: string }) =>
  repositoryOf(await github.request<RawRepo>("POST", "/user/repos", { name: input.name, private: input.private, ...(input.description ? { description: input.description.slice(0, 300) } : {}) }));

export const setVisibility = (github: GitHubClient, name: string, open: boolean) => github.request<RawRepo>("PATCH", at(name), { private: !open }).then(repositoryOf);

type RawPull = { number: number; html_url: string; title: string; body: string | null; draft?: boolean; state: "open" | "closed"; merged_at: string | null; head: { sha: string; ref: string }; base: { ref: string } };
type CheckRun = { id: number; name: string; status: string; conclusion: string | null; html_url: string | null; output?: { title?: string | null; summary?: string | null } };
export type Pull = { number: number; url: string; title: string; draft: boolean; state: "open" | "closed" | "merged"; from: string; into: string; checks: { failed: number; waiting: number; passed: number } };

const FAILED = new Set(["failure", "timed_out", "startup_failure", "action_required", "cancelled"]);
const runsOf = async (github: GitHubClient, name: string, ref: string) => (await github.request<{ check_runs: CheckRun[] }>("GET", `${at(name)}/commits/${encodeURIComponent(ref)}/check-runs?per_page=100`)).check_runs;
export const countChecks = (runs: readonly Pick<CheckRun, "status" | "conclusion">[]) => ({
  failed: runs.filter((run) => run.status === "completed" && FAILED.has(run.conclusion ?? "")).length,
  waiting: runs.filter((run) => run.status !== "completed").length,
  passed: runs.filter((run) => run.status === "completed" && run.conclusion === "success").length,
});

async function pullOf(github: GitHubClient, name: string, raw: RawPull): Promise<Pull> {
  // Without the right to read checks, the pull request still shows.
  const checks = await runsOf(github, name, raw.head.sha).then(countChecks, () => ({ failed: 0, waiting: 0, passed: 0 }));
  return { number: raw.number, url: raw.html_url, title: raw.title, draft: raw.draft ?? false, state: raw.merged_at ? "merged" : raw.state, from: raw.head.ref, into: raw.base.ref, checks };
}

/** The open pull request of a branch, if it has one. */
export async function pullOfBranch(github: GitHubClient, name: string, branch: string): Promise<Pull | null> {
  const [raw] = await github.request<RawPull[]>("GET", `${at(name)}/pulls?state=open&head=${encodeURIComponent(`${name.split("/")[0]}:${branch}`)}&per_page=1`);
  return raw ? await pullOf(github, name, raw) : null;
}

/** At the end of a pull request, once, when the person wants Spectra named. */
export const CODED_IN = "Coded in [Spectra](https://spectra.ink)";
export const signed = (body: string, together: boolean) => {
  const plain = body.replace(CODED_IN, "").trimEnd();
  return together ? `${plain}${plain ? "\n\n" : ""}${CODED_IN}` : plain;
};

export const openPull = async (github: GitHubClient, name: string, input: { title: string; body: string; from: string; into: string; draft?: boolean }) =>
  pullOf(github, name, await github.request<RawPull>("POST", `${at(name)}/pulls`, { title: input.title, body: input.body, head: input.from, base: input.into, ...(input.draft ? { draft: true } : {}) }));

export const updatePull = async (github: GitHubClient, name: string, number: number, input: { title?: string; body?: string; state?: "open" | "closed" }) =>
  pullOf(github, name, await github.request<RawPull>("PATCH", `${at(name)}/pulls/${number}`, input));

export const mergePull = (github: GitHubClient, name: string, number: number) => github.request<{ merged: boolean }>("PUT", `${at(name)}/pulls/${number}/merge`, {});
export const deleteBranch = (github: GitHubClient, name: string, branch: string) => github.request<null>("DELETE", `${at(name)}/git/refs/heads/${branch.split("/").map(encodeURIComponent).join("/")}`);

/** The end of a log is where it says what went wrong. Colours and the time before each line go. */
export const endOfLog = (log: string, most = 6_000) => log.replace(/\u001b\[[0-9;]*m/g, "").replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /gm, "").trimEnd().slice(-most);

export type Check = { name: string; state: "waiting" | "passed" | "failed" | "other"; url: string | null; why?: string };

/** The checks of a branch or a commit, with why each one that failed did. */
export async function readChecks(github: GitHubClient, name: string, ref: string): Promise<Check[]> {
  const runs = await runsOf(github, name, ref);
  let explained = 0;
  return await Promise.all(runs.map(async (run): Promise<Check> => {
    const state = run.status !== "completed" ? "waiting" : run.conclusion === "success" ? "passed" : FAILED.has(run.conclusion ?? "") ? "failed" : "other";
    if (state !== "failed" || explained >= 4) return { name: run.name, state, url: run.html_url };
    explained += 1;
    // A check of GitHub's own Actions has a log, by the same number. Others say it in their summary.
    const log = await github.request<string>("GET", `${at(name)}/actions/jobs/${run.id}/logs`, undefined, true).catch(() => null);
    const words = log ? endOfLog(log) : [run.output?.title, run.output?.summary].filter(Boolean).join("\n").slice(0, 4_000);
    return { name: run.name, state, url: run.html_url, ...(words ? { why: words } : {}) };
  }));
}

type RawIssue = { number: number; title: string; body: string | null; state: "open" | "closed"; html_url: string; user: { login: string } | null; comments: number; updated_at: string; labels: Array<{ name: string } | string>; pull_request?: unknown };
export type Issue = { number: number; title: string; body: string; state: "open" | "closed"; url: string; by: string; comments: number; updatedAt: string; labels: string[] };
const issueOf = (raw: RawIssue): Issue => ({ number: raw.number, title: raw.title, body: (raw.body ?? "").slice(0, 8_000), state: raw.state, url: raw.html_url, by: raw.user?.login ?? "", comments: raw.comments, updatedAt: raw.updated_at, labels: raw.labels.map((label) => (typeof label === "string" ? label : label.name)) });

export const readIssues = async (github: GitHubClient, name: string, state: "open" | "closed" | "all" = "open") =>
  (await github.request<RawIssue[]>("GET", `${at(name)}/issues?state=${state}&per_page=50&sort=updated`)).filter((raw) => !raw.pull_request).map(issueOf);

export async function readIssue(github: GitHubClient, name: string, number: number) {
  const [raw, comments] = await Promise.all([
    github.request<RawIssue>("GET", `${at(name)}/issues/${number}`),
    github.request<Array<{ user: { login: string } | null; body: string | null; created_at: string }>>("GET", `${at(name)}/issues/${number}/comments?per_page=50`),
  ]);
  return { ...issueOf(raw), said: comments.map((comment) => ({ by: comment.user?.login ?? "", at: comment.created_at, text: (comment.body ?? "").slice(0, 4_000) })) };
}

export const createIssue = async (github: GitHubClient, name: string, input: { title: string; body?: string }) => issueOf(await github.request<RawIssue>("POST", `${at(name)}/issues`, input));
export const updateIssue = async (github: GitHubClient, name: string, number: number, input: { title?: string; body?: string; state?: "open" | "closed" }) => issueOf(await github.request<RawIssue>("PATCH", `${at(name)}/issues/${number}`, input));
export const commentIssue = (github: GitHubClient, name: string, number: number, body: string) => github.request<{ html_url: string }>("POST", `${at(name)}/issues/${number}/comments`, { body });

/** One file as GitHub has it, or the names in a folder. */
export async function readPath(github: GitHubClient, name: string, path: string, ref?: string) {
  const clean = path.split("/").filter((part) => part && part !== "." && part !== "..").map(encodeURIComponent).join("/");
  const got = await github.request<Array<{ name: string; type: string; size: number }> | { type: string; size: number; encoding?: string; content?: string }>("GET", `${at(name)}/contents/${clean}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`);
  if (Array.isArray(got)) return { entries: got.map(({ name: entry, type, size }) => ({ name: entry, folder: type === "dir", size })) };
  return { text: got.encoding === "base64" && got.content && got.size < 400_000 ? Buffer.from(got.content, "base64").toString("utf8") : null, size: got.size };
}

/** A file's bytes. Past a megabyte GitHub names the blob and leaves its content out. */
export async function readPathBytes(github: GitHubClient, name: string, path: string, ref?: string): Promise<Uint8Array | null> {
  if (!isRepository(name)) return null;
  const clean = path.split("/").filter((part) => part && part !== "." && part !== "..").map(encodeURIComponent).join("/");
  const got = await github.request<unknown[] | { sha: string; size: number; content?: string }>("GET", `${at(name)}/contents/${clean}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`);
  if (Array.isArray(got) || got.size > 25 * 1024 * 1024) return null;
  const content = got.content || (await github.request<{ content: string }>("GET", `${at(name)}/git/blobs/${got.sha}`)).content;
  return new Uint8Array(Buffer.from(content, "base64"));
}

export type CommitInfo = { id: string; message: string; by: string; at: string; files?: Array<{ path: string; patch?: string }> };
export const readCommits = async (github: GitHubClient, name: string, since?: number) =>
  (await github.request<Array<{ sha: string; commit: { message: string; author: { name: string; date: string } } }>>("GET", `${at(name)}/commits?per_page=50${since ? `&since=${new Date(since).toISOString()}` : ""}`)).map((raw): CommitInfo => ({ id: raw.sha, message: raw.commit.message.slice(0, 500), by: raw.commit.author.name, at: raw.commit.author.date }));
