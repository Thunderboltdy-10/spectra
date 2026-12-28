import { v } from "convex/values";
import { mutation, query } from "./functions";
import { getAuthenticatedAccount } from "./identityShared";
import {
  PREFERENCE_SCHEMA_VERSION,
  mergePreferenceValues,
  preferenceLayerValuesSchema,
  preferenceScopeSchema,
} from "../src/features/spectra/settings/schema/preferences";

const scopeValidator = v.union(
  v.literal("account"),
  v.literal("workspace"),
  v.literal("work_type"),
  v.literal("device"),
);

function unknownKeys(input: unknown, output: unknown, prefix = ""): string[] {
  if (!input || typeof input !== "object" || Array.isArray(input)) return [];
  const kept = output && typeof output === "object" && !Array.isArray(output)
    ? output as Record<string, unknown>
    : {};
  return Object.entries(input as Record<string, unknown>).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!(key in kept)) return [path];
    return unknownKeys(value, kept[key], path);
  });
}

/** `values` without the settings `patch` names. Unchanged (the same object) when it holds none of them. */
export function withoutSettings(values: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  let next = values;
  for (const [key, changed] of Object.entries(patch)) {
    if (!(key in values)) continue;
    const held = values[key];
    const deeper = held && changed && typeof held === "object" && typeof changed === "object" && !Array.isArray(held) && !Array.isArray(changed);
    const left = deeper ? withoutSettings(held as Record<string, unknown>, changed as Record<string, unknown>) : undefined;
    if (left === held) continue;
    next = { ...next };
    if (left === undefined) delete next[key];
    else next[key] = left;
  }
  return next;
}

export const layers = query({
  args: {
    workspaceId: v.optional(v.string()),
    workType: v.optional(v.string()),
    deviceId: v.string(),
  },
  handler: async (ctx, args) => {
    const account = await getAuthenticatedAccount(ctx);
    // Null keeps clients waiting for account registration; [] is ready but empty.
    if (!account) return null;
    const rows = await ctx.db
      .query("accountPreferences")
      .withIndex("by_account", (q) => q.eq("accountId", account._id))
      .collect();
    return rows
      .filter((row) =>
        row.scope === "account" ||
        (row.scope === "workspace" && row.scopeKey === args.workspaceId) ||
        (row.scope === "work_type" && row.scopeKey === args.workType) ||
        (row.scope === "device" && row.scopeKey === args.deviceId))
      .map(({ scope, values, updatedAt }) => ({ scope, values, updatedAt }));
  },
});

export const writeLayer = mutation({
  args: { scope: scopeValidator, scopeKey: v.string(), values: v.any() },
  handler: async (ctx, args) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const scope = preferenceScopeSchema.parse(args.scope);
    if (!args.scopeKey.trim()) throw new Error("PREFERENCE_SCOPE_KEY_REQUIRED");
    const values = preferenceLayerValuesSchema.parse(args.values);
    const dropped = unknownKeys(args.values, values);
    const migrationNotes = dropped.length
      ? [`Dropped unknown preference keys: ${dropped.join(", ")}`]
      : undefined;
    if (migrationNotes) console.info("[spectra:preferences]", ...migrationNotes);
    const existing = await ctx.db
      .query("accountPreferences")
      .withIndex("by_account_scope_key", (q) =>
        q.eq("accountId", account._id).eq("scope", scope).eq("scopeKey", args.scopeKey),
      )
      .unique();
    const now = Date.now();
    if (scope === "account") {
      // A setting changed for the account (Spectra changing it) holds on every computer: one kept for a computer
      // alone, such as its light or dark, would hide the change.
      const own = await ctx.db
        .query("accountPreferences")
        .withIndex("by_account_scope_key", (q) => q.eq("accountId", account._id).eq("scope", "device"))
        .collect();
      for (const row of own) {
        const left = withoutSettings(row.values as Record<string, unknown>, values as Record<string, unknown>);
        if (left !== row.values) await ctx.db.patch(row._id, { values: left, updatedAt: now });
      }
    }
    if (existing) {
      const merged = preferenceLayerValuesSchema.parse(
        mergePreferenceValues(existing.values, values),
      );
      await ctx.db.patch(existing._id, { values: merged, schemaVersion: PREFERENCE_SCHEMA_VERSION, migrationNotes, updatedAt: now });
      return existing._id;
    }
    return await ctx.db.insert("accountPreferences", {
      accountId: account._id,
      scope,
      scopeKey: args.scopeKey,
      values,
      schemaVersion: PREFERENCE_SCHEMA_VERSION,
      migrationNotes,
      updatedAt: now,
    });
  },
});
