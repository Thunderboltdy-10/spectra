import { withStagedBody } from "@/lib/staged-body";
import { NextRequest, NextResponse } from "next/server";
import { requireActor } from "@/lib/auth-server";
import { importResource } from "@/lib/import-resource-server";
import { withRouteErrorHandling } from "@/lib/route-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 80_000_000;

function text(value: unknown, name: string) {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`RESOURCE_${name.toUpperCase()}_REQUIRED`);
  return value.trim();
}

/** Library Import for ordinary files (CANON D29). */
async function handlePost(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    await requireActor();
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size < 1)
      throw new Error("RESOURCE_FILE_REQUIRED");
    if (file.size > MAX_BYTES) throw new Error("RESOURCE_FILE_TOO_LARGE");

    const buffer = Buffer.from(await file.arrayBuffer());
    const title =
      text(form.get("title") ?? file.name.replace(/\.[^.]+$/, ""), "title") ||
      "Untitled file";
    const mimeType =
      (typeof form.get("mimeType") === "string" && String(form.get("mimeType")).trim()) ||
      file.type ||
      "application/octet-stream";
    const workspaceId =
      typeof form.get("workspaceId") === "string" && String(form.get("workspaceId")).trim()
        ? String(form.get("workspaceId")).trim()
        : undefined;
    const parentNodeId =
      typeof form.get("parentNodeId") === "string" && String(form.get("parentNodeId")).trim()
        ? String(form.get("parentNodeId")).trim()
        : undefined;

    const modifiedAt = Number(form.get("modifiedAt")) || undefined;

    const made = await importResource({ name: file.name, bytes: buffer, mimeType, title, workspaceId, parentNodeId, modifiedAt });
    return NextResponse.json({ ok: true, ...made });
  }, request);
}

export const POST = withStagedBody(handlePost);
