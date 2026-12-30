import "server-only";

import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../../convex/_generated/api";
import type { GitHubRepo, GitHubPull } from "./projects/git-client";
import type { CodeChangedFile, CodeRepo, CodeWhere } from "./projects/protocol";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { deviceStoreCall } from "@/lib/device-store";
import { createRepository, isRepository, openPull, ownGitHub, pullOfBranch, readRepository, repositories, signed, type GitHubClient } from "@/lib/connectors/github/api";
import { GITHUB_NOT_CONNECTED, askStore, githubOf } from "@/lib/connectors/github/sign-in";

/*
 * A code project's git, where GitHub has a part in it (docs/workspace/12-code.md):
 * used by the Changes tab and by Spectra's own runs alike. The files and git
 * itself are on the person's computer; the server lends it the key for the one
 * request that needs it.
 */

export type Project = NonNullable<FunctionReturnType<typeof api.codeProjects.get>>;

/** Whose computer it is, and what the computer knows their words by (go-ahead.ts). Without that it only shows. */
export type Me = { accountId: string; goAhead?: string };

/** A clone or a push of a large project takes its time. */
const PATIENT_MS = 170_000;

type Ask = { do: string } & Record<string, unknown>;

/** Asks the person's computer about their code: the one named, where they have more. What it answers with is a sentence for them. */
export async function askComputer<T>(me: Me, ask: Ask & { key?: never }, timeoutMs?: number, computer?: string | null, /** That computer or none. */ only = false): Promise<T> {
  if ("key" in ask) throw new Error("A key goes to a computer only through lendKey.");
  return await tell<T>(me, ask, timeoutMs, computer, only);
}

async function tell<T>(me: Me, ask: Ask, timeoutMs: number | undefined, computer: string | null | undefined, only: boolean): Promise<T> {
  try {
    return await deviceStoreCall<T>(me.accountId, "code", me.goAhead ? { ...ask, by: me.goAhead } : ask, timeoutMs, null, computer, only);
  } catch (error) {
    const said = error instanceof Error ? error.message : "";
    if (/^DEVICE_STORE_UNAVAILABLE/.test(said)) throw new Error("CODE_COMPUTER_UNAVAILABLE: Spectra for desktop isn’t answering on the computer this project is on.");
    if (/unknown method|doesn't know that/i.test(said)) throw new Error("CODE_COMPUTER_UNAVAILABLE: Spectra for desktop on that computer needs an update first.");
    throw new Error(/^[A-Z_]{4,}:/.test(said) ? said : `CODE_CONFLICT: ${said.slice(0, 2_000) || "That didn’t work on the computer."}`);
  }
}

/** The person hasn't said yes yet to this computer getting their GitHub key. A page asks them; an AI can only tell them. */
export class ConfirmFirst extends Error {
  constructor(readonly computer: { id: string; name: string; since: number }, press: string) {
    super(`GITHUB_CONFIRM: Not done, and nothing was sent: the first time ${computer.name} works with GitHub, the person confirms that it is them. Say so, and that they do it themselves: ${press}. Nothing here is lost. Stop at this step, try no other way, and go on once they say it is done.`);
  }
}

/** Whether the person said yes to this computer: the one named, or the one that would answer. */
async function computerFor(me: Me, press: string, named?: string | null) {
  const computer = await askStore<{ id: string; name: string; since: number; may: boolean } | null>(me.accountId, { do: "computer", ...(named ? { computer: named } : {}) });
  if (!computer) throw new Error(named ? "CODE_COMPUTER_UNAVAILABLE: The computer this is on isn’t connected to your account any more. Open Code in Spectra on that computer, then try again." : "CODE_COMPUTER_UNAVAILABLE: No computer of yours is connected to Spectra.");
  if (!computer.may) throw new ConfirmFirst({ id: computer.id, name: computer.name, since: computer.since }, press);
  return computer.id;
}

/**
 * The only way the person's GitHub key leaves for a computer. It works on after
 * the session that asked has ended, so it goes to a computer they said yes to,
 * and to that one alone.
 */
async function lendKey<T>(me: Me, ask: Ask, press: string, named?: string | null): Promise<T> {
  const hold = await githubOf(me.accountId);
  if (!hold) throw new Error(GITHUB_NOT_CONNECTED);
  const computer = await computerFor(me, press, named);
  return await tell<T>(me, { ...ask, key: await hold.key() }, PATIENT_MS, computer, true);
}

/** The person's yes, with the proof that it is them (lib/fresh-proof.ts). False: the proof isn't one for this. */
export const confirmComputer = (accountId: string, computer: string, { provedAt, sessionAt }: { provedAt: number; sessionAt: number }) =>
  askStore<boolean>(accountId, { do: "confirm", computer, provedAt, sessionAt });

const IN_CHANGES = (button: string) => `in Code, in the project's Changes, with the button "${button}"`;

export async function projectOf(artifactId: string): Promise<Project> {
  const project = await convexQuery<{ artifactId: string }, Project | null>("codeProjects:get", { artifactId });
  if (!project) throw new Error("CODE_PROJECT_NOT_FOUND: That project isn’t here any more.");
  return project;
}

export function whereOf(project: Project, copyId?: string): CodeWhere {
  if (!project.place) throw new Error("CODE_CONFLICT: This project runs in the browser. It has no folder to do that in.");
  return { projectId: project.place.projectId, ...(copyId ? { copyId } : {}) };
}

export const repoOf = (me: Me, project: Project, copyId?: string) => askComputer<CodeRepo>(me, { do: "repo", place: whereOf(project, copyId) }, undefined, project.place?.computerId);
export const changesOf = (me: Me, project: Project, copyId?: string) => askComputer<{ files: CodeChangedFile[] | null }>(me, { do: "changes", place: whereOf(project, copyId) }, undefined, project.place?.computerId);

/** Whether Spectra is named beside the person. The project's own rules are looked at where they are, on the computer. */
export async function namedBeside(accountId: string, artifactId: string) {
  const { everywhere, here } = await askStore<{ everywhere: boolean; here: boolean }>(accountId, { do: "attribution", artifactId });
  return everywhere && here;
}

/** By the person: as GitHub knows them, or as git on their computer does. */
export async function commit(me: Me, project: Project, input: { message: string; paths?: string[]; copyId?: string }) {
  const [hold, together] = await Promise.all([githubOf(me.accountId).catch(() => null), namedBeside(me.accountId, String(project.artifactId))]);
  const author = hold ? { name: hold.person.name ?? hold.person.login, email: hold.person.email } : undefined;
  const done = await askComputer<{ hash: string; together: boolean }>(me, { do: "commit", place: whereOf(project, input.copyId), message: input.message.slice(0, 5_000), ...(input.paths ? { paths: input.paths.slice(0, 2_000) } : {}), ...(author ? { author } : {}), together }, 60_000, project.place?.computerId);
  return { commit: done.hash, together: done.together };
}

/** Its repository, from what the account knows or from what the folder's own git says. */
export function repositoryOf(project: Project, repo: CodeRepo | null) {
  const name = repo?.remote ?? project.repository?.name ?? null;
  return isRepository(name) ? name : null;
}

const keep = (project: Project, repository: GitHubRepo) =>
  convexMutation("codeProjects:set", { artifactId: project.artifactId, repository: { name: repository.name, private: repository.private, branch: repository.branch } });

/** Sends the branch the folder is on. What GitHub has and the folder doesn't is written over only with `over`, which the person said yes to. */
export async function push(me: Me, project: Project, copyId?: string, over = false): Promise<{ branch: string; repository: string; pull: GitHubPull | null }> {
  const github = await ownGitHub(me.accountId);
  const repository = repositoryOf(project, await repoOf(me, project, copyId));
  if (!repository) throw new Error("CODE_CONFLICT: This project isn’t on GitHub yet.");
  const { branch } = await lendKey<{ branch: string }>(me, { do: "push", place: whereOf(project, copyId), ...(over ? { over } : {}) }, IN_CHANGES("Push"), project.place?.computerId);
  if (project.repository?.name !== repository) await readRepository(github, repository).then((found) => keep(project, found), () => undefined);
  return { branch, repository, pull: await pullOfBranch(github, repository, branch).catch(() => null) };
}

export async function pull(me: Me, project: Project, copyId?: string) {
  return await lendKey<CodeRepo>(me, { do: "pull", place: whereOf(project, copyId) }, IN_CHANGES("Bring them in"), project.place?.computerId);
}

/** A new repository in the person's account, private unless they chose otherwise, with what is committed. */
export async function publish(me: Me, project: Project, input: { name: string; private: boolean }) {
  // Before anything is made on GitHub: the computer says whether this device may.
  await askComputer(me, { do: "may-work" }, undefined, project.place?.computerId);
  const github = await ownGitHub(me.accountId);
  await computerFor(me, IN_CHANGES("Put it on GitHub"), project.place?.computerId);
  const repo = await repoOf(me, project);
  if (!repo.begun) throw new Error("CODE_CONFLICT: Commit something first, so that there is something to put there.");
  if (repo.remote) throw new Error(`CODE_CONFLICT: This project is on GitHub already, as ${repo.remote}.`);
  const made = await createRepository(github, input);
  const place = whereOf(project);
  await askComputer(me, { do: "connect", place, repository: made.name }, undefined, project.place?.computerId);
  await keep(project, made);
  await lendKey(me, { do: "push", place }, IN_CHANGES("Push"), project.place?.computerId);
  return { repository: made.name, url: made.url };
}

export async function openPullRequest(me: Me, project: Project, input: { title: string; body?: string; into?: string; copyId?: string; draft?: boolean }) {
  const github = await ownGitHub(me.accountId);
  const repo = await repoOf(me, project, input.copyId);
  const name = repositoryOf(project, repo);
  if (!name) throw new Error("CODE_CONFLICT: This project isn’t on GitHub yet.");
  const { branch: main } = await readRepository(github, name);
  const into = input.into ?? main;
  // Before anything is sent: a push from there would put the work straight where the pull request is to ask for it.
  if (repo.branch === main || repo.branch === into) throw new Error(`CODE_CONFLICT: The work is on ${repo.branch} itself. Make a branch for it first.`);
  const { branch, repository, pull: open } = await push(me, project, input.copyId);
  if (open) return { pull: open, there: true };
  const together = await namedBeside(me.accountId, String(project.artifactId));
  return { pull: await openPull(github, repository, { title: input.title, body: signed(input.body ?? "", together && !repo.alone), from: branch, into, ...(input.draft ? { draft: true } : {}) }), there: false };
}

/** Where the project stands on GitHub, for the page. */
export async function stateOf(me: Me, project: Project, copyId?: string) {
  const [hold, repo] = await Promise.all([githubOf(me.accountId).catch(() => null), repoOf(me, project, copyId)]);
  const repository = repositoryOf(project, repo);
  if (!hold || !repository) return { connected: Boolean(hold), repository, url: repository && `https://github.com/${repository}`, pull: null };
  const pull = repo.branch ? await pullOfBranch(await ownGitHub(me.accountId), repository, repo.branch).catch(() => null) : null;
  return { connected: true, repository, url: `https://github.com/${repository}`, pull };
}

/** Brings one of their repositories to the computer Spectra for desktop answers on. */
export async function bringHere(me: Me, repository: string, computer?: string) {
  if (!isRepository(repository)) throw new Error("CODE_CONFLICT: That isn’t the name of a repository.");
  const github = await ownGitHub(me.accountId);
  const found = await readRepository(github, repository);
  const { project } = await lendKey<{ project: { id: string; name: string } }>(me, { do: "clone", repository: found.name }, 'in Code, with "New project", then "From GitHub"', computer);
  return { projectId: project.id, name: project.name, repository: found };
}

export async function findRepositories(accountId: string, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const all = await repositories(await ownGitHub(accountId));
  return all.filter((one) => words.every((word) => `${one.name} ${one.description ?? ""}`.toLowerCase().includes(word))).slice(0, 60);
}

/** Every project of a person that is on GitHub, for work without them there (schedules). Needs no session. */
export const githubProjects = (accountId: string) =>
  askStore<Array<{ artifactId: string; title: string; repository: { name: string; private: boolean; branch: string } }>>(accountId, { do: "projects" });

export type { GitHubClient };
