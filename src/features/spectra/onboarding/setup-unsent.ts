import { accountStorageScope } from "@/lib/account-storage-scope";
import type { WorkStorage } from "../bridge/device-works";

/*
 * Where work is kept is the account's, so without a connection it can't be
 * saved there and then. Setup goes on; the answer is kept on this computer
 * and sent when it can be (setup-mount.tsx), a reload in between included.
 */

const KEY = "spectra.setup.unsent.v1";
const REACH_MS = 7_000;

export type Unsent = { computers?: "one" | "several"; storage?: WorkStorage; storeId?: string };

export function readUnsent(): Unsent | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as (Unsent & { scope?: string }) | null;
    return kept && kept.scope === (accountStorageScope() ?? "") && (kept.computers || kept.storage) ? kept : null;
  } catch {
    return null;
  }
}

function write(next: Unsent) {
  if (next.computers || next.storage) window.localStorage.setItem(KEY, JSON.stringify({ ...next, scope: accountStorageScope() ?? "" }));
  else window.localStorage.removeItem(KEY);
}

const REFUSED = "This didn't reach Spectra. Check your connection, then try again.";

/** The answer, or not waiting for one any longer: "refuse" says so, "leave" lets it be sent when it can. */
export function withinReach<T>(sending: Promise<T>, late: "refuse"): Promise<T>;
export function withinReach<T>(sending: Promise<T>, late: "leave"): Promise<T | undefined>;
export function withinReach<T>(sending: Promise<T>, late: "refuse" | "leave"): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => (late === "leave" ? resolve(undefined) : reject(new Error(REFUSED))), navigator.onLine === false ? 600 : REACH_MS);
    sending.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

/** Keeps an answer here until the account has it. A refusal is said; being out of reach isn't one. */
export async function sendLater(answer: Unsent, send: () => Promise<unknown>) {
  write({ ...readUnsent(), ...answer });
  const settled = (kept: boolean) => {
    const now = readUnsent();
    if (!now || !kept) return;
    // Answered again since: that newer one is still to send.
    if (answer.computers && now.computers === answer.computers) delete now.computers;
    if (answer.storage && now.storage === answer.storage) {
      delete now.storage;
      delete now.storeId;
    }
    write(now);
  };
  const sending = send().then(
    () => settled(true),
    (error) => {
      settled(true);
      throw error;
    },
  );
  await withinReach(sending, "leave");
}
