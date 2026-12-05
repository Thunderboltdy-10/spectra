import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { notionId, notionPageTitle, type NotionPage } from "@/lib/connectors/notion/api";
import { ownNotionConnection } from "@/lib/connectors/notion/owned";

/*
 * The Notion pages a student shared with Spectra, arranged the way they sit
 * in Notion: each database with its pages grouped by the database's first
 * select, status or relation (a class, a subject), and subpages under their
 * page. The Add sheet browses this like folders. Reads only: nothing is
 * brought in until a page is picked.
 */

export const runtime = "nodejs";

const MAX_PAGES = 400;
const MAX_LOOKUPS = 40;

type Property = {
  type?: string;
  select?: { name?: string } | null;
  status?: { name?: string } | null;
  multi_select?: Array<{ name?: string }>;
  relation?: Array<{ id: string }>;
  title?: Array<{ plain_text?: string }>;
};
type Parent = { type?: string; page_id?: string; database_id?: string; data_source_id?: string; block_id?: string };
type RichTitle = { title?: Array<{ plain_text?: string }> };

export type NotionTreePage = {
  id: string;
  title: string;
  icon?: string;
  editedAt?: string;
  /** The database (or page) it sits in, if Spectra can see it. */
  parentId?: string;
  /** Its group inside the database: a select, status or related page's name. */
  group?: string;
};
export type NotionTreeContainer = { id: string; title: string; kind: "database" | "page" };

const plain = (parts: Array<{ plain_text?: string }> | undefined) => (parts ?? []).map((part) => part.plain_text ?? "").join("").trim();

function groupOf(page: NotionPage): { name?: string; relation?: string } {
  const properties = Object.values((page.properties ?? {}) as Record<string, Property>);
  for (const type of ["select", "status"] as const) {
    const found = properties.find((property) => property.type === type && property[type]?.name);
    if (found) return { name: found[type]!.name };
  }
  const related = properties.find((property) => property.type === "relation" && property.relation?.length);
  if (related) return { relation: notionId(related.relation![0]!.id) };
  const tagged = properties.find((property) => property.type === "multi_select" && property.multi_select?.[0]?.name);
  return tagged ? { name: tagged.multi_select![0]!.name } : {};
}

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const body = (await request.json().catch(() => ({}))) as { connectionId?: string };
    const { client } = await ownNotionConnection(body.connectionId);

    const pages: NotionPage[] = [];
    let cursor: string | undefined;
    do {
      const found = await client.request<{ results: NotionPage[]; has_more: boolean; next_cursor: string | null }>("POST", "/search", {
        filter: { property: "object", value: "page" },
        sort: { direction: "descending", timestamp: "last_edited_time" },
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      pages.push(...found.results.filter((page) => page.object === "page" && !page.in_trash && !page.archived));
      cursor = found.has_more && found.next_cursor ? found.next_cursor : undefined;
    } while (cursor && pages.length < MAX_PAGES);

    const titles = new Map(pages.map((page) => [notionId(page.id), notionPageTitle(page) || "Untitled"]));
    const containers = new Map<string, NotionTreeContainer>();
    let lookups = 0;

    async function containerOf(parent: Parent | undefined): Promise<string | undefined> {
      if (!parent) return undefined;
      if (parent.type === "page_id" && parent.page_id) {
        const id = notionId(parent.page_id);
        if (titles.has(id)) containers.set(id, { id, title: titles.get(id)!, kind: "page" });
        return titles.has(id) ? id : undefined;
      }
      const database = parent.data_source_id ?? parent.database_id;
      if (!database) return undefined;
      const id = notionId(database);
      if (containers.has(id)) return id;
      let title = "";
      if (lookups < MAX_LOOKUPS) {
        lookups += 1;
        const path = parent.data_source_id ? `/data_sources/${parent.data_source_id}` : `/databases/${parent.database_id}`;
        title = plain((await client.request<RichTitle>("GET", path).catch(() => ({}) as RichTitle)).title);
      }
      containers.set(id, { id, title: title || "Untitled database", kind: "database" });
      return id;
    }

    const out: NotionTreePage[] = [];
    for (const page of pages) {
      const id = notionId(page.id);
      const parentId = await containerOf(page.parent as Parent | undefined);
      const group = groupOf(page);
      let name = group.name;
      if (group.relation) {
        name = titles.get(group.relation);
        if (!name && lookups < MAX_LOOKUPS) {
          lookups += 1;
          const related = await client.request<NotionPage>("GET", `/pages/${group.relation}`).catch(() => null);
          name = related ? notionPageTitle(related) || undefined : undefined;
          if (name) titles.set(group.relation, name);
        }
      }
      const icon = page.icon as { type?: string; emoji?: string } | undefined;
      out.push({
        id,
        title: titles.get(id)!,
        editedAt: page.last_edited_time,
        ...(icon?.type === "emoji" && icon.emoji ? { icon: icon.emoji } : {}),
        ...(parentId ? { parentId } : {}),
        ...(name ? { group: name } : {}),
      });
    }

    return NextResponse.json({ ok: true, pages: out, containers: [...containers.values()], more: !!cursor });
  }, request);
}
