/*
 * GitHub, played by this file: enough of it to sign in, renew a key and work
 * with one repository, and it answers what GitHub answers. Nothing here ever
 * reaches the real one.
 */

type Repo = { full_name: string; private: boolean; description: string | null; default_branch: string; pushed_at: string; updated_at: string; html_url: string; branches: string[] };
type Pull = { number: number; title: string; body: string; state: "open" | "closed"; merged_at: string | null; draft: boolean; html_url: string; head: { sha: string; ref: string }; base: { ref: string } };

export function standInGitHub(person: { login: string; id: number; name?: string | null; email?: string | null } = { login: "ana", id: 7, name: "Ana Ruiz", email: null }) {
  const now = "2026-12-29T10:00:00Z";
  const repo = (name: string, open = false): Repo => ({ full_name: name, private: !open, description: null, default_branch: "main", pushed_at: now, updated_at: now, html_url: `https://github.com/${name}`, branches: ["main"] });
  const state = {
    said: "pending" as "pending" | "yes" | "no" | "slow",
    keys: new Set<string>(),
    renewal: "",
    made: 0,
    renewals: 0,
    repos: new Map<string, Repo>([["ana/snake", repo("ana/snake")]]),
    pulls: [] as Pull[],
    checks: [] as Array<{ id: number; name: string; status: string; conclusion: string | null; html_url: string }>,
    logs: new Map<number, string>(),
    issues: [] as Array<{ number: number; title: string; body: string; state: string }>,
    asked: [] as string[],
  };
  const grant = () => {
    state.made += 1;
    state.keys = new Set([`key-${state.made}`]);
    state.renewal = `renewal-${state.made}`;
    return { access_token: `key-${state.made}`, refresh_token: state.renewal, expires_in: 28_800 };
  };
  const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const answer = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    state.asked.push(`${method} ${url.pathname}`);
    if (url.host === "github.com") {
      if (body.client_id !== "Iv23ligHG4eC0yOSSnOl" || "client_secret" in body) return json({ error: "incorrect_client_credentials" });
      if (url.pathname === "/login/device/code") return json({ device_code: "device", user_code: "ABCD-1234", verification_uri: "https://elsewhere.test/", expires_in: 900, interval: 5 });
      if (body.grant_type === "refresh_token") {
        if (body.refresh_token !== state.renewal) return json({ error: "bad_refresh_token" });
        state.renewals += 1;
        return json(grant());
      }
      if (body.device_code !== "device") return json({ error: "incorrect_device_code" });
      return json(state.said === "yes" ? grant() : { error: { pending: "authorization_pending", no: "access_denied", slow: "slow_down" }[state.said], interval: 10 });
    }
    const key = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
    if (!state.keys.has(key)) return json({ message: "Bad credentials" }, 401);
    if (url.pathname === "/user") return json(person);
    if (url.pathname === "/user/installations") return json({ installations: [{ id: 1 }] });
    if (url.pathname === "/user/installations/1/repositories") return json({ total_count: state.repos.size, repositories: [...state.repos.values()] });
    if (url.pathname === "/user/repos" && method === "POST") {
      const name = `${person.login}/${String(body.name)}`;
      if (state.repos.has(name)) return json({ message: "Repository creation failed.", errors: [{ message: "name already exists on this account" }] }, 422);
      state.repos.set(name, repo(name, body.private === false));
      return json(state.repos.get(name), 201);
    }
    const [, owner, name, ...rest] = url.pathname.split("/").slice(1);
    const known = state.repos.get(`${owner}/${name}`);
    if (!known) return json({ message: "Not Found" }, 404);
    const path = rest.join("/");
    if (!path) {
      if (method === "PATCH") known.private = body.private as boolean;
      return json(known);
    }
    if (path === "pulls" && method === "POST") {
      const pull: Pull = { number: 10 + state.pulls.length, title: String(body.title), body: String(body.body), state: "open", merged_at: null, draft: body.draft === true, html_url: `${known.html_url}/pull/${10 + state.pulls.length}`, head: { sha: "abc", ref: String(body.head) }, base: { ref: String(body.base) } };
      state.pulls.push(pull);
      return json(pull, 201);
    }
    if (path === "pulls") return json(state.pulls.filter((pull) => pull.state === "open" && (!url.searchParams.get("head") || url.searchParams.get("head") === `${owner}:${pull.head.ref}`)));
    const numbered = /^pulls\/(\d+)(\/merge)?$/.exec(path);
    if (numbered) {
      const pull = state.pulls.find((each) => each.number === Number(numbered[1]))!;
      if (numbered[2]) return json({ merged: Boolean((pull.merged_at = now)) });
      return json(Object.assign(pull, body));
    }
    if (/^commits\/.+\/check-runs$/.test(path)) return json({ check_runs: state.checks });
    const log = /^actions\/jobs\/(\d+)\/logs$/.exec(path);
    if (log) return new Response(state.logs.get(Number(log[1])) ?? "", { status: state.logs.has(Number(log[1])) ? 200 : 404 });
    if (path === "issues" && method === "POST") {
      const issue = { number: 1 + state.issues.length, title: String(body.title), body: String(body.body ?? ""), state: "open" };
      state.issues.push(issue);
      return json({ ...issue, html_url: `${known.html_url}/issues/${issue.number}`, user: { login: person.login }, comments: 0, updated_at: now, labels: [] }, 201);
    }
    if (path.startsWith("git/refs/heads/") && method === "DELETE") {
      known.branches = known.branches.filter((branch) => branch !== decodeURIComponent(path.slice("git/refs/heads/".length)));
      return json(null, 204);
    }
    return json({ message: "Not Found" }, 404);
  };
  return { state, answer };
}
