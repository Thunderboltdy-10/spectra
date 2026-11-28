import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { notionPageTitle } from "@/lib/connectors/notion/api";
import { ownNotionConnection } from "@/lib/connectors/notion/owned";

/** The Notion pages a student shared with Spectra, newest first, for import and export. */
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const body = (await request.json().catch(() => ({}))) as { connectionId?: string; query?: string; cursor?: string };
    const { client } = await ownNotionConnection(body.connectionId);
    const found = await client.search(typeof body.query === "string" ? body.query : "", typeof body.cursor === "string" ? body.cursor : undefined);
    return NextResponse.json({
      ok: true,
      pages: found.results
        .filter((page) => page.object === "page" && !page.in_trash && !page.archived)
        .map((page) => ({
          id: page.id.replace(/-/g, ""),
          title: notionPageTitle(page) || "Untitled",
          url: page.url,
          editedAt: page.last_edited_time,
          icon: (page.icon as { type?: string; emoji?: string } | undefined)?.type === "emoji" ? (page.icon as { emoji: string }).emoji : undefined,
          // Only a page inside a database has properties beyond its title; those sync as a page too.
          inDatabase: page.parent?.type === "database_id" || page.parent?.type === "data_source_id",
        })),
      cursor: found.has_more ? found.next_cursor : null,
    });
  }, request);
}
