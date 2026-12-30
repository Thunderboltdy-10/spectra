/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { GitHubAsk } from "./github";
import schema from "./schema";
import { standInGitHub } from "../src/lib/connectors/github/__tests__/stand-in";

/*
 * Signing in at GitHub and keeping its key (docs/workspace/12-code.md): the
 * server's own code, over these functions, against a GitHub played by a file.
 */

const modules = import.meta.glob("./**/*.ts");
let serve: (ask: GitHubAsk) => Promise<unknown>;
vi.mock("../src/lib/connectors/gateway", () => ({ connectorGateway: (_operation: string, ask: GitHubAsk) => serve(ask) }));

const { checkSignIn, githubOf, startSignIn } = await import("../src/lib/connectors/github/sign-in");
const { ownGitHub, repositories } = await import("../src/lib/connectors/github/api");

async function setup(person?: Parameters<typeof standInGitHub>[0]) {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const schoolId = await t.run((ctx) => ctx.db.insert("schools", { name: "Code", slug: "code", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now }));
  const account = (name: string) =>
    t.run(async (ctx) => {
      const accountId = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    });
  const [ana, ben] = [await account("ana"), await account("ben")];
  serve = (ask) => t.mutation(internal.github.serve, { ask });
  const github = standInGitHub(person);
  vi.stubGlobal("fetch", github.answer);
  const as = (name: string) => t.withIdentity({ subject: name, email: `${name}@example.test`, emailVerified: true });
  const signIn = async () => {
    const { id } = await startSignIn(ana);
    github.state.said = "yes";
    vi.setSystemTime(Date.now() + 6_000);
    return await checkSignIn(ana, id);
  };
  return { t, ana, ben, github, as, signIn };
}

beforeEach(() => {
  vi.stubEnv("SPECTRA_MASTER_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("signing in at GitHub", () => {
  it("shows a code, waits as long as GitHub wants, and knows the person by GitHub's private address when theirs is hidden", async () => {
    const { ana, github, as } = await setup();
    const started = await startSignIn(ana);
    expect(started).toMatchObject({ code: "ABCD-1234", url: "https://github.com/login/device", every: 5 });
    // Asked too soon, GitHub isn't asked at all.
    const asked = github.state.asked.length;
    expect(await checkSignIn(ana, started.id)).toMatchObject({ is: "waiting" });
    expect(github.state.asked).toHaveLength(asked);
    vi.setSystemTime(Date.now() + 6_000);
    expect(await checkSignIn(ana, started.id)).toEqual({ is: "waiting", every: 5 });
    github.state.said = "slow";
    vi.setSystemTime(Date.now() + 6_000);
    expect(await checkSignIn(ana, started.id)).toEqual({ is: "waiting", every: 10 });
    github.state.said = "yes";
    vi.setSystemTime(Date.now() + 11_000);
    expect(await checkSignIn(ana, started.id)).toEqual({ is: "done", login: "ana" });
    expect((await githubOf(ana))!.person).toEqual({ login: "ana", name: "Ana Ruiz", email: "7+ana@users.noreply.github.com", userId: 7 });
    expect(await as("ana").query(api.github.mine, {})).toEqual({ login: "ana", name: "Ana Ruiz", ended: false, connectedAt: Date.now() });
    expect(await as("ben").query(api.github.mine, {})).toBeNull();
    // The code is used up.
    expect(await checkSignIn(ana, started.id)).toMatchObject({ is: "over" });
  });

  it("ends when they say no, and is nobody else's to finish", async () => {
    const { ana, ben, github, as } = await setup();
    const { id } = await startSignIn(ana);
    github.state.said = "yes";
    vi.setSystemTime(Date.now() + 6_000);
    expect(await checkSignIn(ben, id)).toMatchObject({ is: "over" });
    github.state.said = "no";
    expect(await checkSignIn(ana, id)).toEqual({ is: "over", why: "You said no at GitHub, so nothing is connected." });
    expect(await as("ana").query(api.github.mine, {})).toBeNull();
  });

  it("keeps no key or code in plain words, and forgets all of it when disconnected", async () => {
    const { t, signIn, as } = await setup();
    await signIn();
    const kept = await t.run(async (ctx) => JSON.stringify([await ctx.db.query("githubAccounts").collect(), await ctx.db.query("githubSignIns").collect()]));
    expect(kept).not.toMatch(/key-1|renewal-1|ABCD|"device"/);
    await as("ana").mutation(api.github.disconnect, {});
    expect(await t.run((ctx) => ctx.db.query("githubAccounts").collect())).toEqual([]);
    expect(await as("ana").query(api.github.mine, {})).toBeNull();
  });
});

describe("GitHub's key", () => {
  it("is renewed once when it runs out, however many ask at the same time", async () => {
    const { ana, github, signIn } = await setup();
    await signIn();
    vi.setSystemTime(Date.now() + 8 * 3_600_000);
    const holds = await Promise.all([githubOf(ana), githubOf(ana), githubOf(ana)]);
    const keys = await Promise.all(holds.map((hold) => hold!.key()));
    expect(new Set(keys)).toEqual(new Set(["key-2"]));
    expect(github.state.renewals).toBe(1);
  }, 20_000);

  it("is renewed when GitHub refuses it early, and the question asked again", async () => {
    const { ana, github, signIn } = await setup();
    await signIn();
    github.state.keys.clear();
    expect((await repositories(await ownGitHub(ana))).map((repo) => repo.name)).toEqual(["ana/snake"]);
    expect(github.state.renewals).toBe(1);
  });

  it("that can't be renewed ends the connection, which says so until they connect again", async () => {
    const { ana, github, signIn, as } = await setup();
    await signIn();
    github.state.keys.clear();
    github.state.renewal = "used elsewhere";
    await expect(ownGitHub(ana).then(repositories)).rejects.toThrow("Connect it again");
    expect(await as("ana").query(api.github.mine, {})).toMatchObject({ login: "ana", ended: true });
    expect(await signIn()).toEqual({ is: "done", login: "ana" });
    expect(await as("ana").query(api.github.mine, {})).toMatchObject({ ended: false });
  });
});

describe("Spectra's name beside the person's", () => {
  it("is on until they switch it off", async () => {
    const { as } = await setup();
    expect(await as("ana").query(api.github.attribution, {})).toEqual({ everywhere: true, here: true });
    await as("ana").mutation(api.github.setAttribution, { on: false });
    expect(await as("ana").query(api.github.attribution, {})).toEqual({ everywhere: false, here: true });
    expect(await as("ben").query(api.github.attribution, {})).toEqual({ everywhere: true, here: true });
  });
});
