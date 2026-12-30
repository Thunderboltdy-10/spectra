import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBackend } from "@/features/spectra/ai/harness/memory-backend";
import type { HarnessBackend } from "@/features/spectra/ai/harness/backend";
import { buildHarnessTools, createSession } from "@/features/spectra/ai/harness/tools";
import { standInGitHub } from "@/lib/connectors/github/__tests__/stand-in";

/*
 * What a run does with a code project (code-port.ts), from the tool the model
 * calls to GitHub and the person's computer, both played by this file.
 */

const it_ = vi.hoisted(() => ({
  project: {} as Record<string, unknown>,
  computer: (_ask: Record<string, unknown>): unknown => ({}),
  told: [] as Array<Record<string, unknown>>,
  set: [] as Array<Record<string, unknown>>,
  account: null as null | Record<string, unknown>,
  named: { everywhere: true, here: true },
  /** Whether the person said yes to this computer working with their GitHub, and where the key went. */
  may: true,
  keyTo: [] as unknown[],
}));
vi.mock("@/lib/device-store", () => ({
  deviceStoreCall: async (_account: string, method: string, ask: Record<string, unknown>, _ms?: number, _store?: null, computer?: string, only?: boolean) => {
    expect(method).toBe("code");
    if ("key" in ask) it_.keyTo.push(only && computer);
    it_.told.push(ask);
    return it_.computer(ask);
  },
}));
vi.mock("@/lib/convex-server", () => ({
  convexQuery: async (name: string) => (name === "identity:me" ? { accountId: "account-1" } : it_.project),
  convexMutation: async (_name: string, args: Record<string, unknown>) => void it_.set.push(args),
  convexAction: async () => null,
}));
vi.mock("@/lib/connectors/gateway", () => ({
  connectorGateway: async (_operation: string, ask: { do: string }) =>
    ask.do === "read" ? it_.account : ask.do === "computer" ? { id: "desk", name: "Desk", may: it_.may } : ask.do === "attribution" ? it_.named : ask.do === "projects" ? [{ artifactId: "code-1", title: "Snake", repository: { name: "ana/snake", private: true, branch: "main" } }] : null,
}));

const { codePort } = await import("./code-port");
const { sealTokens } = await import("@/lib/connectors/crypto");

const signal = new AbortController().signal;
const REPO = { git: true, branch: "faster", branches: ["main", "faster"], begun: true, remote: "ana/snake", ahead: 1, behind: 0, changed: 0, alone: false };
let github: ReturnType<typeof standInGitHub>;

function tool(name: "code_project" | "github" | "read_code_project") {
  const code = codePort({
    actorClerkId: "u",
    own: { artifactId: "code-1", placed: true },
    projects: { find: async (ref: string) => (ref === "Snake" ? { artifactId: "code-1", title: "Snake" } : null), keep: async () => ({ artifactId: "code-2", title: "Brought" }), offers: async () => [] },
    onComputer: name !== "read_code_project",
    helperCopy: async (helper) => ({ Mia: "copy-1", Leo: null })[helper],
  });
  const backend = Object.assign(new MemoryBackend(), { code }) as unknown as HarnessBackend;
  const session = createSession({ backend, prompt: "go", ...(name === "read_code_project" ? { schedule: { mail: false } } : {}) });
  const found = buildHarnessTools(session).find((each) => each.name === name)!;
  return Object.assign((raw: Record<string, unknown>, approved = false) => found.execute(found.parse!(raw), { toolCallId: "c", signal, approved } as never), {
    /** What the engine is asked before it runs (shared/permissions.ts). */
    category: (raw: Record<string, unknown>) => found.category?.(found.parse!(raw)),
  });
}

beforeEach(() => {
  vi.stubEnv("SPECTRA_MASTER_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  github = standInGitHub();
  github.state.keys.add("the-key");
  vi.stubGlobal("fetch", github.answer);
  it_.told = [];
  it_.set = [];
  it_.may = true;
  it_.keyTo = [];
  it_.named = { everywhere: true, here: true };
  it_.account = { login: "ana", name: "Ana Ruiz", email: "7+ana@users.noreply.github.com", userId: 7, ended: false, token: sealTokens({ accessToken: "the-key", refreshToken: "r", expiresAt: Date.now() + 8 * 3_600_000 }, "account-1", "github") };
  it_.project = { artifactId: "code-1", title: "Snake", threadId: "t", place: { projectId: "p1", computer: "Desk" }, repository: { name: "ana/snake", private: true, branch: "main" } };
  it_.computer = ({ do: what }) => (what === "repo" || what === "pull" || what === "branch" ? REPO : what === "push" ? { branch: "faster" } : what === "commit" ? { hash: "abcdef123456", together: true } : what === "changes" ? { files: [] } : {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("commits", () => {
  it("are by the person as GitHub knows them, with Spectra beside them where they want that", async () => {
    expect(await tool("code_project")({ action: "commit", message: "Faster snake" })).toMatchObject({ ok: true, content: "Committed as abcdef1, by the person, with Spectra named beside them." });
    expect(it_.told[0]).toEqual({ do: "commit", place: { projectId: "p1" }, message: "Faster snake", author: { name: "Ana Ruiz", email: "7+ana@users.noreply.github.com" }, together: true });
    for (const named of [{ everywhere: false, here: true }, { everywhere: true, here: false }]) {
      it_.named = named;
      await tool("code_project")({ action: "commit", message: "Again" });
      expect(it_.told.at(-1)).toMatchObject({ together: false });
    }
  });

  it("are by the computer's own git identity when there is no GitHub", async () => {
    it_.account = null;
    await tool("code_project")({ action: "commit", message: "Alone" });
    expect(it_.told[0]).not.toHaveProperty("author");
  });
});

describe("GitHub from a chat", () => {
  it("opens a pull request that ends with the line, once, and gives the computer the key for that one push", async () => {
    const first = await tool("github")({ action: "open_pull", title: "Faster snake", body: "It eats faster." });
    expect(first).toMatchObject({ ok: true, content: expect.stringContaining('Opened: #10 "Faster snake", open, from faster into main; checks: no checks.') });
    expect(github.state.pulls[0]!.body).toBe("It eats faster.\n\nCoded in [Spectra](https://spectra.ink)");
    expect(it_.told.filter((ask) => "key" in ask)).toEqual([{ do: "push", place: { projectId: "p1" }, key: "the-key" }]);
    expect(JSON.stringify(first)).not.toContain("the-key");
    expect((await tool("github")({ action: "open_pull", title: "Faster snake" })).content).toContain("had a pull request already");
    await tool("github")({ action: "update_pull", number: 10, body: "New words.\n\nCoded in [Spectra](https://spectra.ink)" });
    expect(github.state.pulls[0]!.body).toBe("New words.\n\nCoded in [Spectra](https://spectra.ink)");
  });

  it("sends the key to the one computer that may have it, and to no other", async () => {
    await tool("github")({ action: "open_pull", title: "Faster snake" });
    expect(it_.keyTo).toEqual(["desk"]);
  });

  it("stops where the person hasn't confirmed the computer: no key goes out, nothing is made, and the AI hears what they press", async () => {
    it_.may = false;
    const stopped = async (call: Promise<unknown>, press: string) => {
      const said = (await call) as { ok: boolean; content: string };
      expect(said.ok).toBe(false);
      expect(said.content).toContain("nothing was sent: the first time Desk works with GitHub, the person confirms that it is them");
      expect(said.content).toContain(press);
      expect(said.content).not.toContain("GITHUB_CONFIRM");
    };
    await stopped(tool("github")({ action: "open_pull", title: "Faster snake" }, true), 'in the project\'s Changes, with the button "Push"');
    it_.project = { ...it_.project, repository: undefined };
    it_.computer = ({ do: what }) => (what === "repo" ? { ...REPO, remote: null } : {});
    await stopped(tool("github")({ action: "publish", name: "snake" }, true), '"Put it on GitHub"');
    expect(it_.told.filter((ask) => "key" in ask)).toEqual([]);
    expect(github.state.pulls).toEqual([]);
  });

  it("leaves the line out where the project's own rules or the person do", async () => {
    it_.computer = ({ do: what }) => (what === "repo" ? { ...REPO, alone: true } : { branch: "faster" });
    await tool("github")({ action: "open_pull", title: "Quiet", body: "Words." });
    expect(github.state.pulls[0]!.body).toBe("Words.");
  });

  it("reads why a check failed from the end of its log", async () => {
    github.state.checks = [
      { id: 1, name: "tests", status: "completed", conclusion: "failure", html_url: "u" },
      { id: 2, name: "lint", status: "completed", conclusion: "success", html_url: "u" },
      { id: 3, name: "build", status: "in_progress", conclusion: null, html_url: "u" },
    ];
    github.state.logs.set(1, "2026-12-29T10:00:00.123Z \u001b[31mexpected 3, got 4\u001b[0m\n");
    const { content } = await tool("github")({ action: "checks" });
    expect(content).toContain("tests: failed");
    expect(content).toContain("expected 3, got 4");
    expect(content).not.toMatch(/\u001b|10:00:00/);
    expect(content).toContain("lint: passed");
    expect(content).toContain("build: still running");
  });

  it("counts what is hard to take back as publishing, and the rest as work in the project", async () => {
    const asks = [{ action: "make_public" }, { action: "publish", name: "open", public: true }, { action: "merge", number: 10 }, { action: "delete_branch", name: "faster" }, { action: "force_push" }];
    for (const ask of asks) expect(tool("github").category(ask), ask.action).toBe("publishing");
    for (const ask of [{ action: "push" }, { action: "publish", name: "game" }, { action: "make_private" }]) expect(tool("github").category(ask), ask.action).toBe("code_project");
    expect(await tool("github")({ action: "make_public" }, true)).toMatchObject({ ok: true, content: "ana/snake is public now." });
    await tool("github")({ action: "force_push" }, true);
    expect(it_.told.find((ask) => ask.do === "push")).toMatchObject({ over: true });
    expect(await tool("github")({ action: "delete_branch", name: "main" }, true)).toMatchObject({ ok: false, content: expect.stringContaining("main branch") });
  });

  it("makes a repository private without asking, and says GitHub's own reason when it can't", async () => {
    it_.project = { ...it_.project, repository: undefined };
    it_.computer = ({ do: what }) => (what === "repo" ? { ...REPO, remote: null } : { branch: "main" });
    expect(await tool("github")({ action: "publish", name: "game" })).toMatchObject({ ok: true, content: expect.stringContaining("ana/game, private") });
    expect(it_.told.map((ask) => ask.do)).toEqual(["may-work", "repo", "connect", "push"]);
    expect(await tool("github")({ action: "publish", name: "game" })).toMatchObject({ ok: false, content: "GitHub said no: name already exists on this account" });
  });

  it("says to connect it when there is none", async () => {
    it_.account = null;
    expect(await tool("github")({ action: "push" })).toMatchObject({ ok: false, content: "Connect GitHub first." });
  });
});

describe("a helper's copy", () => {
  it("is brought in by the main chat, and says what both changed", async () => {
    it_.computer = () => ({ files: ["a.js"], both: ["b.js"] });
    const { content } = await tool("code_project")({ action: "bring_in", helper: "Mia" });
    expect(it_.told[0]).toEqual({ do: "bring-in", projectId: "p1", copyId: "copy-1" });
    expect(content).toContain("1 file, a.js");
    expect(content).toContain("Changed on both sides in the same lines");
    expect((await tool("code_project")({ action: "bring_in", helper: "Leo" })).content).toContain("without a copy of its own");
    expect(await tool("code_project")({ action: "bring_in", helper: "Zoe" })).toMatchObject({ ok: false });
  });
});

describe("the app", () => {
  it("is never started for the first time without the person", async () => {
    it_.computer = () => ({ about: { kind: "node", start: "npm run dev", page: null }, app: null, ask: true });
    expect((await tool("code_project")({ action: "start" })).content).toContain("the person allows this project's command themselves");
  });
});

describe("a schedule", () => {
  it("only reads, and finds the projects that are on GitHub", async () => {
    expect((await tool("read_code_project")({})).content).toContain('"Snake" (ana/snake)');
    github.state.checks = [{ id: 2, name: "lint", status: "completed", conclusion: "success", html_url: "u" }];
    expect((await tool("read_code_project")({ project: "snake", what: "checks" })).content).toContain("lint: passed");
    expect(await tool("read_code_project")({ project: "Other", what: "issues" })).toMatchObject({ ok: false });
    expect(github.state.asked.every((asked) => asked.startsWith("GET"))).toBe(true);
    expect(it_.told).toEqual([]);
  });
});
