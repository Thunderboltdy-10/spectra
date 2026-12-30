import { beforeEach, expect, it, vi } from "vitest";

const github = vi.hoisted(() => ({ call: vi.fn(), openPull: vi.fn(), store: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/convex-server", () => ({ convexMutation: vi.fn(async () => null), convexQuery: vi.fn() }));
vi.mock("@/lib/device-store", () => ({ deviceStoreCall: github.call }));
vi.mock("@/lib/connectors/github/api", () => ({
  isRepository: (name: unknown) => typeof name === "string",
  ownGitHub: async () => ({}),
  readRepository: async () => ({ name: "ana/snake", private: true, branch: "develop" }),
  pullOfBranch: async () => null,
  openPull: github.openPull,
  signed: (body: string) => body,
}));
vi.mock("@/lib/connectors/github/sign-in", () => ({ GITHUB_NOT_CONNECTED: "no", askStore: github.store, githubOf: async () => ({ key: async () => "k", person: { login: "ana" } }) }));
import { openPullRequest, type Project } from "../github-server";

const project = { artifactId: "a", place: { projectId: "p", computerId: "pc" }, repository: { name: "ana/snake", private: true, branch: "develop" } } as unknown as Project;
const on = (branch: string) =>
  github.call.mockImplementation(async (_account: string, _method: string, ask: { do: string }) => (ask.do === "push" ? { branch } : { branch, remote: "ana/snake", alone: false }));
const sent = () => github.call.mock.calls.some(([, , ask]) => ask.do === "push");

beforeEach(() => {
  vi.clearAllMocks();
  github.store.mockImplementation(async (_account: string, ask: { do: string }) => (ask.do === "computer" ? { id: "pc", name: "Laptop", since: 1, may: true } : { everywhere: false, here: false }));
  github.openPull.mockResolvedValue({ number: 1 });
});

it("sends nothing from the branch the work would go into", async () => {
  on("develop");
  await expect(openPullRequest({ accountId: "me" }, project, { title: "T" })).rejects.toThrow("The work is on develop itself");
  await expect(openPullRequest({ accountId: "me" }, project, { title: "T", into: "release" })).rejects.toThrow("The work is on develop itself");
  expect(sent()).toBe(false);
});

it("sends a branch of its own and asks for it to be taken in", async () => {
  on("speed");
  expect(await openPullRequest({ accountId: "me" }, project, { title: "T" })).toEqual({ pull: { number: 1 }, there: false });
  expect(sent()).toBe(true);
  expect(github.openPull.mock.calls[0]?.[2]).toMatchObject({ from: "speed", into: "develop" });
});
