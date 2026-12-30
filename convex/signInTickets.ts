import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/*
 * Whether a session's fresh proof is the person's own. Clerk counts every new
 * session as proof, also one that began with a sign-in ticket (Spectra for
 * desktop), where nobody showed anything. So the tickets are noted here, and a
 * session that began while one was good has to show it again. Only the server
 * asks, over its signed gateway (github.ts, `serve`).
 */

/** Clerk says the age of a proof in whole minutes, so its time is known to the minute. */
export const MINUTE = 60_000;
/** A session's beginning is a proof for ten minutes; what is noted stays a little longer. */
const NOTED_MS = 15 * MINUTE;
/** Clerk's clock and ours. */
const CLOCKS_MS = 5_000;
/** Clerk counts a ticket's time from when it made it, a moment after it was noted here. */
const MADE_LATER_MS = MINUTE;

/** What Clerk says of a session: when it last saw the person in it, and when it began. */
export type Proof = { provedAt: number; sessionAt: number };

export const fromTicket = (account: Pick<Doc<"accounts">, "signInTickets"> | null, { provedAt, sessionAt }: Proof) =>
  provedAt < sessionAt + MINUTE && Boolean(account?.signInTickets?.some(({ from, until }) => sessionAt >= from - CLOCKS_MS && sessionAt <= until + MADE_LATER_MS));

/** Whether the proof is the person's. With `ticketUntil`, a ticket is given out on it, and noted first. */
export async function shown(ctx: MutationCtx, clerkId: string, proof: Proof, ticketUntil: number | undefined, now: number) {
  const account = await ctx.db.query("accounts").withIndex("by_clerk_id", (q) => q.eq("clerkId", clerkId)).unique();
  // Nobody Spectra knows: there is nowhere to look a ticket up, or to note one.
  if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED: Open Spectra in this browser once, then try again.");
  if (fromTicket(account, proof)) return false;
  if (ticketUntil) {
    const noted = (account.signInTickets ?? []).filter(({ until }) => until > now - NOTED_MS);
    const last = noted.at(-1);
    // One while the last still holds makes that one longer, so many in a row stay one line.
    const next = last && now <= last.until ? [...noted.slice(0, -1), { from: last.from, until: Math.max(last.until, ticketUntil) }] : [...noted, { from: now, until: ticketUntil }];
    await ctx.db.patch(account._id, { signInTickets: next });
  }
  return true;
}
