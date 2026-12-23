import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/*
 * A connection's push channels as rows (docs/workspace/03, "Channels"),
 * shared by the channel jobs in cloudSync and the batches in
 * providerChannels, so neither imports the other.
 */

/** A channel the app just made at the provider (or renewed): one active row per connection, ability and resource. */
export async function storeChannelRow(ctx: MutationCtx, input: {
  connection: Doc<"cloudConnections">;
  ability: Doc<"providerChannels">["ability"];
  resource: string;
  channelId: string;
  resourceId?: string;
  expiresAt: number;
}) {
  const at = Date.now();
  const provider = input.connection.provider;
  const rows = await ctx.db.query("providerChannels").withIndex("by_connection", (q) => q.eq("connectionId", input.connection._id)).take(50);
  // The channel it replaces is stopped at the provider by the app; its row goes here.
  for (const row of rows)
    if (row.ability === input.ability && row.resource === input.resource && row.channelId !== input.channelId) await ctx.db.delete(row._id);
  const same = rows.find((row) => row.channelId === input.channelId);
  if (same) {
    await ctx.db.patch(same._id, { expiresAt: input.expiresAt, state: "active", resourceId: input.resourceId, updatedAt: at });
    return same._id;
  }
  return ctx.db.insert("providerChannels", {
    accountId: input.connection.accountId, connectionId: input.connection._id, provider, ability: input.ability,
    resource: input.resource, channelId: input.channelId, ...(input.resourceId ? { resourceId: input.resourceId } : {}),
    expiresAt: input.expiresAt, state: "active", pings: 0, batches: 0, version: 0, createdAt: at, updatedAt: at,
  });
}

/**
 * Mail was opened: the account counts as used, so its channels go on being
 * renewed (only file links said so before, and a mail-only account lost its
 * live inbox after a week). One that lapsed is asked for again. At most one
 * write a day.
 */
export async function connectionUsed(ctx: MutationCtx, connection: Doc<"cloudConnections">, at: number) {
  if (at - connection.lastUsedAt < 24 * 60 * 60_000) return;
  await ctx.db.patch(connection._id, { lastUsedAt: at });
  if (connection.provider !== "microsoft") return;
  const rows = await ctx.db.query("providerChannels").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(50);
  if (rows.some((row) => row.ability === "mail" && row.state === "active" && row.expiresAt > at)) return;
  await ctx.scheduler.runAfter(0, internal.cloudSync.send, { job: { kind: "channel", connectionId: connection._id, provider: "microsoft" } });
}

/** Every channel of a connection, gone with it (disconnect, erasure). The app stops them at the provider. */
export async function removeChannels(ctx: MutationCtx, connectionId: Id<"cloudConnections">) {
  const rows = await ctx.db.query("providerChannels").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).take(100);
  for (const row of rows) await ctx.db.delete(row._id);
  return rows;
}
