import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { convexMutation } from "@/lib/convex-server";
import { documentBlocksFromJson } from "@/features/spectra/lenses/document-projection";
import { regionsToDocument } from "@/lib/connectors/document-lens";
import { notionPageTitle, type NotionPage } from "@/lib/connectors/notion/api";
import { notionPalette } from "@/lib/connectors/notion/lens";
import { ownNotionConnection } from "@/lib/connectors/notion/owned";
import { mediaUrl, remoteError, seedNotionLink } from "@/lib/connectors/notion/sync";
import { readRegions } from "@/lib/connectors/notion/write";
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
  mode?: "import" | "export";
  /** Copy instead of Sync: Spectra's own document, linked to nothing. */
  copy?: boolean;
  connectionId?: string;
  pageId?: string;
  workId?: string;
  parentPageId?: string;
  parentNodeId?: string;
  title?: string;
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

    if (body.mode === "import") {
      const pageId = pageIdOf(body.pageId);
      const copy = body.copy === true;
      const { reuse } = copy ? { reuse: null } : await priorLink({ connectionId: connection._id, externalId: pageId });
      if (reuse) return NextResponse.json({ ok: true, workId: reuse.workId, bindingId: reuse.bindingId, reused: true });
      const page = await client.page(pageId).catch(remoteError);
      if (page.in_trash || page.archived) throw new Error("REMOTE_GONE: That Notion page is in the trash.");
      const regions = await readRegions(client, pageId, { mediaUrl: mediaUrl(connection._id) }).catch(remoteError);
      const title = notionPageTitle(page) || "Untitled";
      const doc = regionsToDocument(regions, notionPalette);
      const created = await convexMutation<Record<string, unknown>, { artifactId: string }>("spectraArtifacts:create", {
        blueprintKey: "document",
        title: title.slice(0, 300),
        content: { tiptap: doc, blocks: documentBlocksFromJson(doc as never) },
        tags: copy ? ["notion", "copied"] : ["notion"],
        source: "manual",
        contextSummary: copy ? "Copied from a Notion page." : "Imported from a Notion page the student linked.",
        ...(typeof body.parentNodeId === "string" && body.parentNodeId ? { parentNodeId: body.parentNodeId } : {}),
      });
      if (copy) return NextResponse.json({ ok: true, workId: created.artifactId });
      let bindingId: string;
      try {
        bindingId = await convexMutation<Record<string, unknown>, string>("cloudConnections:link", {
          workId: created.artifactId, connectionId: connection._id, kind: "notion_page", externalId: pageId,
          externalTitle: title, ...(page.url ? { externalUrl: page.url } : {}),
        });
      } catch (error) {
        await discardWork(created.artifactId);
        // Another request linked this page first: its work is the one.
        const winner = alreadyLinked(error) ? await existingLink({ connectionId: connection._id, externalId: pageId }) : null;
        if (winner) return NextResponse.json({ ok: true, workId: winner.workId, bindingId: winner.bindingId, reused: true });
        throw error;
      }
      try {
        await seedNotionLink({ bindingId, connectionId: connection._id, client, pageId, title, read: { page, regions } });
      } catch (error) {
        await unlink(bindingId);
        await discardWork(created.artifactId);
        throw error;
      }
      return NextResponse.json({ ok: true, workId: created.artifactId, bindingId });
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
