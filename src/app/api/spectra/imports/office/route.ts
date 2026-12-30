import { withStagedBody } from "@/lib/staged-body";
import { NextResponse } from "next/server";
import { requireActor } from "@/lib/auth-server";
import { convexQuery, storeArtifactContent } from "@/lib/convex-server";
import { bindDocxProjectionSource } from "@/features/spectra/lenses/document-projection";
import type { DocxProjection } from "@/features/spectra/lenses/docx-lens";
import { pptxArtifactContent, xlsxArtifactContent } from "@/features/spectra/lenses/office-content";
import { pptxProjectionSchema, xlsxProjectionSchema } from "@/features/spectra/lenses/projection-contracts";
import { encodeArtifactContentForStorage } from "../../../../../../shared/sheet-cells";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/*
 * Keeps what an Office file became when it was opened on the device it came
 * from (lenses/office-import.ts). The file itself is never opened here.
 */
function contentOf(typeKey: "document" | "sheets" | "presentation", projection: unknown, artifactId: string, sha256: string) {
  // Its shape is checked as it is read: it comes from somebody's browser.
  if (typeKey === "document") return bindDocxProjectionSource(projection as DocxProjection, artifactId, sha256);
  const source = { sourceArtifactId: artifactId, sourcePayloadHash: sha256 };
  if (typeKey === "sheets") {
    const book = xlsxProjectionSchema.parse(projection);
    return encodeArtifactContentForStorage(typeKey, xlsxArtifactContent({ ...book, nativeBinding: { ...book.nativeBinding, ...source } }));
  }
  const deck = pptxProjectionSchema.parse(projection);
  return encodeArtifactContentForStorage(typeKey, pptxArtifactContent({ ...deck, nativeBinding: { ...deck.nativeBinding, ...source } }));
}

async function handlePost(request: Request) {
  try {
    await requireActor();
    const { artifactId, typeKey, sha256, projection } = (await request.json()) as Record<string, unknown>;
    if (typeof artifactId !== "string" || !artifactId) throw new Error("IMPORT_ARTIFACT_REQUIRED");
    if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error("IMPORT_HASH_INVALID");
    if (typeKey !== "document" && typeKey !== "sheets" && typeKey !== "presentation") throw new Error("IMPORT_TYPE_INVALID");
    await convexQuery("spectraArtifacts:get", { artifactId });
    const content = contentOf(typeKey, projection, artifactId, sha256);
    return NextResponse.json({ ok: true, content: await storeArtifactContent(artifactId, content) });
  } catch (error) {
    console.warn("[imports] an opened Office file was not kept", error instanceof Error ? error.message.slice(0, 200) : "");
    return NextResponse.json({ error: "IMPORT_OFFICE_NOT_KEPT", message: "Spectra couldn't keep this file. Try adding it again." }, { status: 400 });
  }
}

export const POST = withStagedBody(handlePost);
