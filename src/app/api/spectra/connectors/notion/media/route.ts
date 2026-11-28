import { NextResponse, type NextRequest } from "next/server";
import { ownNotionConnection } from "@/lib/connectors/notion/owned";
import type { NotionBlock } from "@/lib/connectors/notion/api";

/*
 * A Notion image, shown without copying it: Notion's file links expire after
 * an hour, so this asks Notion for a fresh one and sends the browser there.
 * The browser keeps the answer for 50 minutes, inside the link's life.
 */

export const runtime = "nodejs";

const MEDIA_TYPES = new Set(["image", "file", "pdf", "video", "audio"]);

export async function GET(request: NextRequest) {
  const block = (request.nextUrl.searchParams.get("block") ?? "").replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(block)) return new Response("Not found", { status: 404 });
  try {
    const { client } = await ownNotionConnection(request.nextUrl.searchParams.get("connection"));
    const value = await client.request<NotionBlock>("GET", `/blocks/${block}`);
    const media = MEDIA_TYPES.has(value.type) ? (value[value.type] as { type?: string; file?: { url?: string }; external?: { url?: string } }) : undefined;
    const url = media?.type === "file" ? media.file?.url : media?.external?.url;
    if (!url || !/^https:\/\//.test(url)) return new Response("Not found", { status: 404 });
    const response = NextResponse.redirect(url, 302);
    response.headers.set("cache-control", "private, max-age=3000");
    return response;
  } catch {
    return new Response("Not found", { status: 404, headers: { "cache-control": "private, max-age=60" } });
  }
}
