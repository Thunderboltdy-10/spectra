import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { MINUTE, fromTicket, type Proof } from "./signInTickets";

/*
 * Which of a person's computers may get their GitHub key (docs/workspace/12-code.md,
 * "GitHub"). Pairing asks for nothing but a session, and the key works after the
 * session has ended, so the first time a computer is to get it the person shows
 * that it is them. Only the server asks and answers here, over its signed
 * gateway: a page can't reach any of it.
 */

/** A confirmation counts for what was asked before it, and an asking stands this long. */
const ASKED_MS = 60 * 60_000;

/** Paired again, a computer begins anew. */
const kept = (device: Doc<"bridgeDevices">) => (device.github?.pairedAt === device.pairedAt ? device.github : undefined);
const computersOf = (ctx: MutationCtx, accountId: Id<"accounts">) =>
  ctx.db.query("bridgeDevices").withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "active")).collect();

/**
 * The one computer the key would go to: the one named or none, and with none
 * named the one of theirs that may have it or was here last. A named one that is
 * gone has no stand-in: connecting a computer under its name takes its place in
 * the list, so the stand-in would be whoever did that.
 */
export async function computerForKey(ctx: MutationCtx, accountId: Id<"accounts">, named: string | undefined, now: number) {
  const all = await computersOf(ctx, accountId);
  const may = (device: Doc<"bridgeDevices">) => Boolean(kept(device)?.provedAt);
  const device = named ? all.find((one) => String(one._id) === named) : all.sort((a, b) => Number(may(b)) - Number(may(a)) || b.lastSeenAt - a.lastSeenAt)[0];
  if (!device) return null;
  const known = kept(device);
  if (!known?.provedAt && !(known && known.askedAt > now - ASKED_MS)) await ctx.db.patch(device._id, { github: { pairedAt: device.pairedAt, askedAt: now } });
  return { id: String(device._id), name: device.name, since: device.pairedAt, may: may(device) };
}

/** Keeps the yes for one computer, if the proof is one: false asks for a newer one. */
export async function confirmComputer(ctx: MutationCtx, accountId: Id<"accounts">, computer: string, proof: Proof, now: number) {
  const all = await computersOf(ctx, accountId);
  const device = all.find((one) => String(one._id) === computer);
  if (!device) throw new Error("CODE_COMPUTER_UNAVAILABLE: That computer isn’t connected to your account any more.");
  const known = kept(device);
  if (known?.provedAt) return true;
  const { provedAt } = proof;
  // Shown after it was asked: having signed in a moment ago is not an answer to this.
  if (!known || known.askedAt <= now - ASKED_MS || provedAt < known.askedAt) return false;
  if (fromTicket(await ctx.db.get(accountId), proof)) return false;
  // One proof, one computer: nobody else in the same session gets another one through with it.
  if (all.some((one) => provedAt < (kept(one)?.provedAt ?? 0) + MINUTE)) return false;
  await ctx.db.patch(device._id, { github: { ...known, provedAt } });
  return true;
}
