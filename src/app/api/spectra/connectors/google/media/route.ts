import { NextResponse, type NextRequest } from "next/server";
import { ownGoogleConnection } from "@/lib/connectors/google/owned";

/*
 * A Google image, shown without copying it. Docs and Slides hand out image
 * links that last about 30 minutes, so this asks for a fresh one and sends the
 * browser there; the browser keeps the answer for 25 minutes.
 */

export const runtime = "nodejs";

const ID = /^[A-Za-z0-9_:.-]{1,200}$/;

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const file = params.get("file") ?? "";
  const object = params.get("object") ?? "";
  const kind = params.get("kind");
  if (!/^[A-Za-z0-9_-]{8,200}$/.test(file) || !object) return new Response("Not found", { status: 404 });
  try {
    const { client } = await ownGoogleConnection(params.get("connection"));
    let url: string | undefined;
    if (kind === "doc") {
      if (!ID.test(object)) return new Response("Not found", { status: 404 });
      // Inline object ids hold dots, which a field mask would read as a path.
      const fields = encodeURIComponent("inlineObjects");
      const doc = await client.request<{ inlineObjects?: Record<string, { inlineObjectProperties?: { embeddedObject?: { imageProperties?: { contentUri?: string } } } }> }>(
        "GET", `https://docs.googleapis.com/v1/documents/${encodeURIComponent(file)}?fields=${fields}`);
      url = doc.inlineObjects?.[object]?.inlineObjectProperties?.embeddedObject?.imageProperties?.contentUri;
    } else if (kind === "slides") {
      const [page, element] = object.split("/");
      if (!page || !element || !ID.test(page) || !ID.test(element)) return new Response("Not found", { status: 404 });
      const fields = encodeURIComponent("pageElements(objectId,image.contentUrl,sheetsChart.contentUrl)");
      const value = await client.request<{ pageElements?: Array<{ objectId: string; image?: { contentUrl?: string }; sheetsChart?: { contentUrl?: string } }> }>(
        "GET", `https://slides.googleapis.com/v1/presentations/${encodeURIComponent(file)}/pages/${encodeURIComponent(page)}?fields=${fields}`);
      const found = value.pageElements?.find((entry) => entry.objectId === element);
      url = found?.image?.contentUrl ?? found?.sheetsChart?.contentUrl;
    }
    if (!url || !/^https:\/\//.test(url)) return new Response("Not found", { status: 404 });
    const response = NextResponse.redirect(url, 302);
    response.headers.set("cache-control", "private, max-age=1500");
    return response;
  } catch {
    return new Response("Not found", { status: 404, headers: { "cache-control": "private, max-age=60" } });
  }
}
