import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { documentBlocksFromJson } from "@/features/spectra/lenses/document-projection";
import { regionsToDocument } from "@/lib/connectors/document-lens";
import { notionPageTitle, type NotionBlock, type NotionPage } from "@/lib/connectors/notion/api";
import { notionPalette } from "@/lib/connectors/notion/lens";
import { ownNotionConnection } from "@/lib/connectors/notion/owned";
import { mediaUrl, remoteError, seedNotionLink } from "@/lib/connectors/notion/sync";
import { readRegions } from "@/lib/connectors/notion/write";
import { createImportedArtifact, dateOf } from "@/lib/connectors/create-imported";
import { alreadyLinked, discardWork, existingLink, priorLink, unlink } from "@/lib/connectors/link-guard";

/*
 * Making a link. `import`: a Notion page becomes a new Spectra document,
 * linked. `export`: a new Notion page is made under one the student shared,
 * linked, and the first sync fills it. Either way the link starts with a base
 * both sides agree on, so the first sync never doubles anything. A repeated
 * request reuses the link it made; a step that fails undoes the ones before it.
 */

export const runtime = "nodejs";
export const maxDuration = 120;

type Body = {
  mode?: "import" | "export" | "tree";
  /** Copy instead of Sync: Spectra's own document, linked to nothing. */
  copy?: boolean;
  connectionId?: string;
  pageId?: string;
  workId?: string;
  parentPageId?: string;
  parentNodeId?: string;
  title?: string;
  /** A tree import that goes on: where it was, from the last reply. */
  sourceMountId?: string;
  rootNodeId?: string;
  queue?: unknown;
  /** Walk a synced tree again for what's new, even if it has no subpages left. */
  scan?: boolean;
  /** Only make the tree's Library folder and answer; the rounds come after (connectors/source-walks.tsx). */
  start?: boolean;
};

type TreeItem = { pageId: string; title: string; container: string; nodeId: string; root: boolean };

/** One request brings in about this much of a tree; the client asks again for the rest. */
const TREE_BUDGET_MS = 70_000;
const TREE_PAGES_PER_REQUEST = 100;
const TREE_QUEUE_MAX = 10_000;
/** Pages at once: Notion answers about three calls a second, and most of a page's time is Spectra's own. */
const TREE_LANES = 4;

/** This one page can't be read, now or later: the rest of the tree goes on without it. */
const unreadable = (error: unknown) => error instanceof Error && /^(REMOTE_GONE|REMOTE_FORBIDDEN|WORK_TOO_LARGE)/.test(error.message);
/** Nothing more comes in for now, whichever page is asked for. */
const refusesAll = (error: unknown) => error instanceof Error && /^(RATE_LIMITED|CONNECTION_REVOKED)/.test(error.message);

const queueOf = (value: unknown): TreeItem[] | null => {
  if (!Array.isArray(value)) return null;
  return value.slice(0, TREE_QUEUE_MAX).flatMap((raw) => {
    const item = raw as Partial<TreeItem>;
    if (typeof item.pageId !== "string" || !/^[0-9a-f]{32}$/.test(item.pageId)) return [];
    if (typeof item.container !== "string" || !/^[0-9a-f]{32}$/.test(item.container)) return [];
    if (typeof item.nodeId !== "string" || !/^[A-Za-z0-9]{8,64}$/.test(item.nodeId)) return [];
    return [{ pageId: item.pageId, title: typeof item.title === "string" ? item.title.slice(0, 200) : "Untitled", container: item.container, nodeId: item.nodeId, root: item.root === true }];
  });
};

const childTitle = (block: Record<string, unknown>) => {
  const title = (block.child_page as { title?: unknown } | undefined)?.title;
  return typeof title === "string" && title.trim() ? title.trim() : "Untitled";
};

const pageIdOf = (value: unknown) => {
  const id = typeof value === "string" ? value.replace(/-/g, "").toLowerCase() : "";
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error("REMOTE_INVALID: Pick a Notion page.");
  return id;
};

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const body = (await request.json().catch(() => ({}))) as Body;
    const { connection, client } = await ownNotionConnection(body.connectionId);

    /** One page in, as a document in `parentNodeId`: linked (part of `sourceMountId` when given), or a plain copy. */
    const importPage = async (pageId: string, options: { copy: boolean; parentNodeId?: string; sourceMountId?: string; blocks?: NotionBlock[] }) => {
      const { reuse } = options.copy ? { reuse: null } : await priorLink({ connectionId: connection._id, externalId: pageId });
      if (reuse) return { workId: reuse.workId, bindingId: reuse.bindingId, reused: true };
      const [page, regions] = await Promise.all([
        client.page(pageId).catch(remoteError),
        readRegions(client, pageId, { mediaUrl: mediaUrl(connection._id) }, options.blocks).catch(remoteError),
      ]);
      if (page.in_trash || page.archived) throw new Error("REMOTE_GONE: That Notion page is in the trash.");
      const title = notionPageTitle(page) || "Untitled";
      const doc = regionsToDocument(regions, notionPalette);
      const created = await createImportedArtifact({
        blueprintKey: "document",
        title: title.slice(0, 300),
        content: { tiptap: doc, blocks: documentBlocksFromJson(doc as never) },
        tags: options.copy ? ["notion", "copied"] : ["notion"],
        source: "manual",
        contextSummary: options.copy ? "Copied from a Notion page." : "Imported from a Notion page the student linked.",
        ...(options.parentNodeId ? { parentNodeId: options.parentNodeId } : {}),
        modifiedAt: dateOf(page.last_edited_time),
      });
      if (options.copy) return { workId: created.artifactId };
      let bindingId: string;
      try {
        bindingId = await convexMutation<Record<string, unknown>, string>("cloudConnections:link", {
          workId: created.artifactId, connectionId: connection._id, kind: "notion_page", externalId: pageId,
          externalTitle: title, ...(page.url ? { externalUrl: page.url } : {}),
          ...(options.sourceMountId ? { sourceMountId: options.sourceMountId } : {}),
        });
      } catch (error) {
        await discardWork(created.artifactId);
        // Another request linked this page first: its work is the one.
        const winner = alreadyLinked(error) ? await existingLink({ connectionId: connection._id, externalId: pageId }) : null;
        if (winner) return { workId: winner.workId, bindingId: winner.bindingId, reused: true };
        throw error;
      }
      try {
        await seedNotionLink({ bindingId, connectionId: connection._id, client, pageId, title, read: { page, regions } });
      } catch (error) {
        await unlink(bindingId);
        await discardWork(created.artifactId);
        throw error;
      }
      return { workId: created.artifactId, bindingId };
    };
    const parentNodeId = typeof body.parentNodeId === "string" && body.parentNodeId ? body.parentNodeId : undefined;

    if (body.mode === "import") {
      const pageId = pageIdOf(body.pageId);
      return NextResponse.json({ ok: true, ...(await importPage(pageId, { copy: body.copy === true, parentNodeId })) });
    }

    /*
     * A page with its subpages, synced like a folder (docs/workspace/02-sync.md;
     * WORKSPACE.md decision 17). The page becomes a Library folder; each subpage
     * a document in it, and a subpage with its own subpages a folder holding
     * itself and them. Each page keeps its own link, so the person can rename
     * and move anything in Spectra and it keeps syncing. Big trees come in over
     * several requests: the reply's `next` goes back as `queue` until it's
     * empty. Without `queue`, a tree already synced is walked again and only
     * what's new comes in (a page added in Notion since).
     */
    if (body.mode === "tree") {
      const copy = body.copy === true;
      const started = Date.now();
      const rootId = pageIdOf(body.pageId);
      let sourceMountId = typeof body.sourceMountId === "string" && body.sourceMountId ? body.sourceMountId : undefined;
      let rootNodeId = typeof body.rootNodeId === "string" && body.rootNodeId ? body.rootNodeId : undefined;
      let queue = queueOf(body.queue);
      if (!queue) {
        const root = await client.page(rootId).catch(remoteError);
        if (root.in_trash || root.archived) throw new Error("REMOTE_GONE: That Notion page is in the trash.");
        const title = notionPageTitle(root) || "Untitled";
        // A page without subpages is just a page.
        const hasKids = body.scan === true || (await client.children(rootId).catch(remoteError)).some((block) => block.type === "child_page");
        if (!hasKids && body.scan !== true) {
          const one = await importPage(rootId, { copy, parentNodeId });
          return NextResponse.json({ ok: true, ...one, folderNodeId: null, sourceMountId: null, added: one.reused ? 0 : 1, skipped: 0, folders: 0, next: null });
        }
        if (copy) {
          rootNodeId = (await convexMutation<Record<string, unknown>, { nodeId: string }>("orgTree:createFolder", { name: title.slice(0, 200), parentId: parentNodeId ?? null })).nodeId;
        } else {
          const begun = await convexMutation<Record<string, unknown>, { sourceMountId: string; rootNodeId: string } | null>("sourceMounts:begin", {
            connectionId: connection._id, provider: "notion", rootExternalId: rootId, title, followsNew: true,
            ...(parentNodeId ? { parentNodeId } : {}),
            ...(body.scan === true ? { onlyExisting: true } : {}),
          });
          // The person deleted the synced folder: nothing comes back by itself.
          if (!begun) return NextResponse.json({ ok: true, folderNodeId: null, sourceMountId: null, added: 0, skipped: 0, folders: 0, next: null });
          sourceMountId = begun.sourceMountId;
          rootNodeId = begun.rootNodeId;
        }
        queue = [{ pageId: rootId, title, container: rootId, nodeId: rootNodeId, root: true }];
      }
      if (!rootNodeId) throw new Error("CONNECTOR_REQUEST_INVALID");
      const linked = new Set<string>();
      if (sourceMountId) {
        const known = await convexQuery<Record<string, unknown>, { linkedText: string } | null>("sourceMounts:known", { sourceMountId });
        if (!known) throw new Error("SOURCE_MOUNT_NOT_FOUND");
        for (const id of known.linkedText.split("\n")) if (id) linked.add(id);
      }
      let added = 0;
      let skipped = 0;
      let folders = 0;
      const startOnly = body.start === true && !queueOf(body.queue);
      let done = 0;
      // What came in this round is kept: the next one starts at the pages that
      // stopped it, and only a round that got nowhere is a failure (it waits).
      let stopped: unknown;
      const stopAt = (item: TreeItem, error: unknown) => {
        stopped ??= error;
        queue!.unshift(item);
      };
      const bringOne = async (item: TreeItem) => {
        let blocks: Awaited<ReturnType<typeof client.children>>;
        try {
          blocks = await client.children(item.pageId).catch(remoteError);
        } catch (error) {
          if (unreadable(error)) {
            skipped += 1;
            done += 1;
            return;
          }
          stopAt(item, error);
          return;
        }
        const kids = blocks
          .filter((block) => block.type === "child_page")
          .map((block) => ({ pageId: block.id.replace(/-/g, "").toLowerCase(), title: childTitle(block) }));
        let home = item.nodeId;
        let container = item.container;
        if (!item.root && kids.length) {
          // A page with subpages: a folder holding it and them.
          const folder = copy
            ? await convexMutation<Record<string, unknown>, { nodeId: string }>("orgTree:createFolder", { name: item.title.slice(0, 200), parentId: item.nodeId })
            : await convexMutation<Record<string, unknown>, { nodeId: string | null }>("sourceMounts:folderFor", {
              sourceMountId, externalId: item.pageId, title: item.title, parentExternalId: item.container,
            });
          // A folder the person deleted in Spectra stays deleted, with what was in it.
          if (!folder.nodeId) {
            done += 1;
            return;
          }
          if (folder.nodeId !== item.nodeId) folders += 1;
          home = folder.nodeId;
          container = item.pageId;
        }
        if (!linked.has(item.pageId)) {
          try {
            await importPage(item.pageId, { copy, parentNodeId: home, blocks, ...(sourceMountId ? { sourceMountId } : {}) });
            linked.add(item.pageId);
            added += 1;
          } catch (error) {
            if (refusesAll(error)) {
              // Its folder is made by now: `root` says so.
              stopAt({ ...item, nodeId: home, container, root: true }, error);
              return;
            }
            // One page that can't come in never stops the rest.
            skipped += 1;
          }
        }
        done += 1;
        for (const kid of kids) queue!.push({ pageId: kid.pageId, title: kid.title, container, nodeId: home, root: false });
        if (queue!.length > TREE_QUEUE_MAX) queue!.length = TREE_QUEUE_MAX;
      };
      const coming = new Set<Promise<void>>();
      let broken: unknown;
      const going = () => !startOnly && stopped === undefined && broken === undefined && Date.now() - started < TREE_BUDGET_MS && added + coming.size < TREE_PAGES_PER_REQUEST;
      while (going() || coming.size) {
        if (going() && queue.length && coming.size < TREE_LANES) {
          const run: Promise<void> = bringOne(queue.shift()!).catch((error: unknown) => {
            broken ??= error;
          }).finally(() => coming.delete(run));
          coming.add(run);
          continue;
        }
        if (!coming.size) break;
        await Promise.race(coming);
      }
      if (broken !== undefined) throw broken;
      if (stopped !== undefined && !done) throw stopped;
      if (!queue.length && sourceMountId)
        await convexMutation("sourceMounts:finishScan", { sourceMountId, seenAt: started });
      return NextResponse.json({
        ok: true, folderNodeId: rootNodeId, sourceMountId: sourceMountId ?? null, rootNodeId,
        added, skipped, folders, next: queue.length ? queue : null,
      });
    }

    if (body.mode === "export") {
      if (typeof body.workId !== "string" || !body.workId) throw new Error("WORK_NOT_FOUND");
      const parentId = pageIdOf(body.parentPageId);
      const title = (typeof body.title === "string" ? body.title.trim() : "").slice(0, 2_000) || "Untitled";
      const { reuse, cleared } = await priorLink({ connectionId: connection._id, workId: body.workId });
      if (reuse && reuse.connectionId !== connection._id) throw new Error("ALREADY_LINKED: This work is already linked to a Notion page in another account.");
      if (reuse) return NextResponse.json({ ok: true, bindingId: reuse.bindingId, url: reuse.externalUrl, reused: true });
      // A page an earlier export made and never filled: it goes with its half-made link.
      if (cleared && !cleared.seeded && cleared.connectionId === connection._id)
        await client.updatePage(cleared.externalId, { in_trash: true }).catch(() => undefined);
      const page: NotionPage = await client.createPage({
        parent: { type: "page_id", page_id: parentId },
        properties: { title: { title: [{ type: "text", text: { content: title } }] } },
      }).catch(remoteError);
      const pageId = page.id.replace(/-/g, "").toLowerCase();
      let bindingId: string;
      try {
        bindingId = await convexMutation<Record<string, unknown>, string>("cloudConnections:link", {
          workId: body.workId, connectionId: connection._id, kind: "notion_page", externalId: pageId,
          externalTitle: title, ...(page.url ? { externalUrl: page.url } : {}),
        });
      } catch (error) {
        // The page was only made for this link: don't leave an empty one behind.
        await client.updatePage(pageId, { in_trash: true }).catch(() => undefined);
        throw error;
      }
      try {
        await seedNotionLink({ bindingId, connectionId: connection._id, client, pageId, title, read: { page, regions: [] } });
      } catch (error) {
        await unlink(bindingId);
        await client.updatePage(pageId, { in_trash: true }).catch(() => undefined);
        throw error;
      }
      // The first sync writes the work into the new page.
      await convexMutation("cloudConnections:syncNow", { workId: body.workId });
      return NextResponse.json({ ok: true, bindingId, url: page.url });
    }

    throw new Error("CONNECTOR_REQUEST_INVALID");
  }, request);
}
