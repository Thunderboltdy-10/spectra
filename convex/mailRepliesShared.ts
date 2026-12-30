import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { noteNews } from "./backgroundWork";

/* What the mail store and the background both need of an inbox: whether it may be worked on, and the answers kept ready (mailWork.ts). */

type Box = Doc<"mailboxes">;

/** Whether Spectra may work on this inbox by itself: it can read it, its copies are kept, and neither the switch nor both choices are off. */
export const worksAlone = (box: Box) => box.state === "active" && box.keep !== false && box.alone !== false && Boolean(box.sorting || box.replies);

export const replyTo = (ctx: QueryCtx | MutationCtx, mailboxId: Id<"mailboxes">, messageId: string) =>
  ctx.db.query("mailReplies").withIndex("by_mailbox_message", (q) => q.eq("mailboxId", mailboxId).eq("messageId", messageId)).first();

/** Unread emails came in, or an inbox may be worked on from now: worth going through once there is enough, or they are about to come. */
export async function noteMail(ctx: MutationCtx, box: Box, unread: number) {
  if (worksAlone(box) && unread > 0) await noteNews(ctx, box.accountId, "mail", { patient: true, unread });
}

/** An email left the inbox: its answer isn't wanted any more. */
export async function dropReply(ctx: MutationCtx, mailboxId: Id<"mailboxes">, messageId: string) {
  const row = await replyTo(ctx, mailboxId, messageId);
  if (row?.state === "ready") await ctx.db.delete(row._id);
}

/** Every answer still ready goes, for an inbox that isn't worked on any more. */
export async function dropReplies(ctx: MutationCtx, mailboxId: Id<"mailboxes">) {
  for (const row of await ctx.db.query("mailReplies").withIndex("by_mailbox_message", (q) => q.eq("mailboxId", mailboxId)).take(300)) await ctx.db.delete(row._id);
}
