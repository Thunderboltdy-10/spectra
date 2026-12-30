import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { convexQuery } from "@/lib/convex-server";
import { GOOGLE_MIME } from "@/lib/connectors/google/api";
import { ownGoogleConnection } from "@/lib/connectors/google/owned";
import { ownMicrosoftConnection } from "@/lib/connectors/microsoft/owned";

/*
 * A place to put one exported file in the person's own Google Drive or
 * OneDrive. The file never comes here: the browser made it and puts it there
 * itself, at the address the service gives for this one file. An Office file
 * sent to Google becomes a Doc, Slides or a Sheet (Drive converts it).
 */

export const runtime = "nodejs";

type Body = { service?: unknown; connectionId?: unknown; name?: unknown; mediaType?: unknown; size?: unknown };
type Connection = { _id: string; provider: string; state: string; abilities: { files?: string } };

const CONVERTS: Record<string, string> = { docx: GOOGLE_MIME.doc, pptx: GOOGLE_MIME.slides, xlsx: GOOGLE_MIME.sheet };
const NAMED = { google: { provider: "google", name: "Google Drive" }, onedrive: { provider: "microsoft", name: "OneDrive" } } as const;

/** The account asked for, or the first one that can take files. */
async function connectionFor(service: keyof typeof NAMED, asked: unknown) {
  const { provider, name } = NAMED[service];
  const mine = (((await convexQuery("cloudConnections:mine", {})) as Connection[])).filter((connection) => connection.provider === provider);
  const chosen = typeof asked === "string" && asked ? mine.find((connection) => connection._id === asked) : mine.find((connection) => connection.state === "active" && connection.abilities.files === "on") ?? mine[0];
  if (!chosen) throw new Error(`CLOUD_ACCOUNT_NOT_FOUND: ${name} isn’t connected yet. Connect it, then export again.`);
  if (chosen.state !== "active") throw new Error(`CLOUD_ACCOUNT_CONFLICT: ${name} needs signing in again. Connect it again, then export.`);
  if (chosen.abilities.files !== "on") throw new Error(`CLOUD_ACCOUNT_CONFLICT: Files are off for this ${name} account. Turn them on in Connections, then export.`);
  return chosen._id;
}

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const body = (await request.json().catch(() => ({}))) as Body;
    const service = body.service === "google" || body.service === "onedrive" ? body.service : null;
    const name = typeof body.name === "string" ? body.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").trim().slice(0, 200) : "";
    const mediaType = typeof body.mediaType === "string" && /^[\w.+-]+\/[\w.+-]+(?:;\s*charset=[\w-]+)?$/i.test(body.mediaType) ? body.mediaType : "application/octet-stream";
    const size = Number(body.size);
    if (!service || !name || !Number.isSafeInteger(size) || size <= 0) throw new Error("CLOUD_FILE_INVALID: That file can’t be sent there.");
    const connectionId = await connectionFor(service, body.connectionId);

    if (service === "onedrive") {
      const { client } = await ownMicrosoftConnection(connectionId);
      const session = await client.request<{ uploadUrl?: string }>("POST", `/me/drive/root:/${encodeURIComponent(name)}:/createUploadSession`, { item: { "@microsoft.graph.conflictBehavior": "rename" } });
      if (!session.uploadUrl) throw new Error("CLOUD_UNAVAILABLE: OneDrive didn’t answer. Try again.");
      return NextResponse.json({ uploadUrl: session.uploadUrl });
    }

    const { client } = await ownGoogleConnection(connectionId);
    const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
    const becomes = CONVERTS[extension];
    // Google lets the page that is named here put the file at the address it answers with.
    const answer = await client.request<Response>("POST", "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,webViewLink",
      { name: becomes ? name.slice(0, -extension.length - 1) : name, ...(becomes ? { mimeType: becomes } : {}) },
      { raw: true, headers: { origin: request.nextUrl.origin, "x-upload-content-type": mediaType, "x-upload-content-length": String(size) } });
    const uploadUrl = answer.headers.get("location");
    if (!uploadUrl || !uploadUrl.startsWith("https://www.googleapis.com/")) throw new Error("CLOUD_UNAVAILABLE: Google Drive didn’t answer. Try again.");
    return NextResponse.json({ uploadUrl });
  }, request);
}
