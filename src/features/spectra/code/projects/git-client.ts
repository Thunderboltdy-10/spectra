/*
 * What the page asks of GitHub, and of the project's own git where GitHub has
 * a part in it (app/api/spectra/code/git). The server holds the connection;
 * this page never sees a key.
 */

import { loadBridgeSession, loadBridgeStatusCache } from "../../bridge/client";
import { aWordFor } from "../say";
import { confirming, type YesTo } from "./github/confirming";

/** The person hasn't said yes yet to this computer working with their GitHub. */
class YesFirst extends Error {
  constructor(readonly computer: YesTo) {
    super("Confirm first that it’s you.");
  }
}

/** The server's answer, or its own sentence about why there is none. */
export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...init }).catch((error: unknown) => {
    if (init?.signal?.aborted) throw error;
    return null;
  });
  const said = (await response?.json().catch(() => null)) as (T & { error?: { message?: string }; confirm?: YesTo }) | null;
  if (said?.confirm) throw new YesFirst(said.confirm);
  if (!response?.ok || !said) throw new Error(said?.error?.message ?? "Spectra couldn’t be reached. Try again.");
  return said;
}
export const sent = (body: object): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** For what gives a computer the person's GitHub: asked for their yes the first time, then done, with a new word for the computer. */
async function withYes<T>(path: string, body: () => Promise<object>): Promise<T> {
  const go = async () => request<T>(path, sent(await body()));
  try {
    return await go();
  } catch (error) {
    if (!(error instanceof YesFirst)) throw error;
    await confirming.ask({ computer: error.computer });
    return await go();
  }
}

export type GitHubRepo = { name: string; private: boolean; description: string | null; branch: string; updatedAt: number };
export type GitHubPull = { number: number; url: string; title: string; draft: boolean; state: "open" | "closed" | "merged"; checks: { failed: number; waiting: number; passed: number } };

type Asks = {
  /** Where the project stands on GitHub. `repository` is null when it isn't there. */
  state: { with: object; gives: { connected: boolean; repository: string | null; url: string | null; pull: GitHubPull | null } };
  commit: { with: { message: string; paths?: string[] }; gives: { commit: string } };
  push: { with: object; gives: { pull: GitHubPull | null } };
  pull: { with: object; gives: object };
  publish: { with: { name: string; private: boolean }; gives: { repository: string; url: string } };
  "open-pull": { with: { title: string; body?: string }; gives: { pull: GitHubPull } };
};

/** `on`: the other computer the project is on. What changes something there needs its go-ahead first. */
export const askGit = async <K extends keyof Asks>(what: K, artifactId: string, input: Asks[K]["with"], on?: string | null) =>
  withYes<Asks[K]["gives"]>("/api/spectra/code/git", async () => ({ artifactId, ask: { do: what, ...input }, ...(what === "state" ? {} : { goAhead: await aWordFor(on ?? "") }) }));

/** The person's repositories, the last changed first. */
export const findRepositories = (query: string, signal?: AbortSignal) => request<{ repositories: GitHubRepo[] }>(`/api/spectra/code/repositories?q=${encodeURIComponent(query)}`, { signal });

/** Brings a repository to the person's computer, as a project. `computer`: which, when it isn't this one. */
export const bringRepository = (repository: string, computer?: string) => {
  const to = computer ?? (loadBridgeSession() ? loadBridgeStatusCache()?.deviceId : undefined);
  return withYes<{ projectId: string; repository: GitHubRepo }>("/api/spectra/code/repositories", async () => ({ repository, ...(to ? { computer: to } : {}), goAhead: await aWordFor(computer ?? "") }));
};
