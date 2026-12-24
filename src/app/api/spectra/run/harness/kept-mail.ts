/*
 * Received email is fetched when the Mail page opens and when the provider
 * says something came (convex/mailStore.ts). Asked about before either, a
 * mailbox just connected had nothing kept, and nothing on its way: the answer
 * was "try again in a minute" for good. So asking fetches it too.
 */

export type MailStatus = {
  on: boolean;
  readable: number;
  keptAt: number | null;
  failed?: Array<{ address: string; why: "access" | "provider" }>;
} | null;

/** Read longer ago than this, the inbox is looked at again before answering. */
const FRESH_MS = 5 * 60_000;
/** A first fetch is worth waiting for; newer mail only for a moment. */
const FIRST_WAIT_MS = 15_000;
const NEWER_WAIT_MS = 4_000;
const LOOK_EVERY_MS = 700;

type Mailbox = {
  status: () => Promise<MailStatus>;
  /** Asks the provider, unless it was just asked or just refused. */
  fetch: () => Promise<unknown>;
  pause: (ms: number) => Promise<void>;
  now?: () => number;
};

/** The state of the kept mail, once what can be fetched for this question has been. */
export async function keptMail({ status, fetch, pause, now = Date.now }: Mailbox): Promise<MailStatus> {
  const before = await status();
  if (before && before.readable && !before.on) return before;
  const asked = now();
  if (before?.keptAt && asked - before.keptAt < FRESH_MS) return before;
  await fetch();
  let after = await status();
  const until = asked + (before?.keptAt ? NEWER_WAIT_MS : FIRST_WAIT_MS);
  while (after?.readable && !after.failed?.length && (after.keptAt ?? 0) < asked && now() < until) {
    await pause(LOOK_EVERY_MS);
    after = await status();
  }
  return after;
}

/** What to say about a mailbox that can't be read, or null when all can. */
export function mailTrouble(status: MailStatus): string | null {
  const [first] = status?.failed ?? [];
  if (!first) return null;
  return first.why === "access"
    ? `Spectra has lost permission to read ${first.address}. The user can give it again in Connections, on that account's page.`
    : `${first.address} couldn't be read just now; Spectra keeps trying.`;
}
