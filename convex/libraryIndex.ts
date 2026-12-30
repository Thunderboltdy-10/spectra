import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "./functions";
import { LIBRARY_REMOVAL_KEEP_MS } from "./libraryIndexShared";
import { treePagination } from "./orgTreePagination";
import { hydrateNodes } from "./orgTreeViews";
import { requireSpectraActor } from "./spectraShared";

/** A page of the index, as 06 sizes it: a few hundred bytes a row. */
export const LIBRARY_INDEX_PAGE = 500;
/** Past this many removals since the cursor, starting over is cheaper than catching up. */
const MAX_REMOVALS = 2_000;

/**
 * What changed in the person's Library since their device's cursor (06,
 * "Loading fast"). With no cursor, or one older than the removal markers, it
 * reads the whole Library in pages and says `reload`, so the device starts its
 * index over. The device asks this once when the Library opens, and the rows
 * on screen stay live through their own queries. Only a search answered from
 * the index subscribes, from the device's own cursor, so it reads what changed
 * while the search is open and nothing else.
 */
export const changesSince = query({
  args: {
    since: v.optional(v.number()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const accountId = actor.accountId;
    const now = Date.now();
    let since = args.since !== undefined && args.since > now - LIBRARY_REMOVAL_KEEP_MS ? args.since : undefined;
    let removed: string[] = [];
    if (since !== undefined && args.paginationOpts.cursor === null) {
      const markers = await ctx.db
        .query("libraryRemovals")
        .withIndex("by_account_removed", (q) => q.eq("accountId", accountId).gt("removedAt", since!))
        .take(MAX_REMOVALS + 1);
      if (markers.length > MAX_REMOVALS) since = undefined;
      else removed = markers.map((marker) => marker.nodeId);
    }
    // A page's cursor only continues the same catch-up, for the same person.
    const paging = treePagination(args.paginationOpts, ["index", accountId, since ?? "all"], LIBRARY_INDEX_PAGE);
    const from = since;
    const result = paging.result(
      await ctx.db
        .query("orgNodes")
        .withIndex("by_account_indexed", (q) =>
          from === undefined ? q.eq("accountId", accountId) : q.eq("accountId", accountId).gt("indexedAt", from),
        )
        .paginate(paging.options),
    );
    return {
      page: await hydrateNodes(ctx, result.page, { withChildCounts: true, withSource: true, accountId }),
      removed,
      reload: since === undefined,
      /** The cursor to keep once every page is in: when this catch-up began. */
      at: now,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});
