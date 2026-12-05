/*
 * A mail provider that says "slow down" (429) usually means a moment, not a
 * minute: Outlook takes four requests at once per mailbox, and opening Mail
 * asks for folders and the inbox together. One wait, as long as the provider
 * asks (a few seconds at most), then one more try.
 */
const LONGEST_WAIT_MS = 5_000;

export function slowDownWait(response: Response) {
  const asked = Number(response.headers.get("retry-after"));
  const ms = Number.isFinite(asked) && asked > 0 ? asked * 1_000 : 1_000 + Math.random() * 1_000;
  return Math.min(LONGEST_WAIT_MS, ms);
}

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
