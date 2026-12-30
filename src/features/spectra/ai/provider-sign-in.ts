"use client";

import { useSyncExternalStore } from "react";
import { authorizedBridgeRequest, BRIDGE_OUTDATED } from "../bridge/client";
import { dropUsage } from "./subscription-usage";
import { recheckAgentRuntime } from "./use-agent-runtime";

/*
 * Signing in to Codex or Claude Code from inside Spectra. The program on the
 * person's computer does it; this page only shows the maker's own link and, for
 * Claude, hands back the code that page gives. The code goes from here to
 * Spectra for desktop on this same computer and nowhere else: it is not kept in
 * any state, never logged, and never sent to Spectra's servers.
 */

export type SignInProvider = "codex" | "claude";
export type SignInStep =
  | { is: "starting" | "checking"; id: string }
  /** `show`: a short code to type on that page. `paste`: the page gives a code to bring back. */
  | { is: "waiting"; id: string; url: string; show: string | null; paste: boolean }
  | { is: "failed"; id: string; message: string };

/** The sign-in, or why it can't happen here: another device, or a desktop app from before this. */
export type SignInStart = "going" | "done" | "away" | "older";

export const CODE_CHARS = 4_096;
const LOOK_MS = 30_000;
const GONE = "The sign-in stopped. Start it again.";

/** The same words the desktop app answers with; anything else isn't a step. */
export function readStep(value: unknown): SignInStep | "done" | null {
  const said = value as { id?: unknown; is?: unknown; url?: unknown; show?: unknown; paste?: unknown; message?: unknown } | null;
  const id = typeof said?.id === "string" ? said.id : "";
  if (said?.is === "done") return "done";
  if (said?.is === "starting" || said?.is === "checking") return { is: said.is, id };
  if (said?.is === "waiting" && typeof said.url === "string" && said.url.startsWith("https://"))
    return { is: "waiting", id, url: said.url, show: typeof said.show === "string" ? said.show : null, paste: said.paste === true };
  if (said?.is === "failed") return { is: "failed", id, message: typeof said.message === "string" && said.message ? said.message : GONE };
  return null;
}

type Ask =
  | { do: "begin"; provider: SignInProvider; device?: boolean; key?: boolean; apiKey?: string }
  | { do: "code"; id: string; code: string }
  | { do: "look"; id: string; seen?: string }
  | { do: "cancel"; id: string }
  | { do: "sign-out"; provider: SignInProvider };

/** To Spectra for desktop on this computer. Null when this page isn't on it. */
async function here(ask: Ask): Promise<unknown | null> {
  const response = await authorizedBridgeRequest("/v1/agent/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ask) }, LOOK_MS);
  return response ? await response.json() : null;
}

/** Through Spectra to the person's computer: only Codex's own way for another device, which has no secret in it. */
async function afar(ask: Ask): Promise<unknown | null> {
  const response = await fetch("/api/spectra/agent-runtime", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ signIn: ask }) });
  return response.ok ? await response.json() : null;
}

type Going = { step: SignInStep; afar: boolean };
const going = new Map<SignInProvider, Going>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useSignIn(provider: SignInProvider) {
  return useSyncExternalStore(subscribe, () => going.get(provider)?.step ?? null, () => null);
}

function put(provider: SignInProvider, next: Going | null) {
  if (next) going.set(provider, next);
  else going.delete(provider);
  changed();
}

async function finished(provider: SignInProvider) {
  put(provider, null);
  // Perhaps another account than before: its numbers are read anew.
  dropUsage();
  await recheckAgentRuntime();
}

/** Asks how it goes until it is over. A closed menu doesn't stop it; Cancel does. */
async function follow(provider: SignInProvider, id: string) {
  let missed = 0;
  for (;;) {
    const now = going.get(provider);
    if (!now || now.step.id !== id || now.step.is === "failed") return;
    const said = readStep(await (now.afar ? afar : here)({ do: "look", id, seen: now.step.is }).catch(() => null));
    if (going.get(provider)?.step.id !== id) return;
    if (said === "done") return void (await finished(provider));
    if (said) {
      missed = 0;
      put(provider, { ...now, step: said });
      continue;
    }
    missed += 1;
    if (missed > 3) return put(provider, { ...now, step: { is: "failed", id, message: GONE } });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
}

/** Starts it on this computer, or for Codex from another device with a code to type. `key`: with an API key instead of a plan. */
export async function beginSignIn(provider: SignInProvider, options: { key?: boolean; apiKey?: string } = {}): Promise<SignInStart> {
  put(provider, { step: { is: "starting", id: "" }, afar: false });
  try {
    let away = false;
    let said = await here({ do: "begin", provider, ...options });
    if (said === null) {
      if (provider === "claude" || options.key || options.apiKey) return void put(provider, null), "away";
      away = true;
      said = await afar({ do: "begin", provider, device: true });
    }
    const step = readStep(said);
    if (step === "done") return await finished(provider), "done";
    if (!step) return void put(provider, null), away ? "away" : "older";
    put(provider, { step, afar: away });
    void follow(provider, step.id);
    return "going";
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === BRIDGE_OUTDATED) return void put(provider, null), "older";
    put(provider, { step: { is: "failed", id: "", message: message.slice(0, 300) || GONE }, afar: false });
    return "going";
  }
}

/** Hands the page's code to the program, once. It is only an argument here and goes straight on. */
export async function giveCode(provider: SignInProvider, code: string): Promise<string | null> {
  const now = going.get(provider);
  if (!now || now.afar || now.step.is !== "waiting") return GONE;
  const clean = code.trim();
  if (!clean || clean.length > CODE_CHARS) return "That isn't the code. Copy it from the page again.";
  try {
    await here({ do: "code", id: now.step.id, code: clean });
    return null;
  } catch {
    // What the program says is told by the next look; nothing here repeats the code.
    return "The code couldn't be handed over. Start the sign-in again.";
  }
}

export function cancelSignIn(provider: SignInProvider) {
  const now = going.get(provider);
  put(provider, null);
  if (now?.step.id) void (now.afar ? afar : here)({ do: "cancel", id: now.step.id }).catch(() => undefined);
}

/** The program forgets the account it had. False when this page isn't on that computer. */
export async function signOutOf(provider: SignInProvider): Promise<boolean> {
  const said = await here({ do: "sign-out", provider });
  if (said === null) return false;
  await finished(provider);
  return true;
}
