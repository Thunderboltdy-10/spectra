import { v } from "convex/values";
import { allowanceSpentUntil } from "./aiCost";
import { writeAuditEvent } from "./auditShared";
import { mutation, query } from "./functions";
import { getAuthenticatedAccount, resolveActorContext } from "./identityShared";
import { chatModelsOf, vOfferedModel, vPlanMaker, vSpent, vUsedWindow } from "./aiModelsSchema";
import { newerFamilies, readFamilies, SHIPPED_FAMILIES } from "../shared/model-families";
import type { Standing, Standings } from "../shared/models";

/*
 * What a person's Claude and ChatGPT offer and have left, from the last time
 * their program said anything: asked for it, or by itself while it worked. A
 * run reads it before it starts, so none starts on a model that is used up,
 * and the page shows it at once while it asks again behind.
 */

const MODELS_KEPT = 80;
const WINDOWS_KEPT = 24;
/** The same numbers again are only written down after this long. */
const SAME_FOR_MS = 5 * 60_000;

export const mine = query({
  args: {},
  handler: async (ctx): Promise<{ standings: Standings; /** The list of families, when a newer one than the code's was put here. */ families: string | null }> => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return { standings: {}, families: null };
    const rows = await ctx.db.query("aiStandings").withIndex("by_account_maker", (q) => q.eq("accountId", account._id)).take(4);
    const list = await ctx.db.query("modelFamilies").first();
    // Spectra AI is used up by the month, as people know it. Asked now and then, not kept: it is counted elsewhere.
    const spectra = await allowanceSpentUntil(ctx, account._id, Date.now());
    return {
      standings: {
        ...(spectra ? { spectra: { spent: [{ until: spectra }] } } : {}),
        ...Object.fromEntries(rows.map(({ maker, models, modelsAt, windows, windowsAt, spent }) => [maker, { models, modelsAt, windows, windowsAt, spent } satisfies Standing])),
      },
      families: list?.list ?? null,
    };
  },
});

const PICKS_READ = 40;

/** Which model each of the person's latest chats is on: what a habit shows in. A helper's or a schedule's was nobody's choice. */
export const picks = query({
  args: {},
  handler: async (ctx) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return [];
    const threads = await ctx.db.query("spectraThreads").withIndex("by_account_status", (q) => q.eq("ownerAccountId", account._id).eq("status", "active")).order("desc").take(PICKS_READ);
    return threads.flatMap((thread) => {
      const { main } = chatModelsOf(thread);
      return main && !thread.helper && !thread.scheduleRunId && !thread.passport ? [{ threadId: thread._id, title: thread.title.slice(0, 80), main }] : [];
    });
  },
});

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Something a program said. A window that isn't named stays as it was; `whole` says these are all there are. */
export const note = mutation({
  args: {
    maker: vPlanMaker,
    models: v.optional(v.array(vOfferedModel)),
    windows: v.optional(v.array(vUsedWindow)),
    whole: v.optional(v.boolean()),
    /** It refused: this family, or all of it, is used up until then. */
    spent: v.optional(vSpent),
    /** It answered with this family: whatever said it couldn't is over. */
    answered: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return null;
    const now = Date.now();
    const row = await ctx.db.query("aiStandings").withIndex("by_account_maker", (q) => q.eq("accountId", account._id).eq("maker", args.maker)).unique();
    const next: Partial<Omit<NonNullable<typeof row>, "_id" | "_creationTime">> = {};
    if (args.models?.length) {
      const models = args.models.slice(0, MODELS_KEPT).map((model) => ({ ...model, id: model.id.slice(0, 100), label: model.label.slice(0, 80) }));
      if (!sameJson(models, row?.models) || now - (row?.modelsAt ?? 0) > SAME_FOR_MS) Object.assign(next, { models, modelsAt: now });
    }
    if (args.windows) {
      const named = args.windows.map((window) => ({ ...window, usedPercent: Math.max(0, Math.min(100, window.usedPercent)) }));
      const others = args.whole ? [] : (row?.windows ?? []).filter((window) => !named.some((each) => each.span === window.span && each.family === window.family));
      const windows = [...named, ...others].slice(0, WINDOWS_KEPT);
      if (!sameJson(windows, row?.windows) || now - (row?.windowsAt ?? 0) > SAME_FOR_MS) Object.assign(next, { windows, windowsAt: now });
    }
    const spent = (row?.spent ?? []).filter((each) => each.until > now && !(args.answered && (!each.family || each.family === args.answered)) && !(args.spent && each.family === args.spent.family));
    if (args.spent && args.spent.until > now) spent.push(args.spent);
    if (!sameJson(spent, row?.spent ?? [])) next.spent = spent.length ? spent : undefined;
    if (args.answered && row?.windows?.some((window) => window.usedPercent >= 100 && (!window.family || window.family === args.answered)) && !next.windows)
      next.windows = row.windows.map((window) => (window.usedPercent >= 100 && (!window.family || window.family === args.answered) ? { ...window, usedPercent: 99 } : window));
    if (!Object.keys(next).length) return null;
    if (row) await ctx.db.patch(row._id, next);
    else await ctx.db.insert("aiStandings", { accountId: account._id, maker: args.maker, ...next });
    return null;
  },
});

/** A newer list of families, for everybody, without a release. An older or a broken one is refused. */
export const putFamilies = mutation({
  args: { list: v.string() },
  handler: async (ctx, { list }) => {
    const actor = await resolveActorContext(ctx);
    if (!actor.platformOperator) throw new Error("AUTH_OPERATOR_REQUIRED: Platform operator access is required.");
    const read = readFamilies(list);
    if (!read) throw new Error("FAMILIES_INVALID: That isn't a whole list of families.");
    const row = await ctx.db.query("modelFamilies").first();
    if (Date.parse(read.updatedAt) < Date.parse(newerFamilies(SHIPPED_FAMILIES, row?.list).updatedAt)) throw new Error("FAMILIES_OLDER: The list in use is newer.");
    const next = { list: JSON.stringify(read), updatedAt: read.updatedAt, putAt: Date.now() };
    if (row) await ctx.db.replace(row._id, next);
    else await ctx.db.insert("modelFamilies", next);
    await writeAuditEvent(ctx, { actorAccountId: actor.accountId, action: "platform.models.families", targetType: "platform", targetId: "ai", retentionClass: "security" });
    return null;
  },
});
