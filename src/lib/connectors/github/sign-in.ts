import "server-only";

import type { GitHubAsk } from "../../../../convex/github";
import { connectorGateway } from "../gateway";
import { openTokens, sealTokens, type ConnectorTokens, type TokenEnvelope } from "../crypto";

/*
 * Signing in at GitHub with a code (its device flow): the person types a code
 * at github.com, and the server asks until they have. The app is public, so
 * there is no secret, neither here nor for renewing. A key lasts eight hours;
 * its renewal key is used once, so one renewal goes at a time.
 */

/** Public: it names the app, and gives nobody anything. */
export const GITHUB_CLIENT_ID = process.env.SPECTRA_GITHUB_CLIENT_ID?.trim() || "Iv23ligHG4eC0yOSSnOl";
export const SPECTRA_BOT = { name: "Spectra", email: "374929517+spectra-for-github[bot]@users.noreply.github.com" };
export const GITHUB_ENDED = "CONNECTION_REVOKED: GitHub no longer accepts this connection. Connect it again.";
export const GITHUB_NOT_CONNECTED = "CONNECTION_NOT_FOUND: Connect GitHub first.";
const TIMEOUT_MS = 20_000;
const LEASE_WAIT_MS = 1_000;
const LEASE_WAITS = 15;

type Without<T> = T extends { accountId: unknown } ? Omit<T, "accountId"> : never;
export const askStore = <T>(accountId: string, ask: Without<GitHubAsk>) => connectorGateway<T>("github", { ...ask, accountId });

type Grant = { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; interval?: number };

async function form<T>(path: string, body: Record<string, string>): Promise<T> {
  const response = await fetch(`https://github.com${path}`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: GITHUB_CLIENT_ID, ...body }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  const said = (await response?.json().catch(() => null)) as T | null;
  if (!said) throw new Error("GITHUB_UNAVAILABLE: GitHub couldn’t be reached. Try again.");
  return said;
}

const tokensOf = (grant: Grant): ConnectorTokens => ({
  accessToken: grant.access_token!,
  ...(grant.refresh_token ? { refreshToken: grant.refresh_token } : {}),
  ...(grant.expires_in ? { expiresAt: Date.now() + grant.expires_in * 1000 } : {}),
});

export async function startSignIn(accountId: string) {
  const got = await form<{ device_code?: string; user_code?: string; verification_uri?: string; expires_in?: number; interval?: number; error?: string }>("/login/device/code", {});
  if (!got.device_code || !got.user_code) throw new Error("GITHUB_UNAVAILABLE: GitHub gave no code. Try again.");
  const every = Math.max(5, got.interval ?? 5);
  const id = await askStore<string>(accountId, { do: "start", device: sealTokens({ accessToken: got.device_code }, accountId, "github-device"), every, expiresAt: Date.now() + (got.expires_in ?? 900) * 1000 });
  // Only ever GitHub's own page: what it answers is data, and the person is about to go there.
  return { id, code: got.user_code, url: "https://github.com/login/device", every };
}

export type SignedIn = { is: "waiting"; every: number } | { is: "done"; login: string } | { is: "over"; why: string };

export async function checkSignIn(accountId: string, id: string): Promise<SignedIn> {
  const held = await askStore<{ wait: number } | { device: TokenEnvelope; every: number } | null>(accountId, { do: "check", id });
  if (!held) return { is: "over", why: "The code ran out. Ask for a new one." };
  if ("wait" in held) return { is: "waiting", every: held.wait };
  const device = openTokens(held.device, accountId, "github-device").accessToken;
  const grant = await form<Grant>("/login/oauth/access_token", { device_code: device, grant_type: "urn:ietf:params:oauth:grant-type:device_code" });
  if (grant.error === "authorization_pending") return { is: "waiting", every: held.every };
  if (grant.error === "slow_down") {
    const every = Math.max(held.every + 5, grant.interval ?? 0);
    await askStore(accountId, { do: "slower", id, every });
    return { is: "waiting", every };
  }
  if (!grant.access_token) {
    await askStore(accountId, { do: "over", id });
    return { is: "over", why: grant.error === "access_denied" ? "You said no at GitHub, so nothing is connected." : grant.error === "expired_token" ? "The code ran out. Ask for a new one." : "GitHub didn’t accept the sign-in. Try again." };
  }
  const response = await fetch("https://api.github.com/user", { headers: headersFor(grant.access_token), signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error("GITHUB_UNAVAILABLE: GitHub didn’t say who you are. Try again.");
  const user = (await response.json()) as { id: number; login: string; name?: string | null; email?: string | null };
  const kept = await askStore<boolean>(accountId, {
    do: "finish", id, token: sealTokens(tokensOf(grant), accountId, "github"), login: user.login, userId: user.id,
    // Hidden there, it is hidden here: GitHub's own address for them.
    email: user.email || `${user.id}+${user.login}@users.noreply.github.com`,
    ...(user.name ? { name: user.name.slice(0, 200) } : {}),
  });
  return kept ? { is: "done", login: user.login } : { is: "over", why: "The code ran out. Ask for a new one." };
}

export const headersFor = (key: string) => ({ authorization: `Bearer ${key}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "Spectra" });

export type GitHubPerson = { login: string; name: string | null; email: string; userId: number };
export type GitHubHold = { person: GitHubPerson; key: () => Promise<string>; refused: () => Promise<string> };

/** The person's GitHub with a key that works, or null when they have none. The key goes to GitHub, and to a computer only through `lendKey` (features/spectra/code/github-server.ts). */
export async function githubOf(accountId: string): Promise<GitHubHold | null> {
  const row = await askStore<(GitHubPerson & { token: TokenEnvelope; ended: boolean }) | null>(accountId, { do: "read" });
  if (!row) return null;
  if (row.ended) throw new Error(GITHUB_ENDED);
  let envelope = row.token;
  let tokens = openTokens(envelope, accountId, "github");
  let renewing: Promise<string> | null = null;
  const ended = async () => {
    await askStore(accountId, { do: "token", ended: true });
    return new Error(GITHUB_ENDED);
  };
  const renewNow = async () => {
    if (!tokens.refreshToken) throw await ended();
    type Lease = { status: "granted" | "busy" | "ended" } | { status: "changed"; token: TokenEnvelope };
    let lease = await askStore<Lease>(accountId, { do: "lease", ciphertext: envelope.ciphertext });
    for (let waited = 0; lease.status === "busy" && waited < LEASE_WAITS; waited += 1) {
      await new Promise((resolve) => setTimeout(resolve, LEASE_WAIT_MS));
      lease = await askStore<Lease>(accountId, { do: "lease", ciphertext: envelope.ciphertext });
    }
    if (lease.status === "ended") throw new Error(GITHUB_ENDED);
    if (lease.status === "busy") throw new Error("GITHUB_UNAVAILABLE: GitHub is taking long to answer. Try again.");
    if (lease.status === "changed") {
      envelope = lease.token;
      tokens = openTokens(envelope, accountId, "github");
      return tokens.accessToken;
    }
    const grant = await form<Grant>("/login/oauth/access_token", { grant_type: "refresh_token", refresh_token: tokens.refreshToken });
    if (!grant.access_token) {
      if (grant.error === "bad_refresh_token" || grant.error === "unauthorized_client" || grant.error === "incorrect_client_credentials") throw await ended();
      throw new Error("GITHUB_UNAVAILABLE: GitHub couldn’t be reached. Try again.");
    }
    tokens = tokensOf(grant);
    envelope = sealTokens(tokens, accountId, "github");
    await askStore(accountId, { do: "token", token: envelope });
    return tokens.accessToken;
  };
  const renew = () => (renewing ??= renewNow().finally(() => (renewing = null)));
  return {
    person: { login: row.login, name: row.name, email: row.email, userId: row.userId },
    // Renewed a little early: a push can take minutes.
    key: async () => (tokens.expiresAt && tokens.expiresAt < Date.now() + 10 * 60_000 ? await renew() : tokens.accessToken),
    refused: renew,
  };
}
